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
  API_URL: 'https://utzrkncfpsgsypcxatsk.supabase.co/functions/v1/api',

  /* Nombre visible en la pantalla de acceso */
  MARCA: 'SarFact-VM',
  SUBMARCA: 'Facturación Honduras · SAR',

  /* Sincronización */
  SYNC_DEBOUNCE_MS: 1200,   // espera antes de enviar cambios al servidor
  SYNC_POLL_MS:     20000,  // cada cuánto pregunta al servidor por cambios
  TIMEOUT_MS:       25000,  // tiempo máximo por petición

  /* Muestra el detalle de cada llamada en la consola del navegador */
  DEBUG: false
};
