/**
 * ============================================================================
 * SarFact-VM — Configuración del cliente
 * Molina Soluciones Digitales
 * ----------------------------------------------------------------------------
 * Esta URL es pública (no es una clave): el servidor valida cada acceso con
 * código de empresa, usuario y contraseña.
 * ============================================================================
 */
window.SF_CONFIG = {

  /* Servidor (Supabase Edge Function) */
  API_URL: 'https://qvhtlezxjklhwlnvexje.supabase.co/functions/v1/sarfact',

  /* Nombre visible en la pantalla de acceso */
  MARCA: 'SarFact-VM',
  SUBMARCA: 'Facturación Honduras · SAR',

  /* Soporte (botón Ayuda y «Acerca de») */
  SOPORTE_NOMBRE: 'Molina Soluciones Digitales',
  SOPORTE_WA: '50433130265',          // WhatsApp de soporte, con código de país
  SOPORTE_WEB: 'molinasoluciones.com',

  /* Sincronización */
  SYNC_DEBOUNCE_MS: 1200,   // espera antes de enviar cambios al servidor
  SYNC_POLL_MS:     20000,  // cada cuánto pregunta al servidor por cambios
  TIMEOUT_MS:       25000,  // tiempo máximo por petición

  /* Muestra el detalle de cada llamada en la consola del navegador */
  DEBUG: false
};
