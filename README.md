# 🎟️ App de Rifas

Web para vender números de rifa con login por vendedor, asignación de números por
parte del admin, registro de compradores, comprobante en PDF y envío por WhatsApp.

- **Frontend:** HTML + JS puro (sin build). Se publica en **GitHub Pages**.
- **Backend:** **Supabase** (login + base de datos + seguridad RLS).
- **PDF:** se genera en el navegador con `pdf-lib`.
- **WhatsApp:** usa el "compartir" nativo del celular (el PDF va adjunto).

---

## 1) Crear el proyecto en Supabase

1. Entrá a <https://supabase.com> → **New project** (plan gratis alcanza de sobra).
2. Esperá a que termine de crearse (1–2 min).
3. Andá a **SQL Editor → New query**, pegá **todo** el contenido de
   [`supabase_setup.sql`](./supabase_setup.sql) y tocá **Run**.
   - Esto crea las tablas, la seguridad (RLS) y **siembra los 10.000 números (0000–9999)**.
4. Andá a **Project Settings → API** y copiá:
   - **Project URL**
   - **anon public key**

> ⚙️ **Confirmación de email:** por defecto Supabase pide confirmar el email al
> registrarse. Si querés que los vendedores entren al toque sin confirmar, andá a
> **Authentication → Providers → Email** y desactivá *"Confirm email"*.

---

## 2) Configurar las claves

1. Copiá el archivo `config.example.js` y renombralo a **`config.js`**.
2. Completá con tus datos:

```js
window.RIFA_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi...",
  WHATSAPP_MSG: "¡Hola {comprador}! 🎟️ Te paso el comprobante de \"{rifa}\". Números: {numeros}.",
};
```

> La *anon key* es **pública por diseño**: no pasa nada si queda en GitHub, porque
> los datos están protegidos por las políticas RLS del SQL.

---

## 3) Subir a GitHub y publicar en GitHub Pages

1. Creá un repositorio en GitHub y subí **todos los archivos** de esta carpeta
   (incluido tu `config.js` ya completado).
2. En el repo: **Settings → Pages**.
3. En **Source** elegí la rama `main` y carpeta `/ (root)` → **Save**.
4. A los minutos tu app queda online en algo como
   `https://tu-usuario.github.io/tu-repo/`.

---

## 4) Crear el primer ADMIN (vos)

1. Abrí la app → pestaña **Registrarme** → creá tu cuenta (si activaste confirmación,
   confirmá el email).
2. Volvé a Supabase → **SQL Editor** y ejecutá (con tu email):

```sql
update public.profiles set rol = 'admin'
where id = (select id from auth.users where email = 'TU-EMAIL@ejemplo.com');
```

3. Recargá la app: ahora vas a ver el menú de **admin** arriba.

---

## 5) Cómo se usa

### Admin
- **Asignar números:** elegís un vendedor y un rango (ej. 0 a 499) → *Asignar*.
  Solo se asignan los que están libres (no pisa vendidos ni asignados a otro).
- **Ventas (todas):** ves todas las ventas, con comprador y quién vendió. Buscador incluido.
  Podés **editar** o **anular** cualquier venta.
- **Configuración:** nombre de la rifa y precio por número.
- **Vendedores:** podés hacer admin / quitar admin a otros.

### Vendedor
- Ve en el medio **sus números** asignados.
- Toca los disponibles → se arma el **carrito** abajo.
- Toca **Vender** → carga **nombre y teléfono** del comprador.
- Se genera el **comprobante PDF** y el botón **Enviar por WhatsApp**.
- Abajo ve **sus ventas**, editables (✏️) o reenviables (📲).

---

## 📄 Sobre el comprobante PDF

Por ahora usa un **diseño propio** (prolijo, con número, comprador, vendedor, fecha y total).
Cuando me pases **tu plantilla**, la cambio para que los datos se impriman encima de ella.

## 📲 Sobre el envío por WhatsApp

- **En el celular:** al tocar *Enviar por WhatsApp* se abre el menú de compartir del
  teléfono con el **PDF ya adjunto** → elegís WhatsApp y el contacto. (Ideal.)
- **En la compu:** como el navegador no permite adjuntar archivos a WhatsApp, se
  **descarga el PDF** y se abre el chat con el mensaje escrito para que lo adjuntes a mano.

---

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | Estructura de la app |
| `styles.css` | Estilos (mobile-first) |
| `app.js` | Toda la lógica |
| `config.example.js` | Plantilla de claves (copiala a `config.js`) |
| `supabase_setup.sql` | Script para crear la base en Supabase |
