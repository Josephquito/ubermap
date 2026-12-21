import type { VercelRequest, VercelResponse } from '@vercel/node';
import { autenticada, cookieVacia, crearCookie, verificarPin } from './_lib/auth';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET') return res.status(200).json({ autenticada: autenticada(req) });
    if (req.method === 'DELETE') { res.setHeader('Set-Cookie', cookieVacia()); return res.status(200).json({ ok: true }); }
    if (req.method !== 'POST') return res.status(405).end();
    const pin = String((req.body ?? {}).pin ?? '');
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'El PIN tiene 6 dígitos.' });
    const r = await verificarPin(req, pin);
    if (r === 'bloqueado') return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    if (r === 'mal') return res.status(401).json({ error: 'PIN incorrecto.' });
    res.setHeader('Set-Cookie', crearCookie(req));
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' });
  }
}
