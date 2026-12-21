import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db } from './_lib/db';

// Recibe los lotes de la app Overland GPS Tracker (https://overland.p3k.app/api).
// Overland solo da el lote por entregado si la respuesta es exactamente {"result":"ok"};
// con cualquier otra cosa guarda los puntos en el teléfono y reintenta.

export const config = { api: { bodyParser: { sizeLimit: '5mb' } } };

const MAX_PRECISION_M = 100;

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();

  const token = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]?.trim();
  if (!token) return res.status(401).json({ error: 'sin-token' });
  const tokenHash = createHash('sha256').update(token).digest('hex');

  try {
    const disp = await db.dispositivo.findUnique({ where: { tokenHash } });
    if (!disp || !disp.activo) return res.status(401).json({ error: 'token-invalido' });

    const features: any[] = Array.isArray(req.body?.locations) ? req.body.locations : [];
    const filas = [];
    for (const f of features) {
      const c = f?.geometry?.coordinates;
      const p = f?.properties ?? {};
      const lon = num(c?.[0]), lat = num(c?.[1]); // GeoJSON: [lon, lat]
      const ts = typeof p.timestamp === 'string' ? new Date(p.timestamp) : null;
      if (lat === null || lon === null || !ts || isNaN(ts.getTime())) continue;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const prec = num(p.horizontal_accuracy);
      if (prec !== null && prec > MAX_PRECISION_M) continue;
      const vel = num(p.speed);
      filas.push({
        dispositivoId: disp.id,
        perfilId: disp.perfilId,
        ts, lat, lon,
        velocidad: vel !== null && vel >= 0 ? vel : null,
        precision: prec,
        altitud: num(p.altitude),
        movimiento: Array.isArray(p.motion) ? p.motion.filter((m: unknown) => typeof m === 'string') : [],
        bateria: num(p.battery_level),
      });
    }
    if (filas.length) await db.punto.createMany({ data: filas, skipDuplicates: true });
    return res.status(200).json({ result: 'ok' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' }); // Overland reintentará
  }
}
