import { db } from './db';
import { Presupuesto, geocodificar, sinDato, zonaDe, type Coord } from './geo';
import { parsear } from './parser';
import type { Viaje as FilaViaje } from './generated/client';

export const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Forma que consume el front (igual que el JSON de antes, más `perfil`). */
export function aApi(v: FilaViaje) {
  return {
    id: v.clave,
    perfil: v.perfilId,
    fecha: v.fecha,
    servicio: v.servicio,
    duracionMin: v.duracionMin,
    km: v.km,
    origen: v.origen,
    destino: v.destino,
    zona: v.zona,
    zonaDestino: v.zonaDestino,
    ganancia: v.ganancia,
    bruto: v.bruto,
    manualO: v.manualO,
    manualD: v.manualD,
    oLat: v.oLat, oLon: v.oLon, dLat: v.dLat, dLon: v.dLon,
  };
}

export async function listarTodo() {
  const [perfiles, viajes] = await Promise.all([
    db.perfil.findMany({ orderBy: { nombre: 'asc' } }),
    db.viaje.findMany({ orderBy: [{ fecha: 'desc' }, { id: 'asc' }] }),
  ]);
  return { perfiles, viajes: viajes.map(aApi), porUbicar: await contarPendientesDeUbicar() };
}

export interface ResumenCarga {
  perfil: string;
  perfilCreado: boolean;
  leidos: number;
  nuevos: number;
  duplicados: number;
  omitidos: string[];
  ubicadosAuto: number;
  pendientesDeUbicar: number;
}

/** Interpreta el texto pegado y guarda los viajes nuevos del perfil. Idempotente: repetir el texto no duplica. */
export async function importarTexto(nombrePerfil: string, texto: string, ms = 40000): Promise<ResumenCarga> {
  const id = slug(nombrePerfil);
  if (!id) throw new Error('Nombre de perfil vacío');
  const previo = await db.perfil.findUnique({ where: { id } });
  const perfil = previo ?? (await db.perfil.create({ data: { id, nombre: nombrePerfil.trim() } }));

  const { viajes, omitidos } = parsear(texto);
  // La fecha y hora identifica el viaje: no puede haber dos a la misma hora en un perfil.
  const candidatos = viajes.map((v) => ({ v, clave: v.fecha }));
  const existentes = new Set(
    (await db.viaje.findMany({ where: { perfilId: id, clave: { in: candidatos.map((c) => c.clave) } }, select: { clave: true } })).map((x) => x.clave),
  );

  const presupuesto = new Presupuesto(ms);
  const vistas = new Set<string>();
  let nuevos = 0, ubicadosAuto = 0;
  for (const { v, clave } of candidatos) {
    if (existentes.has(clave) || vistas.has(clave)) continue;
    vistas.add(clave);
    const o = await geocodificar(v.origen, presupuesto);
    const d = await geocodificar(v.destino, presupuesto);
    await db.viaje.create({
      data: {
        perfilId: id, clave, fecha: v.fecha, servicio: v.servicio, duracionMin: v.duracionMin, km: v.km,
        origen: v.origen, destino: v.destino, zona: zonaDe(v.origen), zonaDestino: zonaDe(v.destino),
        ganancia: v.ganancia, bruto: v.bruto,
        oAutoLat: o.coord?.[0] ?? null, oAutoLon: o.coord?.[1] ?? null, dAutoLat: d.coord?.[0] ?? null, dAutoLon: d.coord?.[1] ?? null,
        oLat: o.coord?.[0] ?? null, oLon: o.coord?.[1] ?? null, dLat: d.coord?.[0] ?? null, dLon: d.coord?.[1] ?? null,
      },
    });
    nuevos++;
    if (o.coord) ubicadosAuto++;
    if (d.coord) ubicadosAuto++;
  }
  return {
    perfil: perfil.nombre,
    perfilCreado: !previo,
    leidos: viajes.length,
    nuevos,
    duplicados: viajes.length - nuevos,
    omitidos,
    ubicadosAuto,
    pendientesDeUbicar: await contarPendientesDeUbicar(id),
  };
}

const filtroPendientes = (perfilId?: string) => ({
  ...(perfilId ? { perfilId } : {}),
  OR: [{ oAutoLat: null, manualO: false }, { dAutoLat: null, manualD: false }],
});

/** Viajes que aún podrían ubicarse sin marcar a mano (no cuenta direcciones recortadas ni ya buscadas sin éxito). */
export async function contarPendientesDeUbicar(perfilId?: string) {
  const filas = await db.viaje.findMany({ where: filtroPendientes(perfilId), select: { origen: true, destino: true, oAutoLat: true, dAutoLat: true } });
  const dirs = new Set<string>();
  for (const f of filas) {
    if (f.oAutoLat === null) dirs.add(f.origen);
    if (f.dAutoLat === null) dirs.add(f.destino);
  }
  const candidatas = [...dirs].filter((d) => !sinDato(d));
  if (!candidatas.length) return 0;
  // Pendiente = nunca buscada, o buscada con éxito pero aún sin aplicar a este viaje. No cuenta las que ya se buscaron sin resultado.
  const sinResultado = await db.lugar.findMany({ where: { direccion: { in: candidatas }, lat: null }, select: { direccion: true } });
  return candidatas.length - sinResultado.length;
}

/** Intenta ubicar automáticamente los viajes que quedaron sin sugerencia (dentro de un presupuesto de tiempo). */
export async function completarUbicaciones(perfilId?: string, ms = 40000) {
  const presupuesto = new Presupuesto(ms);
  const filas = await db.viaje.findMany({ where: filtroPendientes(perfilId) });
  let ubicados = 0;
  for (const v of filas) {
    const cambios: Record<string, unknown> = {};
    if (v.oAutoLat === null && !sinDato(v.origen)) {
      const r = await geocodificar(v.origen, presupuesto);
      if (r.coord) { cambios.oAutoLat = r.coord[0]; cambios.oAutoLon = r.coord[1]; if (!v.manualO) { cambios.oLat = r.coord[0]; cambios.oLon = r.coord[1]; } ubicados++; }
    }
    if (v.dAutoLat === null && !sinDato(v.destino)) {
      const r = await geocodificar(v.destino, presupuesto);
      if (r.coord) { cambios.dAutoLat = r.coord[0]; cambios.dAutoLon = r.coord[1]; if (!v.manualD) { cambios.dLat = r.coord[0]; cambios.dLon = r.coord[1]; } ubicados++; }
    }
    if (Object.keys(cambios).length) await db.viaje.update({ where: { id: v.id }, data: cambios });
    if (!presupuesto.alcanza()) break;
  }
  return { ubicados, pendientes: await contarPendientesDeUbicar(perfilId) };
}

export interface CambioUbicacion { perfil: string; id: string; o?: Coord; d?: Coord; borrar?: ('o' | 'd')[] | 'o' | 'd' }

/** Guarda inicio y fin de una ruta en una sola transacción. */
export async function guardarUbicacion(c: CambioUbicacion) {
  const where = { perfilId_clave: { perfilId: c.perfil, clave: c.id } };
  const v = await db.viaje.findUnique({ where });
  if (!v) return null;
  const data: Record<string, unknown> = {};
  if (c.o) Object.assign(data, { oLat: c.o[0], oLon: c.o[1], manualO: true });
  if (c.d) Object.assign(data, { dLat: c.d[0], dLon: c.d[1], manualD: true });
  for (const k of [c.borrar].flat().filter(Boolean) as ('o' | 'd')[]) {
    Object.assign(data, k === 'o'
      ? { oLat: v.oAutoLat, oLon: v.oAutoLon, manualO: false }
      : { dLat: v.dAutoLat, dLon: v.dAutoLon, manualD: false });
  }
  return aApi(await db.viaje.update({ where, data }));
}

export async function resumenPerfiles() {
  const perfiles = await db.perfil.findMany({ orderBy: { nombre: 'asc' } });
  const out = [];
  for (const p of perfiles) {
    const [n, confirmadas, agg, rango] = await Promise.all([
      db.viaje.count({ where: { perfilId: p.id } }),
      db.viaje.count({ where: { perfilId: p.id, manualO: true, manualD: true } }),
      db.viaje.aggregate({ where: { perfilId: p.id }, _sum: { ganancia: true, km: true, duracionMin: true } }),
      db.viaje.aggregate({ where: { perfilId: p.id }, _min: { fecha: true }, _max: { fecha: true } }),
    ]);
    const gan = agg._sum.ganancia ?? 0, km = agg._sum.km ?? 0, h = (agg._sum.duracionMin ?? 0) / 60;
    out.push({
      perfil: p.nombre, id: p.id, viajes: n, rutasConfirmadas: confirmadas, rutasPendientes: n - confirmadas,
      gananciaTotal: +gan.toFixed(2), porKm: km ? +(gan / km).toFixed(2) : 0, porHora: h ? +(gan / h).toFixed(2) : 0,
      desde: rango._min?.fecha, hasta: rango._max?.fecha,
    });
  }
  return out;
}
