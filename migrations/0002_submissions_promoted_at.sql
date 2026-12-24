-- Signed-out queue promote (cultpodcasts/Api#353): set when a row has been staged (or was already staged or in the catalogue).
-- Not declared in prisma/schema.prisma on purpose: a signed-out submit must keep working before this is applied.
ALTER TABLE "Submissions" ADD COLUMN "promotedAt" DATETIME;
