/* Piezas comunes de cuidalos360.com: botón flotante de WhatsApp. Sin cookies. */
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

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", botonWhatsApp);
  else botonWhatsApp();
})();
