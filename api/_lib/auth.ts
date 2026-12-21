import { createHmac, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db } from './db';

const MAX_EDAD = 60 * 60 * 24 * 30; // 30 días
const MAX_FALLOS = 8;
const VENTANA_MS = 15 * 60 * 1000;

const secreto = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('Falta SESSION_SECRET (mínimo 16 caracteres).');
  return s;
};
const firmar = (t: string) => createHmac('sha256', secreto()).update(t).digest('hex');

export const iguales = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function crearCookie(req: VercelRequest): string {
  const t = String(Math.floor(Date.now() / 1000));
  const seguro = (req.headers['x-forwarded-proto'] ?? 'http') === 'https' ? '; Secure' : '';
  return `sesion=${t}.${firmar(t)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_EDAD}${seguro}`;
}
export const cookieVacia = () => 'sesion=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0';

export function autenticada(req: VercelRequest): boolean {
  const m = /(?:^|;\s*)sesion=(\d+)\.([a-f0-9]+)/.exec(req.headers.cookie ?? '');
  if (!m) return false;
  if (!iguales(m[2], firmar(m[1]))) return false;
  return Date.now() / 1000 - +m[1] < MAX_EDAD;
}

/** Responde 401 y devuelve false si no hay sesión válida. */
export function exigirSesion(req: VercelRequest, res: VercelResponse): boolean {
  if (autenticada(req)) return true;
  res.status(401).json({ error: 'sin-sesion' });
  return false;
}

const ipDe = (req: VercelRequest) => String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'desconocida').split(',')[0].trim();

/** Comprueba el PIN con límite de intentos fallidos por IP. */
export async function verificarPin(req: VercelRequest, pin: string): Promise<'ok' | 'mal' | 'bloqueado'> {
  const ip = ipDe(req);
  const previo = await db.intento.findUnique({ where: { ip } });
  const vigente = previo && Date.now() - previo.desde.getTime() < VENTANA_MS ? previo : null;
  if (vigente && vigente.n >= MAX_FALLOS) return 'bloqueado';
  const esperado = process.env.APP_PIN ?? '';
  if (/^\d{6}$/.test(esperado) && iguales(pin, esperado)) {
    if (previo) await db.intento.delete({ where: { ip } });
    return 'ok';
  }
  if (vigente) await db.intento.update({ where: { ip }, data: { n: { increment: 1 } } });
  else await db.intento.upsert({ where: { ip }, update: { n: 1, desde: new Date() }, create: { ip, n: 1 } });
  return 'mal';
}
