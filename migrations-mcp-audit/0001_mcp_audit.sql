-- MCP audit log (cultpodcasts/Api#412 D5, D6). Its own D1 database, `cultpodcasts-mcp-audit`: not apiDB, not search.
-- Deliberately outside `migrations/`, which is applied to `cultpodcasts-api`.
CREATE TABLE "mcp_audit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ts" TEXT NOT NULL,              -- UTC ISO-8601 with Z
    "client_id" TEXT NOT NULL,       -- Auth0 azp
    "subject" TEXT,                  -- Auth0 sub
    "tool" TEXT NOT NULL,
    "mode" TEXT NOT NULL CHECK ("mode" IN ('read', 'dry-run', 'apply')),
    "status" TEXT NOT NULL CHECK ("status" IN ('started', 'ok', 'error', 'refused')),
    "args_hash" TEXT NOT NULL,
    "args_summary" TEXT NOT NULL,
    "reason" TEXT,
    "requested_by" TEXT,
    "approved_by" TEXT,
    "plan_hash" TEXT,
    "batch_id" TEXT,
    "http_status" INTEGER,
    "result_summary" TEXT,
    "deleted_records" TEXT,          -- full JSON copy of any record a change deletes (D6), for the undo tool (D7)
    "request_ip" TEXT,
    "worker_version" TEXT NOT NULL,
    "duration_ms" INTEGER
);
CREATE INDEX "idx_mcp_audit_ts" ON "mcp_audit" ("ts");
CREATE INDEX "idx_mcp_audit_tool_ts" ON "mcp_audit" ("tool", "ts");
CREATE INDEX "idx_mcp_audit_client_ts" ON "mcp_audit" ("client_id", "ts");
