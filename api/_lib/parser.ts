// Interpreta el texto que Uber entrega al copiar el detalle de cada viaje.

export interface ViajeLeido {
  fecha: string | null;
  servicio: string | null;
  duracionMin: number;
  km: number;
  origen: string;
  destino: string;
  ganancia: number;
  bruto: number | null;
}

export interface ResultadoParseo {
  viajes: ViajeLeido[];
  omitidos: string[];
}

const MESES: Record<string, number> = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, set: 9, oct: 10, nov: 11, dic: 12 };
const p2 = (n: number | string) => String(n).padStart(2, '0');

const num = (s: string) => parseFloat(s.replace(/\./g, '').replace(',', '.'));
const dinero = (s: string): number | null => {
  const m = s.match(/([+-]?\d[\d.]*,\d{2}|\d+(?:\.\d+)?)\s*US\$/);
  return m ? num(m[1]) : null;
};

export function parseFecha(linea: string): string | null {
  const b = linea.match(/^(.*?)\s*•\s*(\d{1,2}) ([a-zA-Z]{3,5})\.? (\d{4})\s*•\s*(\d{1,2}):(\d{2})/);
  if (b && MESES[b[3].toLowerCase()]) {
    return `${b[4]}-${p2(MESES[b[3].toLowerCase()])}-${p2(b[2])}T${p2(b[5])}:${b[6]}`;
  }
  const l = linea.replace(/^fecha:?\s*/i, '').trim().toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  let y: string, mo: string | number, d: string, rest: string;
  let m = l.match(/^(\d{4})-(\d{2})-(\d{2})[ t]+(.*)$/);
  if (m) { [, y, mo, d, rest] = m; }
  else if ((m = l.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (.*)$/))) { [, d, mo, y, rest] = m; }
  else if ((m = l.match(/^(\d{1,2}) (?:de )?([a-z]{3,5})[a-z]* (?:de )?(\d{4}) (.*)$/)) && MESES[m[2]]) { d = m[1]; mo = MESES[m[2]]; y = m[3]; rest = m[4]; }
  else return null;
  const t = rest.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(a|p)?/);
  if (!t) return null;
  let h = +t[1];
  if (t[3] === 'p' && h < 12) h += 12;
  if (t[3] === 'a' && h === 12) h = 0;
  return `${y}-${p2(mo)}-${p2(d)}T${p2(h)}:${t[2]}`;
}

function duracionMin(s: string): number {
  let min = 0;
  const h = s.match(/(\d+)\s*h/), m = s.match(/(\d+)\s*min/), sg = s.match(/(\d+)\s*seg/);
  if (h) min += +h[1] * 60;
  if (m) min += +m[1];
  if (sg) min += +sg[1] / 60;
  return Math.round(min * 100) / 100;
}

function finCuerpoDe(lineas: string[], ini: number, fin: number): number {
  const seg = lineas.slice(ini, fin);
  let ut = -1;
  seg.forEach((l, i) => { if (l === 'Total') ut = i; });
  if (ut < 0) return seg.length;
  let j = ut + 1;
  while (j < seg.length && !seg[j]) j++;
  return Math.min(j + 1, seg.length);
}

export function parsear(texto: string): ResultadoParseo {
  const lineas = texto.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const idx = lineas.map((l, i) => (l === 'Duración' ? i : -1)).filter((i) => i >= 0);
  const viajes: ViajeLeido[] = [];
  const omitidos: string[] = [];

  idx.forEach((ini, k) => {
    const fin = k + 1 < idx.length ? idx[k + 1] : lineas.length;
    const seg = lineas.slice(ini, fin);
    let ultimoTotal = -1;
    seg.forEach((l, i) => { if (l === 'Total') ultimoTotal = i; });
    const finCuerpo = finCuerpoDe(lineas, ini, fin);
    const cuerpo = seg.slice(0, finCuerpo);

    // La fecha viene antes de "Duración": al final del viaje anterior o al inicio del texto.
    const pre = k === 0 ? lineas.slice(0, ini) : lineas.slice(idx[k - 1], ini).slice(finCuerpoDe(lineas, idx[k - 1], ini));
    let fecha: string | null = null, servicio: string | null = null;
    for (const l of [...cuerpo, ...pre]) {
      fecha = parseFecha(l);
      if (fecha) { servicio = l.includes('•') ? l.split('•')[0].trim() : null; break; }
    }

    const val = (etq: string) => {
      const i = cuerpo.indexOf(etq);
      if (i < 0) return null;
      for (let j = i + 1; j < cuerpo.length; j++) if (cuerpo[j]) return cuerpo[j];
      return null;
    };
    const durTxt = val('Duración');
    const kmTxt = val('Distancia');
    const iDist = cuerpo.indexOf('Distancia');
    const dirs: string[] = [];
    for (let j = iDist + 2; j < cuerpo.length && dirs.length < 2; j++) {
      const l = cuerpo[j];
      if (!l) continue;
      if (/^Puntos obtenidos|^Tus ganancias/.test(l)) break;
      dirs.push(l);
    }
    let ganancia: number | null = null;
    cuerpo.forEach((l, i) => {
      if (l !== 'Tus ganancias') return;
      for (let j = i + 1; j < cuerpo.length; j++) {
        if (!cuerpo[j]) continue;
        const v = dinero(cuerpo[j]);
        if (v !== null) ganancia = v;
        break;
      }
    });
    if (ganancia === null && ultimoTotal >= 0) ganancia = dinero(seg[finCuerpo - 1] || '');
    const bruto = cuerpo.includes('Pagos del usuario') ? dinero(val('Pagos del usuario') || '') : null;

    const kmLimpio = kmTxt ? kmTxt.replace(/[^\d.,]/g, '') : '';
    const km = kmLimpio ? (kmLimpio.includes(',') ? num(kmLimpio) : parseFloat(kmLimpio)) : null;
    if (!durTxt || km === null || dirs.length < 2 || ganancia === null) {
      omitidos.push(`Viaje #${k + 1} incompleto (${fecha ?? 'sin fecha'})`);
      return;
    }
    viajes.push({ fecha, servicio, duracionMin: duracionMin(durTxt), km, origen: dirs[0], destino: dirs[1], ganancia, bruto });
  });
  return { viajes, omitidos };
}

/** Clave estable del viaje, para no duplicar al volver a cargar el mismo texto. */
export function claveBase(v: ViajeLeido): string {
  return [v.fecha, v.duracionMin, v.km, v.ganancia].join('|');
}
