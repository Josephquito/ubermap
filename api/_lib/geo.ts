import { db } from './db';

export type Coord = [number, number];

const GENERICA = /^(y|cuenca|azuay|ecuador|équateur)$/i;
/** Direcciones que Uber recorta ("y, Cuenca...", "Cuenca, Azuay, Ecuador"): no se pueden ubicar. */
export const sinDato = (dir: string) => GENERICA.test(dir.split(',')[0].trim());
export const zonaDe = (dir: string) => (sinDato(dir) ? '(sin dirección)' : dir.split(',')[0].trim());

const expandir = (t: string) =>
  t.replace(/\bC\. /, 'Calle ').replace(/\bPa?je?\. /, 'Pasaje ').replace(/\bPdte\. /, 'Presidente ')
    .replace(/\bCarr\. /, 'Carretera ').replace(/\bAve(nue)? /, 'Avenida ').replace(/\bAv\. /, 'Avenida ');

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Presupuesto de tiempo compartido: Nominatim pide 1 consulta por segundo y las funciones tienen límite. */
export class Presupuesto {
  private fin: number;
  constructor(ms: number) { this.fin = Date.now() + ms; }
  alcanza(ms = 1500) { return Date.now() + ms < this.fin; }
}

export interface Resultado { coord: Coord | null; resuelta: boolean }

/** Busca en la caché de la base; si no está, consulta Nominatim (OpenStreetMap). */
export async function geocodificar(dir: string, p: Presupuesto): Promise<Resultado> {
  if (sinDato(dir)) return { coord: null, resuelta: true };
  const guardada = await db.lugar.findUnique({ where: { direccion: dir } });
  if (guardada) return { coord: guardada.lat !== null && guardada.lon !== null ? [guardada.lat, guardada.lon] : null, resuelta: true };

  const calle = dir.split(',')[0].trim();
  const consultas = [...new Set([dir, expandir(dir), expandir(calle) + ', Cuenca, Ecuador', calle + ', Cuenca'])];
  for (const q of consultas) {
    if (!p.alcanza()) return { coord: null, resuelta: false };
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=ec&viewbox=-79.12,-2.80,-78.90,-3.00&bounded=1&q=' + encodeURIComponent(q);
    await dormir(1100);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'heatmap-viajes-personal/1.0' } });
      const j = (await r.json()) as { lat: string; lon: string }[];
      if (j[0]) {
        const coord: Coord = [+j[0].lat, +j[0].lon];
        await db.lugar.upsert({ where: { direccion: dir }, update: { lat: coord[0], lon: coord[1] }, create: { direccion: dir, lat: coord[0], lon: coord[1] } });
        return { coord, resuelta: true };
      }
    } catch {
      return { coord: null, resuelta: false }; // error de red: se reintenta después
    }
  }
  await db.lugar.upsert({ where: { direccion: dir }, update: {}, create: { direccion: dir, lat: null, lon: null } });
  return { coord: null, resuelta: true };
}
