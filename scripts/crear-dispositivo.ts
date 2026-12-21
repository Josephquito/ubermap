// Uso: npx tsx scripts/crear-dispositivo.ts <id> <perfilId> "<nombre>"
// Ej.:  npx tsx scripts/crear-dispositivo.ts iphone-joseph joseph "iPhone de Joseph"
// Imprime el token UNA sola vez; en la base solo queda su hash.
import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
import { db } from '../api/_lib/db';

const [id, perfilId, nombre] = process.argv.slice(2);
if (!id || !perfilId || !nombre) {
  console.error('Uso: crear-dispositivo.ts <id> <perfilId> "<nombre>"');
  process.exit(1);
}

(async () => {
  const perfil = await db.perfil.findUnique({ where: { id: perfilId } });
  if (!perfil) throw new Error(`No existe el perfil "${perfilId}".`);
  if (await db.dispositivo.findUnique({ where: { id } })) throw new Error(`Ya existe el dispositivo "${id}".`);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await db.dispositivo.create({ data: { id, perfilId, nombre, tokenHash } });
  console.log(`\nDispositivo creado: ${id} (${perfilId})\nToken (cópialo ahora, no se vuelve a mostrar):\n\n${token}\n`);
})().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => db.$disconnect());
