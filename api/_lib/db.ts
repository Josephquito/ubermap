import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client';

const g = globalThis as unknown as { __prisma?: PrismaClient };

function crear(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta la variable de entorno DATABASE_URL.');
  // Neon (producción) usa su adaptador serverless; Postgres local usa el adaptador estándar.
  const adapter = /neon\.tech/.test(url) ? new PrismaNeon({ connectionString: url }) : new PrismaPg({ connectionString: url });
  return new PrismaClient({ adapter });
}

export const db: PrismaClient = (g.__prisma ??= crear());
