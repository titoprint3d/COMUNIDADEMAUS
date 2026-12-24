/* =====================================================================
   RIFAS - app.js
   Login (Supabase) + grilla de números + carrito + venta con comprador
   + comprobante PDF + envío por WhatsApp (Web Share) + panel admin.
   ===================================================================== */

(function () {
  "use strict";

  // ---------- Config / cliente ----------
  const CFG = window.RIFA_CONFIG || {};
  if (!CFG.SUPABASE_URL || CFG.SUPABASE_URL.includes("TU-PROYECTO")) {
    alert("Falta configurar config.js con tus claves de Supabase.");
  }
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "rifa-auth" },
  });
  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;

  // Reglas de asignación por tandas
  const TANDA = 20;              // números por tanda
  const MAX_POR_VENDEDOR = 40;   // tope por vendedor (2 tandas)

  // ---------- Estado ----------
  const state = {
    user: null,
    profile: null,
    rifa: null,
    numeros: [],          // números del vendedor (o todos si admin, en panel vender se filtran a los suyos)
    cart: new Set(),      // ids de números seleccionados
    vendedores: [],       // perfiles (admin)
    ventasGlobal: [],     // números vendidos (admin)
  };

  // ---------- Helpers DOM ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const fmtNum = (n) => String(n).padStart(state.rifa ? state.rifa.digitos : 4, "0");
  const money = (n) => "$" + Number(n || 0).toLocaleString("es-AR");
  const esAdmin = () => state.profile && state.profile.rol === "admin";

  function toast(msg, ms = 2600) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add("hidden"), ms);
  }

  function openModal(html) {
    $("#modal-body").innerHTML = html;
    $("#modal").classList.remove("hidden");
  }
  function closeModal() {
    $("#modal").classList.add("hidden");
    $("#modal-body").innerHTML = "";
  }
  $("#modal-close").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // =====================================================================
  //  AUTENTICACIÓN
  // =====================================================================
  const tabs = $$(".tab");
  tabs.forEach((t) => t.addEventListener("click", () => {
    tabs.forEach((x) => x.classList.remove("active"));
    t.classList.add("active");
    const which = t.dataset.tab;
    $("#form-login").classList.toggle("hidden", which !== "login");
    $("#form-signup").classList.toggle("hidden", which !== "signup");
    $("#auth-msg").textContent = "";
  }));

  $("#form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#login-email").value.trim();
    const password = $("#login-pass").value;
    setAuthMsg("Ingresando...");
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return setAuthMsg(traducirError(error.message), true);
  });

  $("#form-signup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nombre = $("#su-nombre").value.trim();
    const telefono = $("#su-tel").value.trim();
    const email = $("#su-email").value.trim();
    const password = $("#su-pass").value;
    setAuthMsg("Creando cuenta...");
    const { data, error } = await sb.auth.signUp({
      email, password,
      options: { data: { nombre, telefono } },
    });
    if (error) return setAuthMsg(traducirError(error.message), true);
    if (data.user && !data.session) {
      setAuthMsg("Cuenta creada. Revisá tu email para confirmar y después ingresá.");
    }
  });

  $("#btn-logout").addEventListener("click", async () => {
    await sb.auth.signOut();
  });

  // Cambiar la propia contraseña (usuario logueado, sin mails)
  $("#btn-pass").addEventListener("click", () => {
    openModal(`
      <h3>Cambiar mi contraseña</h3>
      <form id="form-pass" class="auth-form">
        <input type="password" id="np1" placeholder="Nueva contraseña (mín. 6)" minlength="6" required autocomplete="new-password" />
        <input type="password" id="np2" placeholder="Repetir contraseña" minlength="6" required autocomplete="new-password" />
        <button type="submit" class="btn btn-primary">Guardar</button>
      </form>
      <p id="pass-msg" class="muted"></p>
    `);
    $("#np1").focus();
    $("#form-pass").addEventListener("submit", async (e) => {
      e.preventDefault();
      const a = $("#np1").value, b = $("#np2").value;
      if (a !== b) { $("#pass-msg").textContent = "Las contraseñas no coinciden."; return; }
      $("#pass-msg").textContent = "Guardando...";
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) { $("#pass-msg").textContent = "Error: " + error.message; return; }
      closeModal(); toast("Contraseña actualizada ✔");
    });
  });

  function setAuthMsg(msg, isError) {
    const el = $("#auth-msg");
    el.textContent = msg;
    el.classList.toggle("error", !!isError);
  }
  function traducirError(m) {
    if (/Invalid login/i.test(m)) return "Email o contraseña incorrectos.";
    if (/already registered/i.test(m)) return "Ese email ya está registrado.";
    if (/Email not confirmed/i.test(m)) return "Tenés que confirmar tu email antes de ingresar.";
    return m;
  }

  // Enrutado según sesión + modo mantenimiento
  async function rutear(session) {
    state.user = session ? session.user : null;
    if (state.user) { await arrancarApp(); return; }
    if (state.rifa && state.rifa.mantenimiento) mostrarMantenimiento();
    else showLogin();
  }
  function showLogin() {
    $("#view-app").classList.add("hidden");
    $("#view-mant").classList.add("hidden");
    $("#view-login").classList.remove("hidden");
  }
  function mostrarMantenimiento() {
    $("#view-app").classList.add("hidden");
    $("#view-login").classList.add("hidden");
    $("#view-mant").classList.remove("hidden");
    const act = $("#mant-actions");
    if (state.user) {
      act.innerHTML = `<button id="mant-salir" class="btn btn-ghost">Salir</button>`;
      $("#mant-salir").addEventListener("click", () => sb.auth.signOut());
    } else {
      act.innerHTML = `<button id="mant-login" class="btn btn-ghost">Ingresar (admin)</button>`;
      $("#mant-login").addEventListener("click", showLogin);
    }
  }

  // =====================================================================
  //  ARRANQUE DE LA APP (post-login)
  // =====================================================================
  async function arrancarApp() {
    await cargarPerfil();
    await cargarRifa();

    // Si está en mantenimiento y no sos admin, no entrás
    if (state.rifa.mantenimiento && !esAdmin()) { mostrarMantenimiento(); return; }

    $("#view-login").classList.add("hidden");
    $("#view-mant").classList.add("hidden");
    $("#view-app").classList.remove("hidden");
    $("#user-nombre").textContent = (state.profile && state.profile.nombre) || state.user.email;
    $("#rifa-nombre").textContent = state.rifa ? state.rifa.nombre : "Rifa";

    $("#admin-nav").classList.toggle("hidden", !esAdmin());

    await cargarMisNumeros();
    render();
    if (esAdmin()) {
      await cargarVendedores();
      await cargarVentasGlobal();
      renderAdmin();
    }
  }

  async function cargarPerfil() {
    const { data, error } = await sb.from("profiles").select("*").eq("id", state.user.id).single();
    if (error) { console.error(error); }
    state.profile = data || { id: state.user.id, nombre: state.user.email, rol: "vendedor" };
  }

  async function cargarRifa() {
    const { data } = await sb.from("rifa").select("*").order("id").limit(1);
    state.rifa = (data && data[0]) || { nombre: "Rifa", precio: 0, digitos: 4 };
  }

  async function cargarMisNumeros() {
    // El vendedor ve solo los suyos (RLS). El admin, en este panel, ve los asignados a él.
    const q = sb.from("numeros").select("*").order("numero");
    const { data, error } = esAdmin()
      ? await q.eq("asignado_a", state.user.id)
      : await q;
    if (error) { console.error(error); toast("Error cargando números"); }
    state.numeros = data || [];
  }

  // =====================================================================
  //  RENDER - PANEL VENDER
  // =====================================================================
  function render() {
    renderStats();
    renderGrid();
    renderMisVentas();
    renderCart();
  }

  function renderStats() {
    const total = state.numeros.length;
    const vendidos = state.numeros.filter((n) => n.estado === "vendido").length;
    const disp = total - vendidos;
    const recaudado = vendidos * Number(state.rifa.precio || 0);
    $("#stats").innerHTML = `
      ${statCard(total, "Asignados")}
      ${statCard(vendidos, "Vendidos")}
      ${statCard(disp, "Disponibles")}
      ${statCard(money(recaudado), "Recaudado")}
    `;
    $("#vender-hint").textContent = total
      ? "Tocá los números disponibles para sumarlos al carrito y venderlos."
      : "Todavía no tenés números asignados. Pedile al administrador que te asigne un rango.";
    if (state.rifa.finalizado) $("#vender-hint").textContent = "🏁 El sorteo finalizó. No se pueden registrar nuevas ventas.";
  }
  function statCard(val, label) {
    return `<div class="stat"><div class="stat-val">${val}</div><div class="stat-label">${label}</div></div>`;
  }

  function renderGrid() {
    const grid = $("#grid");
    if (!state.numeros.length) { grid.innerHTML = ""; return; }
    grid.innerHTML = state.numeros.map((n) => {
      const sel = state.cart.has(n.id) ? "sel" : "";
      const prem = n.premiado ? "premiado" : "";
      return `<button class="cell ${n.estado} ${prem} ${sel}" data-id="${n.id}" title="${n.premiado ? "¡Premiado!" : n.estado}">${fmtNum(n.numero)}</button>`;
    }).join("");
  }

  $("#grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".cell");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const n = state.numeros.find((x) => x.id === id);
    if (!n) return;
    if (n.estado === "vendido") { abrirEditarVenta(n); return; }
    if (state.rifa.finalizado) { toast("El sorteo ya finalizó: no se pueden registrar nuevas ventas."); return; }
    if (state.cart.has(id)) state.cart.delete(id); else state.cart.add(id);
    renderGrid();
    renderCart();
  });

  function renderCart() {
    const bar = $("#cart-bar");
    const count = state.cart.size;
    bar.classList.toggle("hidden", count === 0);
    $("#cart-count").textContent = count;
    const total = count * Number(state.rifa.precio || 0);
    $("#cart-total").textContent = total ? " · " + money(total) : "";
  }
  $("#btn-cart-clear").addEventListener("click", () => {
    state.cart.clear(); renderGrid(); renderCart();
  });
  $("#btn-cart-vender").addEventListener("click", abrirVender);

  // =====================================================================
  //  VENTA
  // =====================================================================
  function numerosDelCarrito() {
    return state.numeros.filter((n) => state.cart.has(n.id)).sort((a, b) => a.numero - b.numero);
  }

  function abrirVender() {
    if (!state.cart.size) return;
    if (state.rifa.finalizado) { toast("El sorteo ya finalizó: no se pueden registrar nuevas ventas."); return; }
    const nums = numerosDelCarrito();
    const total = nums.length * Number(state.rifa.precio || 0);
    openModal(`
      <h3>Registrar venta</h3>
      <p class="muted">Números: <strong>${nums.map((n) => fmtNum(n.numero)).join(", ")}</strong></p>
      ${total ? `<p class="muted">Total: <strong>${money(total)}</strong></p>` : ""}
      <form id="form-vender" class="auth-form">
        <input type="text" id="v-nombre" placeholder="Nombre del comprador" required />
        <input type="tel" id="v-tel" placeholder="Teléfono del comprador (ej: 1122334455)" required />
        <button type="submit" class="btn btn-primary">Confirmar venta</button>
      </form>
      <p id="v-msg" class="muted"></p>
    `);
    $("#v-nombre").focus();
    $("#form-vender").addEventListener("submit", confirmarVenta);
  }

  async function confirmarVenta(e) {
    e.preventDefault();
    const nombre = $("#v-nombre").value.trim();
    const tel = $("#v-tel").value.trim();
    if (!nombre || !tel) return;
    const nums = numerosDelCarrito();
    const ids = nums.map((n) => n.id);
    $("#v-msg").textContent = "Guardando...";

    const { error } = await sb.from("numeros").update({
      estado: "vendido",
      comprador_nombre: nombre,
      comprador_telefono: tel,
      vendido_por: state.user.id,
      vendido_en: new Date().toISOString(),
    }).in("id", ids);

    if (error) { console.error(error); $("#v-msg").textContent = "Error: " + error.message; return; }

    // actualizar estado local
    nums.forEach((n) => {
      n.estado = "vendido";
      n.comprador_nombre = nombre;
      n.comprador_telefono = tel;
      n.vendido_por = state.user.id;
      n.vendido_en = new Date().toISOString();
    });
    state.cart.clear();
    render();
    if (esAdmin()) { await cargarVentasGlobal(); renderAdmin(); }

    // Mostrar opciones de comprobante
    const comprador = { nombre, telefono: tel };
    openModal(comprobanteHtml(comprador, nums));
    wireComprobante(comprador, nums);
    toast("Venta registrada ✔");
  }

  // =====================================================================
  //  COMPROBANTE / WHATSAPP
  // =====================================================================
  function comprobanteHtml(comprador, nums) {
    const tel = telWhatsApp(comprador.telefono);
    const primerNombre = escapeHtml((comprador.nombre || "comprador").split(" ")[0]);
    return `
      <h3>¡Venta registrada! 🎉</h3>
      <p class="muted">${escapeHtml(comprador.nombre)} · ${escapeHtml(comprador.telefono || "")}</p>
      <p class="muted">Números: <strong>${nums.map((n) => fmtNum(n.numero)).join(", ")}</strong></p>
      <div class="modal-actions col">
        <button id="btn-wsp" class="btn btn-primary">📲 Enviar PDF (elegís el contacto)</button>
        <button id="btn-chat" class="btn btn-primary" ${tel ? "" : "disabled"}>💬 Abrir chat de ${primerNombre}</button>
        <button id="btn-pdf" class="btn btn-ghost">⬇ Descargar PDF</button>
      </div>
      <p class="muted small">En "Enviar PDF" el archivo va adjunto y elegís el contacto. En "Abrir chat" se abre directo el WhatsApp del comprador con el mensaje; el PDF se descarga para que lo adjuntes.</p>
      <p id="c-msg" class="muted"></p>
    `;
  }

  function wireComprobante(comprador, nums) {
    $("#btn-pdf").addEventListener("click", async () => {
      const blob = await generarPDF(comprador, nums);
      descargar(blob, nombreArchivo(comprador));
    });
    $("#btn-wsp").addEventListener("click", async () => {
      $("#c-msg").textContent = "Generando comprobante...";
      const blob = await generarPDF(comprador, nums);
      await enviarWhatsApp(blob, comprador, nums);
      $("#c-msg").textContent = "";
    });
    const chat = $("#btn-chat");
    if (chat && !chat.disabled) chat.addEventListener("click", async () => {
      $("#c-msg").textContent = "Generando comprobante...";
      const blob = await generarPDF(comprador, nums);
      descargar(blob, nombreArchivo(comprador));
      abrirChatWhatsApp(comprador, nums);
      $("#c-msg").textContent = "Se descargó el PDF: adjuntalo en el chat que se abrió.";
    });
  }

  // Normaliza un teléfono a formato WhatsApp (Argentina por defecto: 549 + número)
  function telWhatsApp(tel) {
    let d = (tel || "").replace(/\D/g, "");
    if (!d) return "";
    if (d.startsWith("54")) return d;        // ya tiene código de país
    if (d.startsWith("0")) d = d.slice(1);   // saca el 0 inicial
    return "549" + d;                         // celular argentino
  }

  function abrirChatWhatsApp(comprador, nums) {
    const tel = telWhatsApp(comprador.telefono);
    const url = "https://wa.me/" + tel + "?text=" + encodeURIComponent(armarMensaje(comprador, nums));
    window.open(url, "_blank");
  }

  function nombreArchivo(comprador) {
    const safe = (comprador.nombre || "comprador").replace(/[^a-zA-Z0-9]+/g, "-");
    return `rifa-${safe}.pdf`;
  }

  function armarMensaje(comprador, nums) {
    const tpl = CFG.WHATSAPP_MSG ||
      "Hola {comprador}, te paso el comprobante de la rifa \"{rifa}\". Números: {numeros}.";
    return tpl
      .replace("{comprador}", comprador.nombre || "")
      .replace("{rifa}", state.rifa.nombre || "Rifa")
      .replace("{numeros}", nums.map((n) => fmtNum(n.numero)).join(", "));
  }

  async function enviarWhatsApp(blob, comprador, nums) {
    const file = new File([blob], nombreArchivo(comprador), { type: "application/pdf" });
    const mensaje = armarMensaje(comprador, nums);

    // 1) Compartir nativo con archivo adjunto (ideal en celular)
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: mensaje, title: "Comprobante Rifa" });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return; // el usuario canceló
      }
    }
    // 2) Fallback: descargar PDF + abrir chat con el mensaje escrito
    descargar(blob, nombreArchivo(comprador));
    const url = "https://wa.me/" + telWhatsApp(comprador.telefono) + "?text=" + encodeURIComponent(mensaje);
    window.open(url, "_blank");
    toast("Tu dispositivo no permite adjuntar directo: se descargó el PDF para que lo adjuntes.");
  }

  function descargar(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---- Generación del PDF usando la plantilla "RIFA MISIONERA" ----
  //  Genera un ticket (página) por cada número. El número va grande en la
  //  caja "Numero de Rifa" y el comprador debajo.
  let _plantillaBytes = null;
  async function cargarPlantilla() {
    if (!_plantillaBytes) {
      const r = await fetch("plantilla.jpg");
      if (!r.ok) throw new Error("No se pudo cargar plantilla.jpg");
      _plantillaBytes = await r.arrayBuffer();
    }
    return _plantillaBytes;
  }

  async function generarPDF(comprador, nums) {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bordo = rgb(122 / 255, 30 / 255, 31 / 255);

    let img = null;
    try { img = await doc.embedJpg(await cargarPlantilla()); } catch (e) { console.warn(e); }

    // Caja "Numero de Rifa" como fracción de la plantilla (izq, der, arriba, abajo)
    const BOX = { L: 0.1898, R: 0.8093, T: 0.4681, B: 0.7473 };

    nums.forEach((n) => {
      const txt = fmtNum(n.numero);
      if (img) {
        const scale = 500 / img.width;
        const W = 500, H = img.height * scale;
        const page = doc.addPage([W, H]);
        page.drawImage(img, { x: 0, y: 0, width: W, height: H });

        // Número grande centrado en la caja
        const boxW = (BOX.R - BOX.L) * W, boxH = (BOX.B - BOX.T) * H;
        let size = boxH * 0.62;
        while (bold.widthOfTextAtSize(txt, size) > boxW * 0.82 && size > 10) size -= 2;
        const tw = bold.widthOfTextAtSize(txt, size);
        const cx = 0.5 * W;
        const cyTop = (BOX.T + (BOX.B - BOX.T) * 0.42) * H;
        page.drawText(txt, { x: cx - tw / 2, y: (H - cyTop) - (0.717 * size) / 2, size, font: bold, color: bordo });

        // Nombre del comprador, más chico, debajo del número
        if (comprador.nombre) {
          const ns = 0.029 * H;
          const nw = font.widthOfTextAtSize(comprador.nombre, ns);
          const nTop = (BOX.T + (BOX.B - BOX.T) * 0.80) * H;
          page.drawText(comprador.nombre, { x: cx - nw / 2, y: (H - nTop) - ns * 0.8, size: ns, font, color: bordo });
        }
      } else {
        // Fallback si no carga la plantilla: página simple con el número
        const page = doc.addPage([400, 300]);
        page.drawText(state.rifa.nombre || "Rifa", { x: 30, y: 250, size: 18, font: bold, color: bordo });
        page.drawText(txt, { x: 30, y: 150, size: 90, font: bold, color: bordo });
        if (comprador.nombre) page.drawText(comprador.nombre, { x: 30, y: 110, size: 14, font, color: bordo });
      }
    });

    const bytes = await doc.save();
    return new Blob([bytes], { type: "application/pdf" });
  }

  // =====================================================================
  //  MIS VENTAS (editable)
  // =====================================================================
  function renderMisVentas() {
    const vendidos = state.numeros.filter((n) => n.estado === "vendido");
    const cont = $("#mis-ventas");
    if (!vendidos.length) { cont.innerHTML = `<p class="muted">Todavía no registraste ventas.</p>`; return; }

    // agrupar por comprador+telefono
    const grupos = agruparPorComprador(vendidos);
    cont.innerHTML = grupos.map((g) => ventaRow(g)).join("");
  }

  function agruparPorComprador(list) {
    const map = new Map();
    list.forEach((n) => {
      const k = (n.comprador_nombre || "") + "|" + (n.comprador_telefono || "");
      if (!map.has(k)) map.set(k, { nombre: n.comprador_nombre, telefono: n.comprador_telefono, nums: [], vendedor: n.vendido_por });
      map.get(k).nums.push(n);
    });
    return Array.from(map.values()).map((g) => { g.nums.sort((a, b) => a.numero - b.numero); return g; });
  }

  function ventaRow(g, mostrarVendedor) {
    const nums = g.nums.map((n) => `<span class="chip ${n.premiado ? "premiado" : ""}">${fmtNum(n.numero)}</span>`).join("");
    const ids = g.nums.map((n) => n.id).join(",");
    const vend = mostrarVendedor && g.vendedorNombre ? `<div class="muted small">Vendió: ${escapeHtml(g.vendedorNombre)}</div>` : "";
    return `
      <div class="venta" data-ids="${ids}">
        <div class="venta-main">
          <div class="venta-nombre">${escapeHtml(g.nombre || "Sin nombre")}</div>
          <div class="muted small">${escapeHtml(g.telefono || "")}</div>
          ${vend}
          <div class="chips">${nums}</div>
        </div>
        <div class="venta-actions">
          <button class="btn btn-sm" data-act="wsp">📲</button>
          <button class="btn btn-sm" data-act="edit">✏️</button>
        </div>
      </div>`;
  }

  $("#mis-ventas").addEventListener("click", onVentaClick);
  $("#ventas-global").addEventListener("click", onVentaClick);

  function onVentaClick(e) {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const row = btn.closest(".venta");
    const ids = row.dataset.ids.split(",").map(Number);
    const fuente = esAdmin() ? [...state.numeros, ...state.ventasGlobal] : state.numeros;
    const nums = dedupById(fuente.filter((n) => ids.includes(n.id)));
    if (!nums.length) return;
    const comprador = { nombre: nums[0].comprador_nombre, telefono: nums[0].comprador_telefono };
    if (btn.dataset.act === "wsp") {
      generarPDF(comprador, nums).then((blob) => enviarWhatsApp(blob, comprador, nums));
    } else {
      abrirEditarGrupo(comprador, nums);
    }
  }

  function dedupById(arr) {
    const seen = new Set(); const out = [];
    arr.forEach((n) => { if (!seen.has(n.id)) { seen.add(n.id); out.push(n); } });
    return out;
  }

  function abrirEditarVenta(n) {
    abrirEditarGrupo({ nombre: n.comprador_nombre, telefono: n.comprador_telefono }, [n]);
  }

  function abrirEditarGrupo(comprador, nums) {
    openModal(`
      <h3>Editar venta</h3>
      <p class="muted">Números: <strong>${nums.map((n) => fmtNum(n.numero)).join(", ")}</strong></p>
      <form id="form-edit" class="auth-form">
        <input type="text" id="e-nombre" placeholder="Nombre del comprador" value="${escapeHtml(comprador.nombre || "")}" required />
        <input type="tel" id="e-tel" placeholder="Teléfono" value="${escapeHtml(comprador.telefono || "")}" required />
        <button type="submit" class="btn btn-primary">Guardar cambios</button>
      </form>
      <button id="btn-anular" class="btn btn-danger btn-block">Anular venta (liberar números)</button>
      <p id="e-msg" class="muted"></p>
    `);
    const ids = nums.map((n) => n.id);

    $("#form-edit").addEventListener("submit", async (e) => {
      e.preventDefault();
      const nombre = $("#e-nombre").value.trim();
      const tel = $("#e-tel").value.trim();
      $("#e-msg").textContent = "Guardando...";
      const { error } = await sb.from("numeros").update({
        comprador_nombre: nombre, comprador_telefono: tel,
      }).in("id", ids);
      if (error) { $("#e-msg").textContent = "Error: " + error.message; return; }
      await refrescarTodo();
      closeModal(); toast("Venta actualizada ✔");
    });

    $("#btn-anular").addEventListener("click", async () => {
      if (!confirm("¿Anular la venta y liberar estos números? Quedan como asignados y disponibles para vender de nuevo.")) return;
      const { error } = await sb.from("numeros").update({
        estado: "asignado", comprador_nombre: null, comprador_telefono: null,
        vendido_por: null, vendido_en: null,
      }).in("id", ids);
      if (error) { $("#e-msg").textContent = "Error: " + error.message; return; }
      await refrescarTodo();
      closeModal(); toast("Venta anulada");
    });
  }

  async function refrescarTodo() {
    await cargarMisNumeros();
    render();
    if (esAdmin()) { await cargarVentasGlobal(); renderAdmin(); }
  }

  // =====================================================================
  //  ADMIN
  // =====================================================================
  // navegación entre paneles
  $$(".navbtn").forEach((b) => b.addEventListener("click", () => {
    $$(".navbtn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    const p = b.dataset.panel;
    ["vender", "asignar", "global", "sortear", "config"].forEach((name) => {
      $("#panel-" + name).classList.toggle("hidden", name !== p);
    });
  }));

  async function cargarVendedores() {
    const { data } = await sb.from("profiles").select("*").order("nombre");
    state.vendedores = data || [];
  }

  async function cargarVentasGlobal() {
    const { data } = await sb.from("numeros").select("*").eq("estado", "vendido").order("vendido_en", { ascending: false });
    state.ventasGlobal = data || [];
  }

  function nombreVendedor(id) {
    const v = state.vendedores.find((x) => x.id === id);
    return v ? (v.nombre || "—") : "—";
  }

  function renderAdmin() {
    // selector de vendedores
    const sel = $("#asig-vendedor");
    sel.innerHTML = state.vendedores
      .map((v) => `<option value="${v.id}">${escapeHtml(v.nombre || v.id)} ${v.rol === "admin" ? "(admin)" : ""}</option>`)
      .join("");

    // lista de vendedores con conteos
    renderListaVendedores();

    // stats global
    const totalVend = state.ventasGlobal.length;
    const recaudado = totalVend * Number(state.rifa.precio || 0);
    $("#stats-global").innerHTML = `
      ${statCard(totalVend, "Vendidos (total)")}
      ${statCard(10000 - totalVend, "Sin vender")}
      ${statCard(money(recaudado), "Recaudado")}
      ${statCard(state.vendedores.length, "Vendedores")}
    `;

    renderVentasGlobal();
    renderTandaLista();

    // config
    $("#cfg-nombre").value = state.rifa.nombre || "";
    $("#cfg-precio").value = state.rifa.precio || 0;
    $("#cfg-mant").checked = !!state.rifa.mantenimiento;
    $("#cfg-finalizado").checked = !!state.rifa.finalizado;
  }

  // Interruptor de mantenimiento (se guarda al instante)
  $("#cfg-mant").addEventListener("change", async (e) => {
    const on = e.target.checked;
    const { error } = await sb.from("rifa").update({ mantenimiento: on }).eq("id", state.rifa.id);
    if (error) { toast("Error: " + error.message); e.target.checked = !on; return; }
    state.rifa.mantenimiento = on;
    toast(on ? "Mantenimiento ACTIVADO (los vendedores ven el cartel)" : "Mantenimiento desactivado");
  });

  // Interruptor de sorteo finalizado (bloquea nuevas ventas)
  $("#cfg-finalizado").addEventListener("change", async (e) => {
    const on = e.target.checked;
    const { error } = await sb.from("rifa").update({ finalizado: on }).eq("id", state.rifa.id);
    if (error) { toast("Error: " + error.message); e.target.checked = !on; return; }
    state.rifa.finalizado = on;
    render();
    toast(on ? "Sorteo FINALIZADO: nadie puede vender más" : "Ventas habilitadas de nuevo");
  });

  // Limpiar la marca de premiado de todos los números
  $("#btn-limpiar-premiados").addEventListener("click", async () => {
    if (!confirm("¿Quitar la marca de premiado (violeta) a TODOS los números? No borra ventas, solo el color.")) return;
    const { error } = await sb.from("numeros").update({ premiado: false }).eq("premiado", true);
    if (error) { toast("Error: " + error.message); return; }
    await refrescarTodo();
    toast("Premiados limpiados");
  });

  // Reiniciar TODOS los números: vuelven a 'disponible' y se borra asignación/venta/premiado
  $("#btn-reset-numeros").addEventListener("click", async () => {
    if (!confirm("⚠️ Esto deja los 10.000 números como DISPONIBLES y borra TODAS las asignaciones, ventas y premiados. No se puede deshacer. ¿Seguro?")) return;
    if (!confirm("Confirmá de nuevo: se borran todas las ventas y asignaciones (datos de prueba). ¿Reiniciar?")) return;
    const { error } = await sb.from("numeros").update({
      estado: "disponible", asignado_a: null,
      comprador_nombre: null, comprador_telefono: null,
      vendido_por: null, vendido_en: null, premiado: false,
    }).eq("rifa_id", state.rifa.id);
    if (error) { toast("Error: " + error.message); return; }
    await refrescarTodo();
    toast("Números reiniciados: todo disponible ✔");
  });

  // ---- Asignación por tandas (multi-selección de vendedores) ----
  async function contarAsignados(id) {
    const { count } = await sb.from("numeros")
      .select("id", { count: "exact", head: true }).eq("asignado_a", id);
    return count || 0;
  }

  async function renderTandaLista() {
    const cont = $("#tanda-lista");
    if (!state.vendedores.length) { cont.innerHTML = `<p class="muted">No hay vendedores registrados.</p>`; return; }
    cont.innerHTML = `<p class="muted">Cargando...</p>`;
    const counts = await Promise.all(state.vendedores.map((v) => contarAsignados(v.id)));
    cont.innerHTML = state.vendedores.map((v, i) => {
      const c = counts[i];
      const lleno = c >= MAX_POR_VENDEDOR;
      return `<label class="check-row ${lleno ? "lleno" : ""}">
        <input type="checkbox" value="${v.id}" ${lleno ? "disabled" : ""} />
        <span class="cr-nombre">${escapeHtml(v.nombre || v.id)}</span>
        <span class="muted small">${c}/${MAX_POR_VENDEDOR}${lleno ? " · completo" : ""}</span>
      </label>`;
    }).join("");
  }

  $("#btn-tanda").addEventListener("click", async () => {
    const ids = $$("#tanda-lista input:checked").map((i) => i.value);
    const msg = $("#tanda-msg");
    if (!ids.length) { msg.textContent = "Tildá al menos un vendedor."; return; }
    msg.textContent = "Asignando...";
    const resumen = [];
    for (const id of ids) {
      const actual = await contarAsignados(id);
      const cupo = Math.min(TANDA, MAX_POR_VENDEDOR - actual);
      const nombre = nombreVendedor(id);
      if (cupo <= 0) { resumen.push(`${nombre}: ya tiene el máximo`); continue; }
      const { data: libres, error: e1 } = await sb.from("numeros")
        .select("id").eq("estado", "disponible").order("numero").limit(cupo);
      if (e1) { msg.textContent = "Error: " + e1.message; return; }
      if (!libres.length) { resumen.push(`${nombre}: no quedan números libres`); continue; }
      const asignIds = libres.map((x) => x.id);
      const { error: e2 } = await sb.from("numeros")
        .update({ estado: "asignado", asignado_a: id }).in("id", asignIds);
      if (e2) { msg.textContent = "Error: " + e2.message; return; }
      resumen.push(`${nombre}: +${asignIds.length}`);
    }
    msg.textContent = "Listo → " + resumen.join(" · ");
    await refrescarTodo();
    renderTandaLista();
  });

  // ---- Ver los números de un vendedor (admin) ----
  async function verNumerosVendedor(id, nombre) {
    openModal(`<h3>Números de ${escapeHtml(nombre)}</h3><p class="muted">Cargando...</p>`);
    const { data, error } = await sb.from("numeros").select("*").eq("asignado_a", id).order("numero");
    if (error) { $("#modal-body").innerHTML = `<p class="error">Error: ${escapeHtml(error.message)}</p>`; return; }
    const nums = data || [];
    const vend = nums.filter((n) => n.estado === "vendido").length;
    const grid = nums.map((n) =>
      `<button class="cell ${n.estado} ${n.premiado ? "premiado" : ""}" data-id="${n.id}">${fmtNum(n.numero)}</button>`).join("");
    openModal(`
      <h3>Números de ${escapeHtml(nombre)}</h3>
      <p class="muted">${nums.length} asignados · ${vend} vendidos · ${nums.length - vend} disponibles</p>
      <div class="legend"><span><i class="dot disponible"></i> Disponible</span><span><i class="dot vendido"></i> Vendido</span></div>
      <div class="grid modal-grid">${grid || '<p class="muted">Sin números asignados.</p>'}</div>
      <p class="muted small">Tocá un número vendido para ver el comprador.</p>
    `);
    const g = $("#modal-body .grid");
    if (g) g.addEventListener("click", (e) => {
      const b = e.target.closest(".cell");
      if (!b) return;
      const n = nums.find((x) => x.id === Number(b.dataset.id));
      if (n && n.estado === "vendido")
        toast(`${fmtNum(n.numero)} → ${n.comprador_nombre || "-"} (${n.comprador_telefono || "-"})`);
    });
  }

  // ---- Resetear la clave de un vendedor (admin, vía Edge Function) ----
  function abrirResetClave(id, nombre) {
    openModal(`
      <h3>Resetear clave</h3>
      <p class="muted">Poné una nueva contraseña para <strong>${escapeHtml(nombre)}</strong> y después pasásela por WhatsApp.</p>
      <form id="form-reset" class="auth-form">
        <input type="text" id="rp" placeholder="Nueva contraseña (mín. 6)" minlength="6" required />
        <button type="submit" class="btn btn-primary">Cambiar contraseña</button>
      </form>
      <p id="reset-msg" class="muted"></p>
    `);
    $("#rp").focus();
    $("#form-reset").addEventListener("submit", async (e) => {
      e.preventDefault();
      const np = $("#rp").value;
      if (np.length < 6) { $("#reset-msg").textContent = "Mínimo 6 caracteres."; return; }
      $("#reset-msg").textContent = "Cambiando...";
      const { data, error } = await sb.functions.invoke("admin-reset-password", {
        body: { userId: id, newPassword: np },
      });
      if (error) {
        let m = error.message || "no se pudo";
        try { const b = await error.context.json(); if (b && b.error) m = b.error; } catch (_) {}
        $("#reset-msg").textContent = "Error: " + m;
        return;
      }
      if (data && data.error) { $("#reset-msg").textContent = "Error: " + data.error; return; }
      closeModal(); toast("Clave de " + nombre + " actualizada ✔");
    });
  }

  function renderListaVendedores() {
    const filtro = ($("#buscar-vendedor") && $("#buscar-vendedor").value || "").toLowerCase().trim();
    const lista = filtro
      ? state.vendedores.filter((v) => (v.nombre || "").toLowerCase().includes(filtro) || (v.telefono || "").includes(filtro))
      : state.vendedores;
    const cont = $("#vendedores-list");
    if (!lista.length) { cont.innerHTML = `<p class="muted">Sin resultados.</p>`; return; }
    cont.innerHTML = lista.map((v) => {
      const vend = state.ventasGlobal.filter((n) => n.vendido_por === v.id).length;
      return `
        <div class="venta">
          <div class="venta-main">
            <div class="venta-nombre">${escapeHtml(v.nombre || v.id)} ${v.rol === "admin" ? '<span class="badge">admin</span>' : ""}</div>
            <div class="muted small">${escapeHtml(v.telefono || "")}</div>
            <div class="muted small">Vendidos: ${vend}</div>
          </div>
          <div class="venta-actions">
            <button class="btn btn-sm" data-ver="${v.id}" data-nombre="${escapeHtml(v.nombre || v.id)}">Ver números</button>
            <button class="btn btn-sm" data-reset="${v.id}" data-nombre="${escapeHtml(v.nombre || v.id)}">🔑 Clave</button>
            <button class="btn btn-sm" data-rol="${v.id}">${v.rol === "admin" ? "Quitar admin" : "Hacer admin"}</button>
          </div>
        </div>`;
    }).join("");
    $$("#vendedores-list [data-ver]").forEach((b) => b.addEventListener("click", () =>
      verNumerosVendedor(b.dataset.ver, b.dataset.nombre)));
    $$("#vendedores-list [data-reset]").forEach((b) => b.addEventListener("click", () =>
      abrirResetClave(b.dataset.reset, b.dataset.nombre)));
    $$("#vendedores-list [data-rol]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.rol;
      const v = state.vendedores.find((x) => x.id === id);
      const nuevo = v.rol === "admin" ? "vendedor" : "admin";
      const { error } = await sb.from("profiles").update({ rol: nuevo }).eq("id", id);
      if (error) return toast("Error: " + error.message);
      v.rol = nuevo; renderAdmin(); toast("Rol actualizado");
    }));
  }

  function renderVentasGlobal(filtro) {
    const cont = $("#ventas-global");
    let list = state.ventasGlobal;
    const f = (filtro || "").toLowerCase();
    const soloPremiados = /premiad|ganador/.test(f);
    if (soloPremiados) {
      list = list.filter((n) => n.premiado);
    } else if (f) {
      list = list.filter((n) =>
        fmtNum(n.numero).includes(f) ||
        (n.comprador_nombre || "").toLowerCase().includes(f) ||
        nombreVendedor(n.vendido_por).toLowerCase().includes(f));
    }
    if (!list.length) { cont.innerHTML = `<p class="muted">${soloPremiados ? "No hay números premiados (vendidos) todavía." : "Sin ventas."}</p>`; return; }
    const grupos = agruparPorComprador(list);
    grupos.forEach((g) => { g.vendedorNombre = nombreVendedor(g.vendedor); });
    cont.innerHTML = grupos.map((g) => ventaRow(g, true)).join("");
  }

  $("#buscar-global").addEventListener("input", (e) => renderVentasGlobal(e.target.value.trim()));
  $("#buscar-vendedor").addEventListener("input", renderListaVendedores);

  // =====================================================================
  //  SORTEO (ruleta / slot)
  // =====================================================================
  function infoNumero(numero) {
    const v = state.ventasGlobal.find((x) => x.numero === numero);
    return v
      ? { numero, nombre: v.comprador_nombre, tel: v.comprador_telefono, vendedor: nombreVendedor(v.vendido_por) }
      : { numero, nombre: null };
  }

  function elegirGanadores(cant, soloVendidos) {
    const ganadores = [];
    const usados = new Set();
    const maxPosible = soloVendidos ? state.ventasGlobal.length : 10000;
    const n = Math.min(cant, maxPosible);
    while (ganadores.length < n) {
      const numero = soloVendidos
        ? state.ventasGlobal[Math.floor(Math.random() * state.ventasGlobal.length)].numero
        : Math.floor(Math.random() * 10000);
      if (usados.has(numero)) continue;
      usados.add(numero);
      ganadores.push(infoNumero(numero));
    }
    return ganadores;
  }

  // --- Reel a pantalla completa ---
  function animarReelStage(numeroGanador, soloVendidos) {
    return new Promise((resolve) => {
      const wrap = $("#stage-reel-wrap");
      const reel = $("#stage-reel");
      wrap.classList.remove("hidden");
      reel.classList.remove("reel-flash");

      const total = 60, winIdx = total - 6;
      const randomNum = () => soloVendidos && state.ventasGlobal.length
        ? state.ventasGlobal[Math.floor(Math.random() * state.ventasGlobal.length)].numero
        : Math.floor(Math.random() * 10000);
      const cells = [];
      for (let i = 0; i < total; i++) cells.push(i === winIdx ? numeroGanador : randomNum());
      reel.innerHTML = cells.map((n) => `<div class="reel-cell">${fmtNum(n)}</div>`).join("");

      reel.style.transition = "none";
      reel.style.transform = "translateX(0)";
      void reel.offsetWidth; // reflow

      const CELL = reel.children[0].getBoundingClientRect().width;
      const viewport = wrap.clientWidth;
      const dest = -(winIdx * CELL - viewport / 2 + CELL / 2);

      reel.style.transition = "transform 5.2s cubic-bezier(0.08, 0.85, 0.12, 1)";
      reel.style.transform = `translateX(${dest}px)`;

      let done = false;
      const finish = () => {
        if (done) return; done = true;
        reel.removeEventListener("transitionend", finish);
        reel.classList.add("reel-flash");
        resolve();
      };
      reel.addEventListener("transitionend", finish);
      setTimeout(finish, 5600);
    });
  }

  function cuentaRegresiva() {
    return new Promise((resolve) => {
      const el = $("#stage-count");
      const seq = ["3", "2", "1", "¡YA!"];
      let i = 0;
      el.classList.remove("hidden");
      const tick = () => {
        if (i >= seq.length) { el.classList.add("hidden"); el.textContent = ""; resolve(); return; }
        el.textContent = seq[i];
        el.style.animation = "none"; void el.offsetWidth; el.style.animation = "countpop .55s ease-out";
        i++; setTimeout(tick, 560);
      };
      tick();
    });
  }

  function lluviaPapelitos() {
    if (!window.confetti) return;
    const colores = ["#7A1E1F", "#ffb703", "#ffffff", "#e23b3b"];
    window.confetti({ particleCount: 180, spread: 110, startVelocity: 45, origin: { y: 0.45 }, colors: colores });
    const fin = Date.now() + 2600;
    (function frame() {
      window.confetti({ particleCount: 5, angle: 60, spread: 70, origin: { x: 0 }, colors: colores });
      window.confetti({ particleCount: 5, angle: 120, spread: 70, origin: { x: 1 }, colors: colores });
      if (Date.now() < fin) requestAnimationFrame(frame);
    })();
  }

  function mostrarGanadorStage(g, totalG, idx) {
    const w = $("#stage-winner");
    w.classList.remove("show");
    w.innerHTML = `
      <div class="win-label">🎉 ${totalG > 1 ? "Ganador " + (idx + 1) + " de " + totalG : "¡Ganador!"} 🎉</div>
      <div class="win-num">${fmtNum(g.numero)}</div>
      ${g.nombre
        ? `<div class="win-nombre">${escapeHtml(g.nombre)}</div>
           <div class="win-sub">${escapeHtml(g.tel || "")}${g.vendedor ? " · vendió " + escapeHtml(g.vendedor) : ""}</div>`
        : `<div class="win-sub">Número sin vender</div>`}
    `;
    void w.offsetWidth;
    w.classList.add("show");
  }

  function abrirStage() {
    $("#stage-rifa").textContent = state.rifa.nombre || "Rifa";
    $("#stage-sub").textContent = "";
    $("#stage-winner").innerHTML = "";
    $("#stage-controls").innerHTML = "";
    $("#stage-reel-wrap").classList.add("hidden");
    $("#sorteo-stage").classList.remove("hidden");
  }
  function cerrarStage() { $("#sorteo-stage").classList.add("hidden"); }
  $("#stage-close").addEventListener("click", cerrarStage);

  async function revelarSiguiente() {
    const s = state._sorteo;
    const g = s.ganadores[s.idx];
    $("#stage-winner").classList.remove("show");
    $("#stage-winner").innerHTML = "";
    $("#stage-controls").innerHTML = "";
    $("#stage-sub").textContent = s.ganadores.length > 1 ? "Sorteando " + (s.idx + 1) + " de " + s.ganadores.length + "..." : "";
    await cuentaRegresiva();
    await animarReelStage(g.numero, s.soloVendidos);
    $("#stage-sub").textContent = "";
    mostrarGanadorStage(g, s.ganadores.length, s.idx);
    lluviaPapelitos();
    const ctrl = $("#stage-controls");
    if (s.idx < s.ganadores.length - 1) {
      ctrl.innerHTML = `<button id="stage-next" class="btn btn-primary btn-lg">Siguiente ganador ▶</button>`;
      $("#stage-next").addEventListener("click", () => { s.idx++; revelarSiguiente(); });
    } else {
      ctrl.innerHTML = `
        <button id="stage-save" class="btn btn-primary btn-lg">💾 Guardar ganadores</button>
        <button id="stage-fin" class="btn btn-lg stage-fin-btn">Cerrar</button>`;
      $("#stage-save").addEventListener("click", async (ev) => {
        if (!confirm("¿Guardar ESTOS ganadores como los definitivos? Reemplaza cualquier premiado anterior (los giros de prueba se descartan).")) return;
        const b = ev.currentTarget;
        b.disabled = true; b.textContent = "Guardando...";
        const ok = await guardarPremiados(s.ganadores);
        if (ok) { b.textContent = "✓ Guardados como premiados"; }
        else { b.textContent = "Reintentar guardar"; b.disabled = false; }
      });
      $("#stage-fin").addEventListener("click", cerrarStage);
    }
  }

  // Marca los números ganadores como "premiados" (violeta).
  // REEMPLAZA los premiados anteriores: el último guardado es el que queda.
  async function guardarPremiados(ganadores) {
    const nums = ganadores.map((g) => g.numero);
    // 1) limpiar premiados anteriores (giros de prueba)
    const { error: e0 } = await sb.from("numeros").update({ premiado: false }).eq("premiado", true);
    if (e0) { toast("Error al guardar: " + e0.message); return false; }
    // 2) marcar los ganadores de este sorteo
    const { error } = await sb.from("numeros").update({ premiado: true })
      .in("numero", nums).eq("rifa_id", state.rifa.id);
    if (error) { toast("Error al guardar: " + error.message); return false; }
    await cargarMisNumeros();
    await cargarVentasGlobal();
    render();
    renderAdmin();
    toast("Ganadores guardados como premiados ✔");
    return true;
  }

  $("#btn-sortear").addEventListener("click", () => {
    const cant = Math.max(1, parseInt($("#sorteo-cant").value, 10) || 1);
    const soloVendidos = $("#sorteo-vendidos").checked;
    const msg = $("#sorteo-msg");
    if (soloVendidos && !state.ventasGlobal.length) { msg.textContent = "Todavía no hay números vendidos para sortear."; return; }
    msg.textContent = "";
    const ganadores = elegirGanadores(cant, soloVendidos);
    state._sorteo = { ganadores, idx: 0, soloVendidos };
    abrirStage();
    revelarSiguiente();
  });

  // Asignar rango
  $("#btn-asignar").addEventListener("click", async () => {
    const vendedorId = $("#asig-vendedor").value;
    let desde = parseInt($("#asig-desde").value, 10);
    let hasta = parseInt($("#asig-hasta").value, 10);
    const msg = $("#asig-msg");
    if (!vendedorId) return (msg.textContent = "Elegí un vendedor.");
    if (isNaN(desde) || isNaN(hasta)) return (msg.textContent = "Completá desde y hasta.");
    if (desde > hasta) [desde, hasta] = [hasta, desde];
    if (desde < 0 || hasta > 9999) return (msg.textContent = "Los números van de 0 a 9999.");

    msg.textContent = "Asignando...";
    // Solo asigna los que están 'disponible' (no pisa vendidos ni los ya asignados a otro)
    const { data, error } = await sb.from("numeros")
      .update({ estado: "asignado", asignado_a: vendedorId })
      .gte("numero", desde).lte("numero", hasta)
      .eq("estado", "disponible")
      .select("id");
    if (error) { msg.textContent = "Error: " + error.message; return; }
    msg.textContent = `Asignados ${data.length} número(s) a ${nombreVendedor(vendedorId)}. ` +
      `(Los que estaban vendidos o ya asignados a otro no se tocaron.)`;
    await refrescarTodo();
  });

  // Guardar config
  $("#btn-guardar-cfg").addEventListener("click", async () => {
    const nombre = $("#cfg-nombre").value.trim();
    const precio = Number($("#cfg-precio").value || 0);
    const { error } = await sb.from("rifa").update({ nombre, precio }).eq("id", state.rifa.id);
    if (error) { $("#cfg-msg").textContent = "Error: " + error.message; return; }
    state.rifa.nombre = nombre; state.rifa.precio = precio;
    $("#rifa-nombre").textContent = nombre;
    render();
    $("#cfg-msg").textContent = "Guardado ✔";
    setTimeout(() => ($("#cfg-msg").textContent = ""), 2000);
  });

  // Arranque: cargamos la config (mantenimiento) y después enrutamos
  (async function boot() {
    await cargarRifa();
    sb.auth.onAuthStateChange((_event, session) => rutear(session));
  })();
})();
