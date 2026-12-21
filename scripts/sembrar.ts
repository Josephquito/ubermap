// Migra los datos locales (perfiles/*/viajes.txt, ajustes.json y data/geocache.json) a la base de datos.
// Uso: npm run sembrar   (necesita DATABASE_URL en .env)
import 'dotenv/config';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { db } from '../api/_lib/db';
import { guardarUbicacion, importarTexto } from '../api/_lib/viajes';

const nombreDe = (id: string) => id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

async function main() {
  if (existsSync('data/geocache.json')) {
    const cache = JSON.parse(readFileSync('data/geocache.json', 'utf8')) as Record<string, [number, number] | null>;
    for (const [direccion, c] of Object.entries(cache)) {
      await db.lugar.upsert({ where: { direccion }, update: {}, create: { direccion, lat: c?.[0] ?? null, lon: c?.[1] ?? null } });
    }
    console.log(`Caché de direcciones: ${Object.keys(cache).length}`);
  }
  const ids = readdirSync('perfiles', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const id of ids) {
    const f = `perfiles/${id}/viajes.txt`;
    if (!existsSync(f)) continue;
    const r = await importarTexto(nombreDe(id), readFileSync(f, 'utf8'), 3_600_000);
    console.log(`[${id}] leídos ${r.leidos}, nuevos ${r.nuevos}, ya existían ${r.duplicados}, omitidos ${r.omitidos.length}`);
    const aj = `perfiles/${id}/ajustes.json`;
    if (existsSync(aj)) {
      const marcas = JSON.parse(readFileSync(aj, 'utf8')) as Record<string, { o?: [number, number]; d?: [number, number] }>;
      let n = 0;
      for (const [claveVieja, m] of Object.entries(marcas)) {
        const clave = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(claveVieja) ? claveVieja.split('|')[0] : claveVieja; // las marcas viejas llevaban fecha|duración|km|ganancia
        if (await guardarUbicacion({ perfil: id, id: clave, o: m.o, d: m.d })) n++;
        else console.warn(`  marca sin viaje: ${clave}`);
      }
      console.log(`  marcas manuales aplicadas: ${n}`);
    }
  }
}
main().then(() => db.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
