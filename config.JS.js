// ----------------------------------------------------------------------
//  Copiá este archivo como  config.js  y completá con tus datos.
//  Los encontrás en Supabase > Project Settings > API
//
//  La "anon key" es pública por diseño: es seguro subirla a GitHub
//  porque los datos quedan protegidos por las políticas RLS del SQL.
// ----------------------------------------------------------------------
window.RIFA_CONFIG = {
  SUPABASE_URL: "https://wqhgaqteumivvfgmjgwk.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndxaGdhcXRldW1pdnZmZ21qZ3drIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4NzUzNDYsImV4cCI6MjExMzQ1MTM0Nn0.L_eJ2idnlQB6Er9jq0zPmCEfoQTaNATFxf3a5fTqtPM",

  // Mensaje que se arma para WhatsApp (se completa solo con los datos)
  WHATSAPP_MSG: "¡Hola {comprador}! 🎟️ Te paso el comprobante de tu rifa \"{rifa}\". Tus números: {numeros}. ¡Gracias y mucha suerte!",
};
