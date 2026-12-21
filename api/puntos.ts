import type { VercelRequest, VercelResponse } from '@vercel/node';
import { exigirSesion } from './_lib/auth';
import { db } from './_lib/db';

/** GET /api/puntos?perfil=joseph&dia=2026-12-21 → recorrido GPS de ese día local (Ecuador, UTC-5) + días con datos. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).end();
  if (!exigirSesion(req, res)) return;
  try {
    const perfil = String(req.query.perfil ?? '');
    const dia = String(req.query.dia ?? '');
    if (!perfil) return res.status(400).json({ error: 'Falta perfil.' });
    const dias = await db.$queryRaw<{ dia: string; n: number }[]>`
      SELECT to_char(("ts" AT TIME ZONE 'America/Guayaquil')::date, 'YYYY-MM-DD') AS dia, count(*)::int AS n
      FROM "Punto" WHERE "perfilId" = ${perfil} GROUP BY 1 ORDER BY 1 DESC LIMIT 60`;
    let puntos: { ts: string; lat: number; lon: number; v: number | null }[] = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
      const desde = new Date(`${dia}T00:00:00-05:00`);
      const hasta = new Date(desde.getTime() + 24 * 3600 * 1000);
      const f = await db.punto.findMany({
        where: { perfilId: perfil, ts: { gte: desde, lt: hasta } },
        orderBy: { ts: 'asc' }, take: 20000,
        select: { ts: true, lat: true, lon: true, velocidad: true },
      });
      puntos = f.map((p) => ({ ts: p.ts.toISOString(), lat: p.lat, lon: p.lon, v: p.velocidad }));
    }
    const u = await db.punto.findFirst({ where: { perfilId: perfil }, orderBy: { ts: 'desc' }, select: { ts: true, lat: true, lon: true } });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ dias, puntos, ultimo: u ? { ts: u.ts.toISOString(), lat: u.lat, lon: u.lon } : null });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' });
  }
}
