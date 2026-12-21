import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db } from './_lib/db';

// Recibe los lotes de la app Overland GPS Tracker (https://overland.p3k.app/api).
// Overland solo da el lote por entregado si la respuesta es exactamente {"result":"ok"};
// con cualquier otra cosa guarda los puntos en el teléfono y reintenta.

export const config = { api: { bodyParser: { sizeLimit: '5mb' } } };

const MAX_PRECISION_M = 100;
// Filtro de ruido: parado, el GPS salta unos metros. Se descarta el punto si está a menos de MIN_DIST_M
// del último guardado, va lento y pasó menos de MAX_GAP_S (así queda 1 punto por minuto aun detenido).
const MIN_DIST_M = 15;
const MAX_VEL_PARADO = 1.5; // m/s
const MAX_GAP_S = 60;

const distM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
};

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
    const filas: any[] = [];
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
    // Orden cronológico y filtro de ruido contra el último punto guardado.
    filas.sort((a, b) => a.ts.getTime() - b.ts.getTime());
    const ultimo = await db.punto.findFirst({ where: { dispositivoId: disp.id }, orderBy: { ts: 'desc' }, select: { ts: true, lat: true, lon: true } });
    let ref: { ts: Date; lat: number; lon: number } | null = ultimo;
    const utiles = [];
    for (const f of filas) {
      const parado = ref && f.ts.getTime() >= ref.ts.getTime()
        && (f.velocidad === null || f.velocidad < MAX_VEL_PARADO)
        && distM(ref, f) < MIN_DIST_M
        && f.ts.getTime() - ref.ts.getTime() < MAX_GAP_S * 1000;
      if (parado) continue;
      utiles.push(f);
      ref = f;
    }
    if (utiles.length) await db.punto.createMany({ data: utiles, skipDuplicates: true });
    return res.status(200).json({ result: 'ok' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' }); // Overland reintentará
  }
}
