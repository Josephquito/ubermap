/*
  Warnings:

  - Made the column `fecha` on table `Viaje` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "Viaje" ALTER COLUMN "fecha" SET NOT NULL;
