-- Agent proposals (cultpodcasts/Api#569): changes a supervised curator's agent asks for, held until a person decides.
-- Nothing is changed by a row. `type` leaves room for other targets (#571, #572).
CREATE TABLE IF NOT EXISTS "proposals" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "parent_id" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "parent_label" TEXT,
    "target_label" TEXT,
    "changes" TEXT NOT NULL,      -- {field: {before, after}}: what was suggested
    "applied" TEXT,               -- {field: value}: what the approver's decision wrote, edits included
    "current" TEXT,               -- {field: value}: what was found instead, when stale
    "reason" TEXT NOT NULL,
    "submitter" TEXT NOT NULL,
    "supervisors" TEXT,           -- JSON array from the submitter's token; NULL means any supervisor
    "idempotency_key" TEXT NOT NULL,
    "item_index" INTEGER NOT NULL,
    "item_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decided_by" TEXT,
    "note" TEXT,
    "created_at" TEXT NOT NULL,
    "claimed_at" TEXT,
    "decided_at" TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS "proposals_idempotency" ON "proposals" ("submitter", "idempotency_key", "item_index");
CREATE INDEX IF NOT EXISTS "proposals_status" ON "proposals" ("status", "created_at");
CREATE INDEX IF NOT EXISTS "proposals_target" ON "proposals" ("type", "target_id", "status");
