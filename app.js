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
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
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

  // Reacciona a cambios de sesión
  sb.auth.onAuthStateChange(async (_event, session) => {
    state.user = session ? session.user : null;
    if (state.user) {
      await arrancarApp();
    } else {
      $("#view-app").classList.add("hidden");
      $("#view-login").classList.remove("hidden");
    }
  });

  // =====================================================================
  //  ARRANQUE DE LA APP (post-login)
  // =====================================================================
  async function arrancarApp() {
    await cargarPerfil();
    await cargarRifa();

    $("#view-login").classList.add("hidden");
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
  }
  function statCard(val, label) {
    return `<div class="stat"><div class="stat-val">${val}</div><div class="stat-label">${label}</div></div>`;
  }

  function renderGrid() {
    const grid = $("#grid");
    if (!state.numeros.length) { grid.innerHTML = ""; return; }
    grid.innerHTML = state.numeros.map((n) => {
      const sel = state.cart.has(n.id) ? "sel" : "";
      return `<button class="cell ${n.estado} ${sel}" data-id="${n.id}" title="${n.estado}">${fmtNum(n.numero)}</button>`;
    }).join("");
  }

  $("#grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".cell");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const n = state.numeros.find((x) => x.id === id);
    if (!n) return;
    if (n.estado === "vendido") { abrirEditarVenta(n); return; }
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
    return `
      <h3>¡Venta registrada! 🎉</h3>
      <p class="muted">${escapeHtml(comprador.nombre)} · ${escapeHtml(comprador.telefono)}</p>
      <p class="muted">Números: <strong>${nums.map((n) => fmtNum(n.numero)).join(", ")}</strong></p>
      <div class="modal-actions">
        <button id="btn-wsp" class="btn btn-primary">📲 Enviar por WhatsApp</button>
        <button id="btn-pdf" class="btn btn-ghost">⬇ Descargar PDF</button>
      </div>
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
    const tel = (comprador.telefono || "").replace(/\D/g, "");
    const url = "https://wa.me/" + (tel ? tel : "") + "?text=" + encodeURIComponent(mensaje);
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

  // ---- Generación del PDF (diseño propio; se reemplaza por tu plantilla) ----
  async function generarPDF(comprador, nums) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const W = 420, H = 300;
    const page = doc.addPage([W, H]);
    const azul = rgb(0.12, 0.31, 0.82);
    const gris = rgb(0.3, 0.3, 0.3);

    // Marco
    page.drawRectangle({ x: 12, y: 12, width: W - 24, height: H - 24, borderColor: azul, borderWidth: 2 });
    // Encabezado
    page.drawRectangle({ x: 12, y: H - 70, width: W - 24, height: 58, color: azul });
    page.drawText(state.rifa.nombre || "Rifa", { x: 28, y: H - 48, size: 20, font: bold, color: rgb(1, 1, 1) });
    page.drawText("COMPROBANTE", { x: 28, y: H - 64, size: 9, font, color: rgb(0.9, 0.9, 1) });

    let y = H - 100;
    const line = (label, val, big) => {
      page.drawText(label, { x: 28, y, size: 9, font, color: gris });
      page.drawText(String(val), { x: 28, y: y - 15, size: big ? 15 : 12, font: big ? bold : font, color: rgb(0, 0, 0) });
      y -= 40;
    };
    line("Comprador", comprador.nombre || "-", true);
    line("Teléfono", comprador.telefono || "-");

    // Números (chips)
    page.drawText("Números", { x: 28, y, size: 9, font, color: gris });
    y -= 20;
    let x = 28;
    nums.forEach((n) => {
      const txt = fmtNum(n.numero);
      const w = bold.widthOfTextAtSize(txt, 13) + 16;
      if (x + w > W - 28) { x = 28; y -= 26; }
      page.drawRectangle({ x, y: y - 6, width: w, height: 20, color: rgb(0.93, 0.95, 1), borderColor: azul, borderWidth: 1 });
      page.drawText(txt, { x: x + 8, y, size: 13, font: bold, color: azul });
      x += w + 8;
    });

    // Pie
    const precio = Number(state.rifa.precio || 0);
    const total = nums.length * precio;
    const vendedor = (state.profile && state.profile.nombre) || "";
    const fecha = new Date().toLocaleDateString("es-AR");
    page.drawText(`Vendedor: ${vendedor}`, { x: 28, y: 40, size: 9, font, color: gris });
    page.drawText(`Fecha: ${fecha}`, { x: 28, y: 28, size: 9, font, color: gris });
    if (total) page.drawText("Total: " + money(total), { x: W - 150, y: 34, size: 13, font: bold, color: azul });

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
    const nums = g.nums.map((n) => `<span class="chip">${fmtNum(n.numero)}</span>`).join("");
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
    ["vender", "asignar", "global", "config"].forEach((name) => {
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
  }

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
      `<button class="cell ${n.estado}" data-id="${n.id}">${fmtNum(n.numero)}</button>`).join("");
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

  function renderListaVendedores() {
    const cont = $("#vendedores-list");
    cont.innerHTML = state.vendedores.map((v) => {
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
            <button class="btn btn-sm" data-rol="${v.id}">${v.rol === "admin" ? "Quitar admin" : "Hacer admin"}</button>
          </div>
        </div>`;
    }).join("");
    $$("#vendedores-list [data-ver]").forEach((b) => b.addEventListener("click", () =>
      verNumerosVendedor(b.dataset.ver, b.dataset.nombre)));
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
    if (filtro) {
      const f = filtro.toLowerCase();
      list = list.filter((n) =>
        fmtNum(n.numero).includes(f) ||
        (n.comprador_nombre || "").toLowerCase().includes(f) ||
        nombreVendedor(n.vendido_por).toLowerCase().includes(f));
    }
    if (!list.length) { cont.innerHTML = `<p class="muted">Sin ventas.</p>`; return; }
    const grupos = agruparPorComprador(list);
    grupos.forEach((g) => { g.vendedorNombre = nombreVendedor(g.vendedor); });
    cont.innerHTML = grupos.map((g) => ventaRow(g, true)).join("");
  }

  $("#buscar-global").addEventListener("input", (e) => renderVentasGlobal(e.target.value.trim()));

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

  // Chequeo de sesión inicial (por si ya estaba logueado)
  sb.auth.getSession();
})();
