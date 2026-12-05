/* Piezas comunes de cuidalos360.com: botón flotante de WhatsApp, contador de visitas con UTM
   y PostHog (apagado si no hay clave). Sin cookies. */
(() => {
  "use strict";
  const WA_NUMERO = "584241768331";
  const WA_TEXTO = "Hola, quiero saber más de CUIDALOS360";

  // Abierta desde la tienda de la app: sin botón flotante (igual que Mary).
  let desdeApp = new URLSearchParams(location.search).get("desde") === "app";
  try { desdeApp = desdeApp || sessionStorage.getItem("cuidalos360-tienda-desde-app") === "1"; } catch (_) { /* sin almacenamiento */ }

  function botonWhatsApp() {
    if (desdeApp || document.querySelector(".wa-flota")) return;
    const st = document.createElement("style");
    // Encima de la burbuja de Mary (abajo a la derecha, z-index 60); el panel de Mary (61) lo tapa al abrirse.
    st.textContent = `
    .wa-flota{position:fixed;right:18px;bottom:86px;z-index:59;width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:#25D366;box-shadow:0 10px 30px -8px rgba(0,0,0,.45);transition:transform .2s;-webkit-tap-highlight-color:transparent}
    .wa-flota:hover{transform:translateY(-2px)}
    .wa-flota:focus-visible{outline:3px solid #2aa3ef;outline-offset:3px}
    .wa-flota svg{width:30px;height:30px;display:block}
    @media (max-width:600px){.wa-flota{right:12px;bottom:72px;width:52px;height:52px}}
    @media print{.wa-flota{display:none}}`;
    document.head.appendChild(st);
    const a = document.createElement("a");
    a.className = "wa-flota";
    a.href = "https://wa.me/" + WA_NUMERO + "?text=" + encodeURIComponent(WA_TEXTO);
    a.target = "_blank";
    a.rel = "noopener";
    a.dataset.origen = "boton_flotante";
    a.setAttribute("aria-label", "Escríbenos por WhatsApp (se abre en una pestaña nueva)");
    a.title = "Escríbenos por WhatsApp";
    a.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path fill="#fff" d="M22.6 9.4A9.2 9.2 0 0 0 8 20.5L6.8 25l4.6-1.2a9.2 9.2 0 0 0 13.9-7.9c0-2.5-1-4.8-2.7-6.5zm-6.5 14.1c-1.4 0-2.7-.4-3.9-1.1l-.3-.2-2.7.7.7-2.6-.2-.3a7.6 7.6 0 1 1 6.4 3.5zm4.2-5.7c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.2 6.2 0 0 1-3.1-2.7c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.7-1.7c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3c-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.4-.6 1.6-1.1.2-.6.2-1 .1-1.1l-.6-.3z"/></svg>';
    document.body.appendChild(a);
  }

  // ── Medición sin cookies ───────────────────────────────────────────────
  // UTM de la URL de llegada: se guardan en sessionStorage (se borran al cerrar la pestaña)
  // y viajan con el contador de visitas y con los formularios.
  const CLAVE_UTM = "c360_utm";
  const CAMPOS_UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
  function leerUtm() {
    try { return JSON.parse(sessionStorage.getItem(CLAVE_UTM)) || null; } catch (_) { return null; }
  }
  (function guardarUtm() {
    const qs = new URLSearchParams(location.search);
    const utm = {};
    for (const k of CAMPOS_UTM) { const v = qs.get(k); if (v) utm[k] = v.slice(0, 120); }
    // Sólo la URL de llegada: si ya hay UTM guardados en esta sesión, no se pisan.
    if (Object.keys(utm).length && !leerUtm()) { try { sessionStorage.setItem(CLAVE_UTM, JSON.stringify(utm)); } catch (_) { /* nada */ } }
  })();

  // Contador de visitas (sin cookies ni datos personales, ver /privacidad.html). Sólo en la web publicada.
  (function contarVisita() {
    if (location.protocol !== "https:" || new URLSearchParams(location.search).has("demo")) return;
    try {
      // En la página de gracias de la tienda no mandamos de dónde viene (la pasarela de pago).
      const r = location.pathname === "/tienda/gracias.html" || !document.referrer ? "" : new URL(document.referrer).hostname;
      const datos = { p: location.pathname, r };
      const utm = leerUtm(); if (utm) datos.u = utm;
      if (navigator.sendBeacon) navigator.sendBeacon("https://cuidalos360-bot.netlify.app/.netlify/functions/visita", JSON.stringify(datos));
    } catch (_) { /* nada */ }
  })();

  // PostHog: APAGADO mientras POSTHOG_KEY esté vacía. Para activarlo, pega aquí la clave pública
  // del proyecto (phc_…) y, si el proyecto está en la UE, cambia el host a https://eu.i.posthog.com.
  // Sin cookies ni localStorage (persistence: "memory"), sin grabaciones y sin autocaptura de textos.
  const POSTHOG_KEY = "phc_vBi5TCKkoavR8MkgCZEqvCJ9MGZyEzkRdmWJPEueDKCL"; // proyecto UE 384710 (pública, sólo escritura)
  const POSTHOG_HOST = "https://eu.i.posthog.com";
  const cola = [];
  let ph = null;
  function arrancarPostHog() {
    if (!POSTHOG_KEY || desdeApp) return;
    const s = document.createElement("script");
    s.src = POSTHOG_HOST.replace(".i.posthog.com", "-assets.i.posthog.com") + "/static/array.full.js";
    s.async = true;
    s.onload = () => {
      if (!window.posthog || !window.posthog.init) return;
      window.posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        persistence: "memory",
        autocapture: false,
        capture_pageview: true,
        capture_pageleave: false,
        disable_session_recording: true,
        disable_surveys: true,
        mask_all_text: true,
        mask_all_element_attributes: true,
        ip: false,
      });
      ph = window.posthog;
      const utm = leerUtm(); if (utm) ph.register(utm);
      while (cola.length) { const [n, p] = cola.shift(); ph.capture(n, p); }
    };
    document.head.appendChild(s);
  }
  function evento(nombre, props) {
    if (!POSTHOG_KEY) return;
    const p = Object.assign({ pagina: location.pathname }, props || {});
    if (ph) ph.capture(nombre, p); else cola.push([nombre, p]);
  }

  // Eventos: App Store, Google Play, WhatsApp, envío de formulario y apertura de Mary.
  document.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest(".mc-btn")) { evento("mary_abierta"); return; }
    const a = t.closest("a[href]");
    if (!a) return;
    const h = a.href;
    if (/apps\.apple\.com/.test(h)) evento("clic_app_store");
    else if (/play\.google\.com/.test(h)) evento("clic_google_play");
    else if (/wa\.me\/|api\.whatsapp\.com|whatsapp:/.test(h)) evento("clic_whatsapp", { origen: a.dataset.origen || "enlace" });
  }, true);

  function prepararFormularios() {
    const utm = leerUtm();
    document.querySelectorAll("form[data-netlify]").forEach((f) => {
      // Los UTM viajan como campos ocultos con el resto del formulario.
      if (utm) for (const k of CAMPOS_UTM) {
        if (!utm[k] || f.querySelector(`input[name="${k}"]`)) continue;
        const i = document.createElement("input");
        i.type = "hidden"; i.name = k; i.value = utm[k];
        f.appendChild(i);
      }
      // Sólo el nombre del formulario: nunca lo que la persona escribe.
      f.addEventListener("submit", () => evento("formulario_enviado", { formulario: f.getAttribute("name") || f.id || "" }), true);
    });
  }

  function iniciar() { botonWhatsApp(); prepararFormularios(); arrancarPostHog(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();

  window.C360 = { utm: leerUtm, evento };
})();
