import type { VercelRequest, VercelResponse } from '@vercel/node';
import { iguales } from '../_lib/auth';
import { manejar } from '../_lib/mcp';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const esperado = process.env.MCP_TOKEN ?? '';
  const token = String(req.query.token ?? '');
  if (esperado.length < 20 || !iguales(token, esperado)) return res.status(404).end();
  if (req.method !== 'POST') return res.status(405).setHeader('Allow', 'POST').end();
  const cuerpo = req.body;
  const lote = Array.isArray(cuerpo);
  const respuestas = (await Promise.all((lote ? cuerpo : [cuerpo]).map(manejar))).filter(Boolean);
  if (!respuestas.length) return res.status(202).end();
  return res.status(200).json(lote ? respuestas : respuestas[0]);
}
