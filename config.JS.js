// ----------------------------------------------------------------------
//  Configuración de la app de rifas (claves de Supabase).
//  La "publishable key" es pública por diseño: es seguro subirla a GitHub
//  porque los datos quedan protegidos por las políticas RLS del SQL.
// ----------------------------------------------------------------------
window.RIFA_CONFIG = {
  SUPABASE_URL: "https://wqhgaqteumivvfgmjgwk.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_lc37YVFfG2qCVdnJxxCEqg_ZFSn1D5l",

  // Mensaje que se arma para WhatsApp (se completa solo con los datos)
  WHATSAPP_MSG: "¡Hola {comprador}! 🎟️ Te paso el comprobante de tu rifa \"{rifa}\". Tus números: {numeros}. ¡Gracias y mucha suerte!",
};
