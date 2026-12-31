// SarFact-VM: puente temporal. El servidor viejo pasa cada petición al nuevo, sin guardar nada aquí.
const NUEVO = Deno.env.get('SARFACT_NUEVO') || 'https://qvhtlezxjklhwlnvexje.supabase.co/functions/v1/sarfact';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const h = { ...CORS, 'Content-Type': 'application/json; charset=utf-8' };
  try {
    const r = await fetch(NUEVO + new URL(req.url).search, {
      method: req.method, headers: { 'Content-Type': 'text/plain' }, body: req.method === 'POST' ? await req.text() : undefined,
    });
    return new Response(await r.text(), { status: r.status, headers: h });
  } catch (e) {
    console.error('Puente:', e);
    return new Response(JSON.stringify({ ok: false, codigo: 'SERVIDOR', error: 'Ocurrió un error en el servidor. Intenta de nuevo.' }), { status: 502, headers: h });
  }
});
