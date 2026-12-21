// API local para desarrollo: sirve las mismas funciones de /api que Vercel, en el puerto 3001.
import 'dotenv/config';
import { createServer } from 'node:http';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import login from '../api/login';
import viajes from '../api/viajes';
import ubicacion from '../api/ubicacion';
import ubicar from '../api/ubicar';
import overland from '../api/overland';
import puntos from '../api/puntos';
import config from '../api/config';
import mcp from '../api/mcp/[token]';

const rutas: Record<string, (q: VercelRequest, r: VercelResponse) => unknown> = {
  '/api/login': login, '/api/viajes': viajes, '/api/ubicacion': ubicacion, '/api/ubicar': ubicar,
  '/api/overland': overland, '/api/puntos': puntos, '/api/config': config,
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let body = '';
  for await (const c of req) body += c;
  const q = req as unknown as VercelRequest;
  try { q.body = body ? JSON.parse(body) : undefined; } catch { q.body = undefined; }
  q.query = Object.fromEntries(url.searchParams);
  const r = res as unknown as VercelResponse;
  r.status = (c: number) => { res.statusCode = c; return r; };
  r.json = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); return r; };
  const m = /^\/api\/mcp\/([^/]+)$/.exec(url.pathname);
  let h = rutas[url.pathname];
  if (m) { q.query.token = decodeURIComponent(m[1]); h = mcp; }
  if (!h) { res.statusCode = 404; return res.end(); }
  try { await h(q, r); } catch (e) { console.error(e); if (!res.headersSent) { res.statusCode = 500; res.end('error'); } }
}).listen(3001, () => console.log('API local en http://localhost:3001'));
