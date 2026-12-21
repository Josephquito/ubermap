-- CreateTable
CREATE TABLE "Perfil" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,

    CONSTRAINT "Perfil_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Viaje" (
    "id" SERIAL NOT NULL,
    "perfilId" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "fecha" TEXT,
    "servicio" TEXT,
    "duracionMin" DOUBLE PRECISION NOT NULL,
    "km" DOUBLE PRECISION NOT NULL,
    "origen" TEXT NOT NULL,
    "destino" TEXT NOT NULL,
    "zona" TEXT NOT NULL,
    "zonaDestino" TEXT NOT NULL,
    "ganancia" DOUBLE PRECISION NOT NULL,
    "bruto" DOUBLE PRECISION,
    "oAutoLat" DOUBLE PRECISION,
    "oAutoLon" DOUBLE PRECISION,
    "dAutoLat" DOUBLE PRECISION,
    "dAutoLon" DOUBLE PRECISION,
    "oLat" DOUBLE PRECISION,
    "oLon" DOUBLE PRECISION,
    "dLat" DOUBLE PRECISION,
    "dLon" DOUBLE PRECISION,
    "manualO" BOOLEAN NOT NULL DEFAULT false,
    "manualD" BOOLEAN NOT NULL DEFAULT false,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Viaje_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lugar" (
    "direccion" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lon" DOUBLE PRECISION,

    CONSTRAINT "Lugar_pkey" PRIMARY KEY ("direccion")
);

-- CreateTable
CREATE TABLE "Intento" (
    "ip" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "desde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Intento_pkey" PRIMARY KEY ("ip")
);

-- CreateIndex
CREATE INDEX "Viaje_perfilId_fecha_idx" ON "Viaje"("perfilId", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "Viaje_perfilId_clave_key" ON "Viaje"("perfilId", "clave");

-- AddForeignKey
ALTER TABLE "Viaje" ADD CONSTRAINT "Viaje_perfilId_fkey" FOREIGN KEY ("perfilId") REFERENCES "Perfil"("id") ON DELETE CASCADE ON UPDATE CASCADE;
