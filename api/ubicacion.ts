import type { VercelRequest, VercelResponse } from '@vercel/node';
import { exigirSesion } from './_lib/auth';
import { guardarUbicacion } from './_lib/viajes';

const esCoord = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!exigirSesion(req, res)) return;
  try {
    const { perfil, id, o, d, borrar } = req.body ?? {};
    if (typeof perfil !== 'string' || typeof id !== 'string') return res.status(400).json({ error: 'Faltan perfil o id.' });
    if ((o !== undefined && !esCoord(o)) || (d !== undefined && !esCoord(d))) return res.status(400).json({ error: 'Coordenadas inválidas.' });
    const viaje = await guardarUbicacion({ perfil, id, o, d, borrar });
    if (!viaje) return res.status(404).json({ error: 'Viaje no encontrado.' });
    return res.status(200).json({ ok: true, viaje });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' });
  }
}
