-- Signed-out queue dismiss (cultpodcasts/Api#488; decision on cultpodcasts/website#848): set when a curator dismisses a
-- row. The row is kept, and hidden from the queue list.
-- Not declared in prisma/schema.prisma on purpose: a signed-out submit must keep working before this is applied.
-- Not applied by any workflow (docs/d1-api-migrations.md). The list works without it; dismiss answers 503 until then.
ALTER TABLE "Submissions" ADD COLUMN "dismissedAt" DATETIME;
