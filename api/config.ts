import type { VercelRequest, VercelResponse } from '@vercel/node';
import { exigirSesion } from './_lib/auth';

/** Entrega al navegador la clave de Google Maps (restringida por dominio en Google Cloud). Sin clave, el mapa usa Leaflet. */
export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).end();
  if (!exigirSesion(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ mapsKey: process.env.GOOGLE_MAPS_API_KEY ?? null });
}
