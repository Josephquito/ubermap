import type { VercelRequest, VercelResponse } from '@vercel/node';
import { exigirSesion } from './_lib/auth';
import { completarUbicaciones } from './_lib/viajes';

/** Busca en el mapa las direcciones de los viajes que aún no tienen sugerencia (una tanda de ~25 s). */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!exigirSesion(req, res)) return;
  try {
    return res.status(200).json(await completarUbicaciones(undefined, 25000));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' });
  }
}
