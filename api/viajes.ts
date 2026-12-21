import type { VercelRequest, VercelResponse } from '@vercel/node';
import { exigirSesion } from './_lib/auth';
import { listarTodo } from './_lib/viajes';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).end();
  if (!exigirSesion(req, res)) return;
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(await listarTodo());
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error del servidor.' });
  }
}
