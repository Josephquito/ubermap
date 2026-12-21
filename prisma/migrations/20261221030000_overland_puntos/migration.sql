-- CreateTable
CREATE TABLE "Dispositivo" (
    "id" TEXT NOT NULL,
    "perfilId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Dispositivo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Punto" (
    "id" BIGSERIAL NOT NULL,
    "dispositivoId" TEXT NOT NULL,
    "perfilId" TEXT NOT NULL,
    "ts" TIMESTAMPTZ(3) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "velocidad" DOUBLE PRECISION,
    "precision" DOUBLE PRECISION,
    "altitud" DOUBLE PRECISION,
    "movimiento" TEXT[],
    "bateria" DOUBLE PRECISION,
    "viajeId" INTEGER,
    "recibidoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Punto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Dispositivo_tokenHash_key" ON "Dispositivo"("tokenHash");

-- CreateIndex
CREATE INDEX "Punto_perfilId_ts_idx" ON "Punto"("perfilId", "ts");

-- CreateIndex
CREATE INDEX "Punto_viajeId_idx" ON "Punto"("viajeId");

-- CreateIndex
CREATE UNIQUE INDEX "Punto_dispositivoId_ts_key" ON "Punto"("dispositivoId", "ts");

-- AddForeignKey
ALTER TABLE "Dispositivo" ADD CONSTRAINT "Dispositivo_perfilId_fkey" FOREIGN KEY ("perfilId") REFERENCES "Perfil"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Punto" ADD CONSTRAINT "Punto_dispositivoId_fkey" FOREIGN KEY ("dispositivoId") REFERENCES "Dispositivo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Punto" ADD CONSTRAINT "Punto_perfilId_fkey" FOREIGN KEY ("perfilId") REFERENCES "Perfil"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Punto" ADD CONSTRAINT "Punto_viajeId_fkey" FOREIGN KEY ("viajeId") REFERENCES "Viaje"("id") ON DELETE SET NULL ON UPDATE CASCADE;

