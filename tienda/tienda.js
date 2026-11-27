/* CUIDALOS360 · Tienda web (cuidalos360.com/tienda/) · 26-nov-2026.
 *
 * Cómo funciona:
 *  1. Pide el catálogo a la función `tiendaWeb_catalogo` (callable de Firebase, sin SDK): ningún precio,
 *     país ni foto está escrito en esta página. Acepta las dos formas del catálogo:
 *       · la del encargo: { productos: [{ id, nombre, descripcion, precioCentimos, moneda, fotos: [url], paises, regiones }] }
 *       · la del servidor (tienda_web_logic.ts · catalogoPublico): { abierta, productos: [{ id, nombre, resumen, categoria,
 *         caracteristicas, incluye, avisos, fotos, precioCentimos, moneda, destacado, orden,
 *         destinos: [{ pais, nombrePais, regiones: [{ id, nombre, envioCentimos }] | null, envioCentimos, envioNombre, plazo }] }] }
 *       Con la segunda, el precio del envío y el plazo se ven ANTES de ir a Stripe; con `abierta: false`, la página
 *       enseña los productos pero no deja pagar («La tienda abre muy pronto»).
 *  2. Al pulsar «Ir a pagar», manda a `tiendaWeb_crearPago` { intentoId, productoId, cantidad, pais, region,
 *     regalo?: { nota } } y lleva al comprador a la página de pago de Stripe que devuelve el servidor ({ url }).
 *     El precio y el envío los pone siempre el servidor. `intentoId` se crea aquí (crypto.randomUUID) y se
 *     reutiliza si se pulsa dos veces con los mismos datos: el servidor no crea dos pedidos.
 *  3. ?desde=app  → sin nada de planes ni suscripciones (Apple y Google): se ocultan `.solo-web`, la marca no lleva
 *     a la portada y no se carga el chat de Mary (habla de planes). Se recuerda en sessionStorage de esta pestaña
 *     para que gracias.html y envios.html (al volver de Stripe) sigan igual.
 *  4. ?demo=1     → catálogo local demo-catalogo.json, aviso DEMO, el pago se simula (no se llama a nada).
 *     ?demo=cerrada → el catálogo dice `abierta: false`. ?demo=pago-cerrado → el pago responde «La tienda abre pronto».
 *     ?demo=caido → el catálogo no responde.
 * Sin claves ni secretos: sólo las URL públicas de las dos funciones.
 */
(() => {
  'use strict';

  /* ═══ Configuración ═══ */
  const CONFIG = Object.freeze({
    funciones: 'https://us-central1-extended-altar-488321-q1-b89eb.cloudfunctions.net/',
    catalogo: 'tiendaWeb_catalogo',
    crearPago: 'tiendaWeb_crearPago',
    esperaCatalogoMs: 15000,
    esperaPagoMs: 30000,
    // A dónde puede llevar el botón de pagar. Si un día Stripe usa un dominio propio (p. ej. pago.cuidalos360.com),
    // hay que añadirlo aquí.
    hostsPago: ['checkout.stripe.com'],
    maxCantidad: 5,          // límite de la página; el servidor decide el de verdad
    maxNota: 200,            // el mismo que la nota de Stripe (custom_fields.maximum_length)
    whatsapp: '584241768331',
    correo: 'informacion@cuidalos360.com',
    claveApp: 'cuidalos360-tienda-desde-app',
  });

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wa = (texto) => `https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent(texto)}`;
  const suave = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  /* ═══ Modo: app, demo ═══ */
  const qs = new URLSearchParams(location.search);
  const DEMO = ['1', 'cerrada', 'pago-cerrado', 'caido'].includes(qs.get('demo')) ? qs.get('demo') : null;
  const leerSesion = (k) => { try { return sessionStorage.getItem(k); } catch (_) { return null; } };
  const guardarSesion = (k, v) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (_) { /* sin almacenamiento: no pasa nada */ } };
  if (qs.get('desde') === 'app') guardarSesion(CONFIG.claveApp, '1');
  let desdeApp = qs.get('desde') === 'app' || leerSesion(CONFIG.claveApp) === '1';

  /* ═══ Textos fijos de la página (no son datos de producto) ═══ */
  const PAISES = { ES: 'España', VE: 'Venezuela' };
  const nombrePais = (c) => {
    if (PAISES[c]) return PAISES[c];
    try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(c) || c; } catch (_) { return c; }
  };
  const QUE_SE_PIDE = { ES: 'zona', VE: 'estado' };
  const REGIONES = {
    ES: { peninsula: 'Península', baleares: 'Islas Baleares', canarias: 'Islas Canarias', ceuta_melilla: 'Ceuta y Melilla' },
    VE: {
      amazonas: 'Amazonas', anzoategui: 'Anzoátegui', apure: 'Apure', aragua: 'Aragua', barinas: 'Barinas', bolivar: 'Bolívar',
      carabobo: 'Carabobo', cojedes: 'Cojedes', delta_amacuro: 'Delta Amacuro', distrito_capital: 'Distrito Capital', falcon: 'Falcón',
      guarico: 'Guárico', la_guaira: 'La Guaira', lara: 'Lara', merida: 'Mérida', miranda: 'Miranda', monagas: 'Monagas',
      nueva_esparta: 'Nueva Esparta', portuguesa: 'Portuguesa', sucre: 'Sucre', tachira: 'Táchira', trujillo: 'Trujillo',
      yaracuy: 'Yaracuy', zulia: 'Zulia',
    },
  };
  const nombreRegion = (pais, id) => (REGIONES[pais] && REGIONES[pais][id])
    || String(id).replace(/_/g, ' ').replace(/^\p{L}/u, (c) => c.toUpperCase());

  const CATEGORIAS = {
    emergencias: { label: 'Emergencias', ico: 'sos' }, wearables: { label: 'Relojes', ico: 'reloj' },
    pastilleros: { label: 'Pastilleros', ico: 'pastilla' }, salud: { label: 'Salud', ico: 'corazon' },
    domotica: { label: 'Casa segura', ico: 'casa' }, movilidad: { label: 'Movilidad', ico: 'andador' },
    comunicacion: { label: 'Comunicación', ico: 'telefono' }, peso: { label: 'Peso', ico: 'bascula' },
  };
  const catLabel = (id) => (CATEGORIAS[id] ? CATEGORIAS[id].label : (id ? String(id).replace(/_/g, ' ').replace(/^\p{L}/u, (c) => c.toUpperCase()) : ''));
  const catIco = (id) => (CATEGORIAS[id] ? CATEGORIAS[id].ico : 'paquete');

  /* «¿Qué te preocupa?» se arma con la categoría de cada producto (o con `preocupa` si el catálogo lo trae). */
  const PREOCUPACIONES = [
    { id: 'caidas', ico: 'sos', tinta: '#c4271c', fondo: '#ffecea', label: 'Que se caiga', sub: 'y nadie se entere' },
    { id: 'pastillas', ico: 'pastilla', tinta: '#1a7f37', fondo: '#e7f6ec', label: 'Que olvide las pastillas', sub: 'o se tome dos veces' },
    { id: 'solo', ico: 'casa', tinta: '#0a6fb3', fondo: '#e8f4fd', label: 'Que viva solo', sub: 'y pase algo en casa' },
    { id: 'salud', ico: 'corazon', tinta: '#b4235f', fondo: '#fdebf2', label: 'Su salud', sub: 'tensión, oxígeno, peso' },
    { id: 'moverse', ico: 'andador', tinta: '#5b4bc4', fondo: '#efedfc', label: 'Que se mueva seguro', sub: 'en casa y en el baño' },
    { id: 'hablar', ico: 'telefono', tinta: '#8a4f00', fondo: '#fff3df', label: 'Hablar con la familia', sub: 'fácil, sin complicaciones' },
  ];
  const PREOCUPA_POR_CATEGORIA = {
    emergencias: ['caidas', 'solo'], wearables: ['caidas', 'solo'], pastilleros: ['pastillas'], salud: ['salud'], peso: ['salud'],
    domotica: ['solo'], movilidad: ['moverse', 'caidas'], comunicacion: ['hablar'],
  };

  /* Iconos de línea (24 × 24, trazo), dibujados para esta página. */
  const ICONOS = {
    sos: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5v.01"/>',
    reloj: '<rect x="6.5" y="6" width="11" height="12" rx="3"/><path d="M9 6l.6-3h4.8l.6 3M9 18l.6 3h4.8l.6-3"/><path d="M12 9.5V12l1.6 1"/>',
    pastilla: '<rect x="2.6" y="8.5" width="18.8" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M9.5 9.5l5 5"/>',
    casa: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
    corazon: '<path d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/><path d="M7.5 12.5h2.3l1.4-2.6 1.8 4.6 1.3-2h2.2"/>',
    andador: '<path d="M8 4h8.5l2 16"/><path d="M8 4L6 20"/><path d="M7.3 10h10.2"/><circle cx="6" cy="20.2" r=".9"/><circle cx="18.5" cy="20.2" r=".9"/>',
    telefono: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    bascula: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 10a5 5 0 0 1 7 0"/><path d="M12 10.5l1.4-1.8"/>',
    sincuenta: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 11.5l2 2 3.5-4"/>',
    candado: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><path d="M12 14.5v2"/>',
    paquete: '<path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5"/><path d="M12 12v9"/>',
    devolver: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    chat: '<path d="M20 11.5a8 8 0 0 1-11.7 7.1L4 20l1.4-4.1A8 8 0 1 1 20 11.5z"/>',
    correo: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 6.5L12 13l8.5-6.5"/>',
    regalo: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8h14v-8"/><path d="M12 8v12"/><path d="M12 8S10.6 4 8.3 4.6 8.8 8 12 8zM12 8s1.4-4 3.7-3.4S15.2 8 12 8z"/>',
  };
  const icono = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONOS[n] || ICONOS.paquete}</svg>`;

  /** 9899 → «US$98.99» · 7500 → «US$75», como en la portada. Otra moneda: formato del navegador. */
  function precio(cents, moneda = 'usd') {
    if ((moneda || 'usd').toLowerCase() === 'usd') return 'US$' + (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));
    try { return new Intl.NumberFormat('es', { style: 'currency', currency: moneda.toUpperCase() }).format(cents / 100); } catch (_) { return (cents / 100).toFixed(2) + ' ' + moneda.toUpperCase(); }
  }
  const primeraFrase = (t) => { const m = String(t || '').match(/^.+?[.!?](\s|$)/); return (m ? m[0] : String(t || '')).trim(); };

  /* ═══ Llamadas al servidor (protocolo callable de Firebase, sin SDK) ═══ */
  class ErrorTienda extends Error {
    constructor(codigo, mensaje) { super(mensaje || codigo); this.codigo = codigo; this.mensaje = mensaje || ''; }
  }
  const codigoDe = (status) => String(status || 'unknown').toLowerCase().replace(/_/g, '-');

  async function llamar(nombre, data, ms) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const reloj = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const r = await fetch(CONFIG.funciones + nombre, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }),
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'strict-origin-when-cross-origin', signal: ctrl ? ctrl.signal : undefined,
      });
      let j = null;
      try { j = await r.json(); } catch (_) { j = null; }
      if (j && j.error) throw new ErrorTienda(codigoDe(j.error.status), typeof j.error.message === 'string' ? j.error.message : '');
      if (!r.ok || !j || !Object.prototype.hasOwnProperty.call(j, 'result')) throw new ErrorTienda('unavailable', '');
      return j.result;
    } catch (e) {
      if (e instanceof ErrorTienda) throw e;
      throw new ErrorTienda(e && e.name === 'AbortError' ? 'deadline-exceeded' : 'unavailable', '');
    } finally { if (reloj) clearTimeout(reloj); }
  }

  /* DEMO: el catálogo de prueba se lee con XHR (también funciona abriendo el fichero en local). */
  function leerDemo() {
    return new Promise((ok, mal) => {
      if (DEMO === 'caido') { setTimeout(() => mal(new ErrorTienda('unavailable', '')), 500); return; }
      const x = new XMLHttpRequest();
      x.open('GET', 'demo-catalogo.json');
      x.onload = () => {
        try { const j = JSON.parse(x.responseText); if (DEMO === 'cerrada') j.abierta = false; ok(j); } catch (_) { mal(new ErrorTienda('internal', '')); }
      };
      x.onerror = () => mal(new ErrorTienda('unavailable', ''));
      x.send();
    });
  }
  const pedirCatalogo = () => (DEMO ? leerDemo() : llamar(CONFIG.catalogo, {}, CONFIG.esperaCatalogoMs));

  /* ═══ Catálogo: se valida todo lo que llega (nada se pinta sin comprobar) ═══ */
  function urlFoto(u) {
    if (typeof u !== 'string' || !u.trim()) return null;
    try {
      const url = new URL(u, location.href);
      if (url.protocol === 'https:') return url.href;
      if (DEMO && !/^[a-z]+:/i.test(u)) return url.href;   // en DEMO, rutas locales del repositorio
    } catch (_) { /* URL rota */ }
    return null;
  }
  const textos = (a) => (Array.isArray(a) ? a.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()) : []);

  const centimos = (n) => (Number.isInteger(n) && n >= 0 ? n : null);
  const regionValida = (r) => typeof r === 'string' && /^[a-z0-9_]{1,40}$/.test(r);
  /** Destinos de venta de un producto: [{ pais, nombre, regiones: [{ id, nombre, envio }] | null, envio, envioNombre, plazo }]. */
  function leerDestinos(p) {
    const out = [];
    const ya = new Set();
    if (Array.isArray(p.destinos)) {                      // forma del servidor
      for (const d of p.destinos) {
        if (!d || typeof d.pais !== 'string' || !/^[A-Z]{2}$/.test(d.pais) || ya.has(d.pais)) continue;
        let regiones = null;
        if (Array.isArray(d.regiones)) {
          regiones = d.regiones.filter((r) => r && regionValida(r.id))
            .map((r) => ({ id: r.id, nombre: typeof r.nombre === 'string' && r.nombre.trim() ? r.nombre.trim() : nombreRegion(d.pais, r.id), envio: centimos(r.envioCentimos) }));
          if (!regiones.length) continue;
        } else if (QUE_SE_PIDE[d.pais]) continue;          // España y Venezuela siempre piden zona o estado
        const plazo = d.plazo && Number.isInteger(d.plazo.min) && Number.isInteger(d.plazo.max) && d.plazo.min > 0 && d.plazo.min <= d.plazo.max ? { min: d.plazo.min, max: d.plazo.max } : null;
        ya.add(d.pais);
        out.push({ pais: d.pais, nombre: typeof d.nombrePais === 'string' && d.nombrePais.trim() ? d.nombrePais.trim() : nombrePais(d.pais),
          regiones, envio: regiones ? null : centimos(d.envioCentimos), envioNombre: typeof d.envioNombre === 'string' ? d.envioNombre.trim() : '', plazo });
      }
      return out;
    }
    const paises = Array.isArray(p.paises) ? p.paises : [];     // forma del encargo: paises + regiones (sólo ids)
    for (const c of paises) {
      if (typeof c !== 'string' || !/^[A-Z]{2}$/.test(c) || ya.has(c)) continue;
      const lista = p.regiones && Array.isArray(p.regiones[c]) ? [...new Set(p.regiones[c].filter(regionValida))] : [];
      if (!lista.length && QUE_SE_PIDE[c]) continue;
      ya.add(c);
      out.push({ pais: c, nombre: nombrePais(c), regiones: lista.length ? lista.map((id) => ({ id, nombre: nombreRegion(c, id), envio: null })) : null, envio: null, envioNombre: '', plazo: null });
    }
    return out;
  }

  function normalizar(p) {
    if (!p || typeof p !== 'object') return null;
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    const nombre = typeof p.nombre === 'string' ? p.nombre.trim() : '';
    const cents = p.precioCentimos;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !nombre || !Number.isInteger(cents) || cents <= 0) return null;
    const moneda = typeof p.moneda === 'string' && /^[a-z]{3}$/i.test(p.moneda) ? p.moneda.toLowerCase() : 'usd';
    const fotos = (Array.isArray(p.fotos) ? p.fotos : []).map((f, i, todas) => {
      const obj = f && typeof f === 'object' ? f : { url: f };
      const src = urlFoto(obj.url);
      if (!src) return null;
      return { src, alt: typeof obj.alt === 'string' && obj.alt.trim() ? obj.alt.trim() : `${nombre}, foto ${i + 1} de ${todas.length}`, ilustrativa: obj.ilustrativa === true };
    }).filter(Boolean);
    const destinos = leerDestinos(p);
    const caracteristicas = (Array.isArray(p.caracteristicas) ? p.caracteristicas : [])
      .map((c) => (c && typeof c.etiqueta === 'string' && typeof c.valor === 'string' ? [c.etiqueta.trim(), c.valor.trim()] : null))
      .filter((c) => c && c[0] && c[1]);
    const categoria = typeof p.categoria === 'string' && /^[a-z0-9_]{1,40}$/.test(p.categoria) ? p.categoria : null;
    const preocupa = textos(p.preocupa).filter((x) => PREOCUPACIONES.some((y) => y.id === x));
    const texto = (v) => (typeof v === 'string' ? v.trim() : '');
    return {
      id, nombre, cents, moneda, fotos, destinos, categoria, caracteristicas,
      paises: destinos.map((d) => d.pais),
      descripcion: texto(p.descripcion) || texto(p.resumen),
      destacado: p.destacado === true,
      incluye: textos(p.incluye), avisos: textos(p.avisos),
      fabricante: typeof p.fabricante === 'string' && p.fabricante.trim() ? p.fabricante.trim() : null,
      preocupa: preocupa.length ? preocupa : (PREOCUPA_POR_CATEGORIA[categoria] || []),
    };
  }

  /* ═══ Estado ═══ */
  let PRODUCTOS = [];
  let CERRADA = false;   // el catálogo dice `abierta: false`
  const estado = { cat: null, preocupa: null };
  const intento = { clave: null, id: null };
  let enviando = false;

  /* ═══ Pintar ═══ */
  function pintarEstrellas() {
    const sec = $('#estrellas');
    const destacados = PRODUCTOS.filter((p) => p.destacado);
    const dos = (destacados.length ? destacados : PRODUCTOS).slice(0, 2);
    sec.classList.toggle('una', dos.length === 1);
    sec.innerHTML = dos.map((p, i) => {
      const oscura = i === 0;
      const f = p.fotos[0];
      const foto = f ? `<img src="${esc(f.src)}" alt="${esc(f.alt)}" loading="${i ? 'lazy' : 'eager'}">` : `<div class="sinfoto">${icono(catIco(p.categoria))}</div>`;
      return `<article class="estrella ${oscura ? 'oscura oscuro' : 'clara'}" data-estrella="${esc(p.id)}">
        ${p.categoria ? `<p class="eyebrow">${esc(catLabel(p.categoria))}</p>` : ''}
        <h2>${esc(p.nombre)}</h2>
        ${p.descripcion ? `<p>${esc(primeraFrase(p.descripcion))}</p>` : ''}
        <p class="precio">${precio(p.cents, p.moneda)} · impuestos incluidos</p>
        <div class="acciones">
          <button class="btn btn-gold" type="button" data-abrir="${esc(p.id)}" data-comprar aria-label="Comprar: ${esc(p.nombre)}">Comprar</button>
          <button class="btn ${oscura ? 'btn-glass' : 'btn-soft'}" type="button" data-abrir="${esc(p.id)}" aria-label="Ver más: ${esc(p.nombre)}">Ver más</button>
        </div>
        <div class="foto">${foto}</div>
      </article>`;
    }).join('');
    sec.hidden = dos.length === 0;
  }

  function preocupacionesConProducto() {
    const hay = new Set(PRODUCTOS.flatMap((p) => p.preocupa));
    return PREOCUPACIONES.filter((x) => hay.has(x.id));
  }

  function pintarPreocupaciones() {
    const lista = preocupacionesConProducto();
    $('#preocupa').hidden = lista.length < 2;
    $('#preocupaciones').innerHTML = lista.map((x) =>
      `<button type="button" data-preocupa="${x.id}" aria-pressed="${estado.preocupa === x.id}"><span class="ico" style="--tinta:${x.tinta};--fondo:${x.fondo}">${icono(x.ico)}</span><span>${esc(x.label)}<small>${esc(x.sub)}</small></span></button>`).join('');
  }

  function pintarCategorias() {
    const cats = [...new Set(PRODUCTOS.map((p) => p.categoria).filter(Boolean))];
    $('#barraCategorias').hidden = cats.length < 2;
    const lista = [{ id: '', label: 'Todo' }, ...cats.map((c) => ({ id: c, label: catLabel(c) }))];
    $('#categorias').innerHTML = lista.map((c) =>
      `<button type="button" data-cat="${esc(c.id)}" aria-pressed="${!estado.preocupa && (estado.cat || '') === c.id}">${esc(c.label)}</button>`).join('');
  }

  function tarjeta(p) {
    const f = p.fotos[0];
    const media = f ? `<img src="${esc(f.src)}" alt="${esc(f.alt)}" loading="lazy">` : `<div class="sinfoto">${icono(catIco(p.categoria))}</div>`;
    return `<article class="tarjeta">
      <div class="media">${media}</div>
      <div class="cuerpo">
        ${p.categoria ? `<span class="cat">${esc(catLabel(p.categoria))}</span>` : ''}
        <h3><a href="#${esc(p.id)}" data-abrir="${esc(p.id)}">${esc(p.nombre)}</a></h3>
        ${p.descripcion ? `<p>${esc(primeraFrase(p.descripcion))}</p>` : ''}
        <div class="pie"><span><b>${precio(p.cents, p.moneda)}</b><small>Impuestos incluidos · envío aparte</small></span>
          <button class="btn btn-gold" type="button" data-abrir="${esc(p.id)}" data-comprar aria-label="Comprar: ${esc(p.nombre)}">Comprar</button></div>
      </div></article>`;
  }

  function pintarRejilla() {
    let lista = PRODUCTOS, titulo = 'Todos los productos';
    if (estado.preocupa) {
      lista = lista.filter((p) => p.preocupa.includes(estado.preocupa));
      titulo = 'Para: ' + PREOCUPACIONES.find((x) => x.id === estado.preocupa).label.toLowerCase();
    } else if (estado.cat) {
      lista = lista.filter((p) => p.categoria === estado.cat);
      titulo = catLabel(estado.cat);
    }
    $('#t-catalogo').textContent = titulo;
    $('#quitarFiltro').hidden = !(estado.cat || estado.preocupa);
    $('#rejilla').innerHTML = lista.length ? lista.map(tarjeta).join('') : '<p class="vacio">Todavía no hay productos aquí.</p>';
  }

  function pintarCatalogo() {
    pintarEstrellas(); pintarPreocupaciones(); pintarCategorias(); pintarRejilla();
    $('#zonaCatalogo').hidden = false;
  }

  /* ═══ Carga del catálogo, con aviso claro si no responde ═══ */
  function mostrarEstado(html) {
    const caja = $('#estadoCatalogo');
    caja.hidden = !html;
    caja.innerHTML = html || '';
  }

  async function cargarCatalogo() {
    mostrarEstado('<p class="cargando"><span class="giro" aria-hidden="true"></span>Cargando los productos…</p>');
    $('#zonaCatalogo').setAttribute('aria-busy', 'true');
    try {
      const r = await pedirCatalogo();
      CERRADA = !!r && r.abierta === false;
      $('#avisoCerrada').hidden = !CERRADA;
      const lista = (r && Array.isArray(r.productos) ? r.productos : []).map(normalizar).filter(Boolean);
      const vistos = new Set();
      PRODUCTOS = lista.filter((p) => (vistos.has(p.id) ? false : vistos.add(p.id)));
      if (!PRODUCTOS.length) {
        mostrarEstado(`<div class="caja-estado"><h2>La tienda abre muy pronto</h2>
          <p>Todavía no hay productos a la venta en la web. Si quieres comprar algo ya, escríbenos y te ayudamos.</p>
          <div class="acciones"><a class="btn btn-gold" href="${wa('Hola, quiero comprar en la tienda de CUIDALOS360')}" target="_blank" rel="noopener">Escribir por WhatsApp</a>
          <a class="btn btn-soft" href="mailto:${CONFIG.correo}?subject=Tienda">${CONFIG.correo}</a></div></div>`);
        return;
      }
      mostrarEstado('');
      pintarCatalogo();
      fichaDeLaUrl();
    } catch (e) {
      mostrarEstado(`<div class="caja-estado" role="alert"><h2>No hemos podido cargar los productos</h2>
        <p>Puede ser la conexión o que estemos actualizando la tienda. Inténtalo otra vez en un momento o escríbenos: te ayudamos a comprar por WhatsApp.</p>
        <div class="acciones"><button class="btn btn-dark" type="button" id="reintentar">Volver a intentarlo</button>
        <a class="btn btn-gold" href="${wa('Hola, quiero comprar en la tienda de CUIDALOS360 y la página no me carga')}" target="_blank" rel="noopener">Escribir por WhatsApp</a></div>
        <p style="font-size:16px">O escríbenos a <a href="mailto:${CONFIG.correo}?subject=Tienda" style="color:var(--sky-ink);font-weight:600;text-decoration:underline">${CONFIG.correo}</a></p></div>`);
    } finally {
      $('#zonaCatalogo').removeAttribute('aria-busy');
    }
  }

  /* ═══ Hojas (ficha y DEMO del pago) ═══ */
  const fichaDlg = $('#fichaDlg'), hojaDlg = $('#hojaDlg');
  let fichaActual = null, focoAntes = null;

  function abrirDialogo(d) {
    if (d.open) return;
    if (!fichaDlg.open && !hojaDlg.open) focoAntes = document.activeElement;
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    document.body.classList.add('bloqueo');
  }
  function cerrarDialogo(d) { if (d && d.open) { if (typeof d.close === 'function') d.close(); else { d.removeAttribute('open'); d.dispatchEvent(new Event('close')); } } }
  [fichaDlg, hojaDlg].forEach((d) => {
    d.addEventListener('close', () => {
      if (d === fichaDlg && location.hash) history.replaceState(null, '', location.pathname + location.search);
      if (!fichaDlg.open && !hojaDlg.open) { document.body.classList.remove('bloqueo'); if (focoAntes && focoAntes.focus) focoAntes.focus(); }
    });
    d.addEventListener('click', (e) => { if (e.target === d) cerrarDialogo(d); });   // tocar fuera cierra
  });

  const legal = (pagina) => `../${pagina}${desdeApp ? '?desde=app' : ''}`;

  function abrirFicha(id, comprar) {
    const p = PRODUCTOS.find((x) => x.id === id);
    if (!p) return;
    fichaActual = p;
    const fotos = p.fotos;
    const galeria = fotos.length
      ? `<div class="grande"><img id="fotoGrande" src="${esc(fotos[0].src)}" alt="${esc(fotos[0].alt)}"></div>
         ${fotos.length > 1 ? `<div class="miniaturas" role="group" aria-label="Fotos">${fotos.map((f, i) =>
           `<button type="button" data-foto="${i}" aria-pressed="${i === 0}" aria-label="Ver la foto ${i + 1} de ${fotos.length}"><img src="${esc(f.src)}" alt=""></button>`).join('')}</div>` : ''}
         <p class="ilustrativa" id="ilustrativa"${fotos[0].ilustrativa ? '' : ' hidden'}>Imagen ilustrativa.</p>`
      : `<div class="grande"><div class="sinfoto">${icono(catIco(p.categoria))}</div></div>`;

    const opcionesPais = (p.destinos.length !== 1 ? '<option value="">Elige el país…</option>' : '')
      + p.destinos.map((d) => `<option value="${esc(d.pais)}">${esc(d.nombre)}</option>`).join('')
      + '<option value="OTRO">Otro país</option>';
    const cantidades = Array.from({ length: CONFIG.maxCantidad }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');

    const detalles = `
      <div class="detalles">
        ${p.caracteristicas.length ? `<section aria-labelledby="t-como"><h3 id="t-como">Cómo es</h3><dl>${p.caracteristicas.map(([e, v]) => `<dt>${esc(e)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>` : ''}
        <section aria-label="Envío, devolución y seguridad">
          ${p.incluye.length ? `<h3>En la caja</h3><ul>${p.incluye.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          <h3>Envío y devolución</h3>
          <ul><li>Lo preparamos en 1 a 3 días hábiles.</li><li>${p.destinos.some((d) => d.envio !== null || (d.regiones || []).some((r) => r.envio !== null)) ? 'El precio y el plazo del envío los ves aquí al elegir el país, y otra vez en la página de pago.' : 'El precio y el plazo del envío los ves en la página de pago, antes de pagar.'}</li>
            <li>Tienes 14 días para devolverlo desde que lo recibe. <a href="${legal('envios.html')}">Envíos y devoluciones</a>.</li></ul>
          ${p.avisos.length ? `<h3>Ten en cuenta</h3><ul>${p.avisos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          <h3>Fabricante y seguridad</h3>
          ${p.fabricante ? `<p>${esc(p.fabricante)}</p>` : '<p><span class="pend">⟦POR COMPLETAR: fabricante (nombre, dirección postal y correo), responsable en la UE si el fabricante está fuera, y advertencias de seguridad del producto — Reglamento (UE) 2023/988, art. 19⟧</span></p>'}
        </section>
      </div>`;

    $('#fichaHoja').innerHTML = `
      <div class="barra-hoja"><button class="cerrar" type="button" aria-label="Cerrar la ficha" data-cerrar>×</button></div>
      <div class="ficha">
        <div class="galeria">${galeria}</div>
        <div class="info">
          ${p.categoria ? `<span class="cat">${esc(catLabel(p.categoria))}</span>` : ''}
          <h2 id="fichaTitulo">${esc(p.nombre)}</h2>
          ${p.descripcion ? `<p class="resumen">${esc(p.descripcion)}</p>` : ''}
          <p class="grande-precio">${precio(p.cents, p.moneda)}</p>
          <p class="nota">Impuestos incluidos · envío aparte, según el país</p>

          <form id="formCompra" novalidate>
            <div class="caja">
              <h3 id="t-envio">¿A dónde lo enviamos?</h3>
              <div class="fila">
                <div><label for="pais">País</label><select id="pais" name="pais" required>${opcionesPais}</select></div>
                <div><label for="cantidad">Cantidad</label><select id="cantidad" name="cantidad">${cantidades}</select></div>
              </div>
              <div id="regionBox" hidden><label for="region" id="regionEtiqueta">Zona</label><select id="region" name="region" required></select></div>
              <div id="cuentaBox" aria-live="polite"></div>
            </div>
            <div class="caja">
              <label class="interruptor" for="esRegalo"><span class="con-ico">${icono('regalo')}Es un regalo</span><input type="checkbox" id="esRegalo" role="switch" aria-controls="regaloBox"></label>
              <div id="regaloBox" hidden>
                <label for="nota">Tu nota (si quieres)</label>
                <textarea id="nota" maxlength="${CONFIG.maxNota}" placeholder="Unas palabras para tu padre, tu madre o tu abuela…" aria-describedby="notaAyuda notaCuenta"></textarea>
                <p class="contador" id="notaCuenta" aria-live="polite">0 de ${CONFIG.maxNota} letras</p>
                <p class="ayudita" id="notaAyuda">Va dentro de la caja y el precio no aparece en el paquete. En la página de pago, escribe la dirección de quien lo recibe.</p>
              </div>
            </div>
            <button class="btn btn-gold comprar" type="submit" id="btnPagar">Ir a pagar</button>
            <div id="errorPago" role="alert"></div>
            <p class="porque">Te llevamos a la página segura de Stripe: tarjeta, Apple Pay o Google Pay, sin crear cuenta.
              Allí ves el total con el envío antes de pagar y aceptas las condiciones de compra
              (<a href="${legal('envios.html')}" target="_blank" rel="noopener">Envíos y devoluciones</a><span class="solo-web">, <a href="../terminos.html" target="_blank" rel="noopener">Términos</a></span>).</p>
          </form>
        </div>
      </div>${detalles}`;

    pintarRegiones();
    history.replaceState(null, '', location.pathname + location.search + '#' + encodeURIComponent(p.id));
    abrirDialogo(fichaDlg);
    $('#fichaHoja').scrollTop = 0;
    if (comprar) {
      const sel = $('#pais');
      sel.scrollIntoView({ block: 'nearest', behavior: suave() });
      sel.focus({ preventScroll: true });
    }
  }

  const destinoDe = (p, pais) => p.destinos.find((d) => d.pais === pais) || null;
  const queSePide = (pais) => QUE_SE_PIDE[pais] || 'región';
  const conArticulo = (pide) => (pide === 'zona' || pide === 'región' ? 'la ' : 'el ') + pide;

  function pintarRegiones() {
    const pais = $('#pais').value, box = $('#regionBox'), sel = $('#region');
    const d = destinoDe(fichaActual, pais);
    if (!d || !d.regiones) { box.hidden = true; sel.innerHTML = ''; }
    else {
      const pide = queSePide(pais);
      box.hidden = false;
      $('#regionEtiqueta').textContent = pide.charAt(0).toUpperCase() + pide.slice(1);
      sel.innerHTML = `<option value="">Elige ${conArticulo(pide)}…</option>`
        + d.regiones.map((r) => `<option value="${esc(r.id)}">${esc(r.nombre)}</option>`).join('');
    }
    pintarCuenta();
  }

  /** Lo que se va a pedir al servidor, o qué falta para poder pedirlo. */
  function pedido() {
    const p = fichaActual, pais = $('#pais').value;
    const cantidad = Math.min(CONFIG.maxCantidad, Math.max(1, parseInt($('#cantidad').value, 10) || 1));
    if (!pais) return { falta: 'el país' };
    if (pais === 'OTRO') return { otro: true };
    const d = destinoDe(p, pais);
    if (!d) return { otro: true };
    let region = null, envio = d.envio, donde = d.nombre;
    if (d.regiones) {
      const r = d.regiones.find((x) => x.id === $('#region').value);
      if (!r) return { falta: conArticulo(queSePide(pais)) };
      region = r.id; envio = r.envio; donde = `${r.nombre}, ${d.nombre}`;
    }
    const datos = { productoId: p.id, cantidad, pais, region };
    if ($('#esRegalo').checked) datos.regalo = { nota: ($('#nota').value || '').trim().slice(0, CONFIG.maxNota) || null };
    return { datos, cantidad, pais, region, envio, donde, destino: d };
  }

  function pintarCuenta() {
    const p = fichaActual, q = pedido(), box = $('#cuentaBox'), btn = $('#btnPagar');
    $('#errorPago').innerHTML = '';
    const escribenos = (texto) => `<a href="${wa(texto)}" target="_blank" rel="noopener">Escríbenos por WhatsApp</a> o a <a href="mailto:${CONFIG.correo}?subject=${encodeURIComponent('Tienda: ' + p.nombre)}">${CONFIG.correo}</a>`;
    const nombres = p.destinos.map((d) => d.nombre);
    const lista = nombres.length > 1 ? nombres.slice(0, -1).join(', ') + ' o ' + nombres[nombres.length - 1] : (nombres[0] || '');
    if (!p.destinos.length) {
      box.innerHTML = `<p class="aviso-pais">Este producto todavía no se puede pagar en la web. ${escribenos('Hola, quiero comprar ' + p.nombre)} y te ayudamos.</p>`;
      btn.disabled = true; btn.textContent = 'Todavía no se puede pagar aquí';
      return;
    }
    if (q.otro) {
      box.innerHTML = `<p class="aviso-pais">Desde la web, este producto se envía a ${esc(lista)}. ${escribenos('Hola, quiero comprar ' + p.nombre + ' para enviarlo a: ')} y lo miramos.</p>`;
      btn.disabled = true; btn.textContent = 'Elige ' + lista;
      return;
    }
    if (q.falta) {
      box.innerHTML = '';
      btn.disabled = true; btn.textContent = `Elige ${q.falta}`;
      return;
    }
    const sub = p.cents * q.cantidad;
    const plazo = q.destino.plazo ? `Se prepara en 1 a 3 días hábiles y el transporte tarda de ${q.destino.plazo.min} a ${q.destino.plazo.max} días hábiles más` : 'Se prepara en 1 a 3 días hábiles';
    // «Envío Zoom (2-5 días hábiles)» (texto del servidor) → «Envío con Zoom»; el plazo va en la línea de abajo.
    const transportista = (q.destino.envioNombre.match(/^Env[ií]o\s+(?:con\s+)?(.+?)\s*(\(|$)/) || [])[1] || '';
    const titulo = transportista ? `Envío con ${transportista}` : 'Envío';
    let lineaEnvio, total;
    if (q.envio === null) {                       // el catálogo no trae el precio del envío
      lineaEnvio = `<span><small>Lo ves en la página de pago, antes de pagar</small></span>`;
      total = `${precio(sub, p.moneda)} + envío`;
    } else if (q.cantidad === 1) {
      lineaEnvio = `<span>${precio(q.envio, p.moneda)}</span>`;
      total = precio(sub + q.envio, p.moneda);
    } else {                                      // varias unidades: el servidor cotiza el paquete entero
      lineaEnvio = `<span>desde ${precio(q.envio, p.moneda)}<small>el exacto, al pagar</small></span>`;
      total = `${precio(sub, p.moneda)} + envío`;
    }
    box.innerHTML = `<div class="cuenta">
        <div><span>${esc(p.nombre)}${q.cantidad > 1 ? `<small>${q.cantidad} × ${precio(p.cents, p.moneda)}</small>` : ''}</span><span>${precio(sub, p.moneda)}</span></div>
        <div><span>${esc(titulo)} a ${esc(q.donde)}<small>${esc(plazo)}</small></span>${lineaEnvio}</div>
        <div class="total"><span>Total</span><span>${total}</span></div>
      </div>`;
    if (CERRADA) {
      btn.disabled = true; btn.textContent = 'La tienda abre muy pronto';
      $('#errorPago').innerHTML = `<div class="error-pago pronto"><b>La tienda abre muy pronto</b>Ya puedes ver los productos y lo que cuesta el envío, pero todavía no podemos cobrar en la web. Si lo quieres ya, ${escribenos('Hola, quiero comprar ' + p.nombre)} y te ayudamos.</div>`;
      return;
    }
    btn.disabled = false; btn.textContent = total.includes('+') ? 'Ir a pagar' : `Ir a pagar · ${total}`;
  }

  /* ═══ Pagar ═══ */
  function nuevoId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  /** El mismo intento para los mismos datos: pulsar dos veces (o reintentar) no crea dos pedidos. */
  function intentoPara(datos) {
    const clave = JSON.stringify(datos);
    if (intento.clave !== clave) { intento.clave = clave; intento.id = nuevoId(); }
    return intento.id;
  }

  function urlDePagoValida(u) {
    try { const url = new URL(u); return url.protocol === 'https:' && CONFIG.hostsPago.includes(url.hostname); } catch (_) { return false; }
  }

  function ponerBoton(cargando) {
    const btn = $('#btnPagar');
    if (!btn) return;
    btn.disabled = cargando;
    btn.setAttribute('aria-busy', String(cargando));
    if (cargando) {
      btn.dataset.texto = btn.textContent;
      btn.innerHTML = '<span class="giro" aria-hidden="true"></span>Abriendo la página de pago…';
    } else btn.textContent = btn.dataset.texto || 'Ir a pagar';
  }

  function mostrarErrorPago(e) {
    const caja = $('#errorPago');
    const p = fichaActual;
    const ayuda = `<a href="${wa('Hola, quiero comprar ' + p.nombre + ' y la página de pago no se abre')}" target="_blank" rel="noopener">Escríbenos por WhatsApp</a> y te ayudamos.`;
    if (e.codigo === 'failed-precondition' && /abre pronto/i.test(e.mensaje)) {
      caja.innerHTML = `<div class="error-pago pronto"><b>La tienda abre muy pronto</b>Todavía no podemos cobrar en la web, así que no se ha cobrado nada. Si lo quieres ya, ${ayuda}</div>`;
    } else if (['invalid-argument', 'failed-precondition', 'resource-exhausted', 'not-found', 'out-of-range'].includes(e.codigo) && e.mensaje) {
      caja.innerHTML = `<div class="error-pago"><b>No se ha podido abrir el pago</b>${esc(e.mensaje)} No se ha cobrado nada. ${ayuda}</div>`;
    } else {
      caja.innerHTML = `<div class="error-pago"><b>No se ha podido abrir el pago</b>Puede ser la conexión. No se ha cobrado nada: inténtalo otra vez en un momento. Si sigue sin abrirse, ${ayuda}</div>`;
    }
    caja.querySelector('.error-pago').setAttribute('tabindex', '-1');
    caja.querySelector('.error-pago').focus({ preventScroll: false });
  }

  /* DEMO: lo que se mandaría al servidor y lo que pasaría después. No se llama a nada. */
  function pagoDemo(cuerpo) {
    return new Promise((ok, mal) => setTimeout(() => {
      if (DEMO === 'pago-cerrado') mal(new ErrorTienda('failed-precondition', 'La tienda abre pronto. Mientras tanto, escríbenos a informacion@cuidalos360.com y te ayudamos con tu compra.'));
      else ok({ demo: true, cuerpo });
    }, 700));
  }

  function hojaDemo(cuerpo) {
    const p = fichaActual;
    const pais = (destinoDe(p, cuerpo.pais) || {}).nombre || nombrePais(cuerpo.pais);
    $('#hojaCorta').innerHTML = `
      <button class="cerrar" type="button" aria-label="Cerrar" data-cerrar>×</button>
      <span class="sello">DEMO · aquí no se cobra nada</span>
      <h2 id="hojaTitulo">Ahora se abriría la página de pago</h2>
      <p><b>${esc(p.nombre)}</b>${cuerpo.cantidad > 1 ? ` × ${cuerpo.cantidad}` : ''} + envío a ${cuerpo.region ? esc(nombreRegion(cuerpo.pais, cuerpo.region)) + ', ' : ''}${esc(pais)}${cuerpo.regalo ? ' · es un regalo' : ''}.</p>
      <p>En la página segura de Stripe, sin crear cuenta, se pide:</p>
      <ol>
        <li>El correo (para el pedido y el seguimiento).</li>
        <li>La dirección en ${esc(pais)}${cuerpo.regalo ? ' de quien recibe el regalo' : ''} y un teléfono.</li>
        <li>La tarjeta, Apple Pay o Google Pay.</li>
        <li>Aceptar las condiciones de compra.</li>
      </ol>
      <p>En Stripe se ve el total con el envío antes de pagar. Esto es lo que la página mandaría a <code>${esc(CONFIG.crearPago)}</code>:</p>
      <pre>${esc(JSON.stringify(cuerpo, null, 2))}</pre>
      <button class="btn btn-dark comprar" type="button" data-cerrar>Entendido</button>`;
    abrirDialogo(hojaDlg);
  }

  async function pagar() {
    if (enviando) return;
    const q = pedido();
    if (!q.datos || CERRADA) { pintarCuenta(); return; }
    const cuerpo = Object.assign({ intentoId: intentoPara(q.datos) }, q.datos);
    enviando = true; ponerBoton(true); $('#errorPago').innerHTML = '';
    try {
      const r = DEMO ? await pagoDemo(cuerpo) : await llamar(CONFIG.crearPago, cuerpo, CONFIG.esperaPagoMs);
      if (DEMO) { ponerBoton(false); enviando = false; hojaDemo(cuerpo); return; }
      if (!r || !urlDePagoValida(r.url)) throw new ErrorTienda('internal', '');
      location.assign(r.url);   // el botón se queda «Abriendo…» hasta que cambia la página
    } catch (e) {
      enviando = false; ponerBoton(false);
      mostrarErrorPago(e instanceof ErrorTienda ? e : new ErrorTienda('unknown', ''));
    }
  }

  /* ═══ Eventos ═══ */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-abrir],[data-cerrar],[data-cat],[data-preocupa],[data-foto],[data-estrella],#quitarFiltro,#alternarApp,#reintentar,#cerrarVuelta,#irRegalos');
    if (!t) return;
    if (t.matches('[data-cerrar]')) { cerrarDialogo(t.closest('dialog')); return; }
    if (t.id === 'reintentar') { cargarCatalogo(); return; }
    if (t.id === 'cerrarVuelta') { $('#avisoVuelta').hidden = true; return; }
    if (t.id === 'alternarApp') { e.preventDefault(); modoApp(!desdeApp); return; }
    if (t.id === 'irRegalos') {
      e.preventDefault();
      const destino = $('#zonaCatalogo').hidden ? $('#estadoCatalogo') : $('#catalogo');
      destino.scrollIntoView({ behavior: suave() });
      return;
    }
    if (t.id === 'quitarFiltro') { estado.cat = null; estado.preocupa = null; pintarPreocupaciones(); pintarCategorias(); pintarRejilla(); return; }
    if (t.matches('[data-abrir]')) { e.preventDefault(); abrirFicha(t.dataset.abrir, t.hasAttribute('data-comprar')); return; }
    if (t.matches('[data-estrella]')) { abrirFicha(t.dataset.estrella, false); return; }
    if (t.matches('[data-cat]')) { estado.cat = t.dataset.cat || null; estado.preocupa = null; pintarCategorias(); pintarPreocupaciones(); pintarRejilla(); return; }
    if (t.matches('[data-preocupa]')) {
      estado.preocupa = estado.preocupa === t.dataset.preocupa ? null : t.dataset.preocupa; estado.cat = null;
      pintarPreocupaciones(); pintarCategorias(); pintarRejilla();
      if (estado.preocupa) $('#catalogo').scrollIntoView({ behavior: suave() });
      return;
    }
    if (t.matches('[data-foto]')) {
      const f = fichaActual.fotos[Number(t.dataset.foto)], img = $('#fotoGrande');
      if (!f || !img) return;
      img.src = f.src; img.alt = f.alt;
      $('#ilustrativa').hidden = !f.ilustrativa;
      $$('.miniaturas button').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'pais') pintarRegiones();
    if (e.target.id === 'region' || e.target.id === 'cantidad') pintarCuenta();
    if (e.target.id === 'esRegalo') { $('#regaloBox').hidden = !e.target.checked; if (e.target.checked) $('#nota').focus(); }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'nota') $('#notaCuenta').textContent = `${e.target.value.length} de ${CONFIG.maxNota} letras`;
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'formCompra') { e.preventDefault(); pagar(); }
  });
  // Al volver con el botón «atrás» desde Stripe, la página puede salir de la caché con el botón bloqueado.
  addEventListener('pageshow', (e) => { if (e.persisted) { enviando = false; ponerBoton(false); if (fichaActual && $('#btnPagar')) pintarCuenta(); } });

  /* ═══ Arranque ═══ */
  function modoApp(app) {
    desdeApp = app;
    guardarSesion(CONFIG.claveApp, app ? '1' : null);
    document.body.classList.toggle('desde-app', app);
    const marca = $('#marca');
    // Desde la app, la marca no lleva a la portada (allí están los precios de los planes).
    if (app) marca.removeAttribute('href'); else marca.setAttribute('href', '../');
    $$('a[data-legal]').forEach((a) => a.setAttribute('href', legal('envios.html')));
    const alt = $('#alternarApp');
    if (alt) alt.textContent = app ? 'Volver a la vista web' : 'Ver como si se abre desde la app';
  }

  function extras() {
    // Contador de visitas de la web (sin cookies ni datos personales, ver /privacidad.html) y chat de Mary.
    // No en DEMO ni en local; el chat de Mary tampoco desde la app (habla de planes).
    if (DEMO || location.protocol !== 'https:') return;
    try {
      if (navigator.sendBeacon) navigator.sendBeacon('https://cuidalos360-bot.netlify.app/.netlify/functions/visita', JSON.stringify({ p: location.pathname, r: document.referrer ? new URL(document.referrer).hostname : '' }));
    } catch (_) { /* nada */ }
    if (!desdeApp) {
      const s = document.createElement('script');
      s.src = '/mary-chat.js'; s.defer = true;
      document.body.appendChild(s);
    }
  }

  function fichaDeLaUrl() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && PRODUCTOS.some((p) => p.id === id) && !(fichaDlg.open && fichaActual && fichaActual.id === id)) abrirFicha(id, false);
  }

  if (DEMO) $('#avisoDemo').hidden = false;
  modoApp(desdeApp);
  const vuelta = qs.get('pago');
  let deStripe = false;
  try { deStripe = !!document.referrer && CONFIG.hostsPago.includes(new URL(document.referrer).hostname); } catch (_) { /* sin referrer */ }
  if (vuelta === 'cancelado' || qs.get('cancelado') === '1' || deStripe) $('#avisoVuelta').hidden = false;
  $$('[data-icono]').forEach((el) => { el.innerHTML = icono(el.dataset.icono); });
  addEventListener('hashchange', fichaDeLaUrl);
  cargarCatalogo();
  extras();
})();
