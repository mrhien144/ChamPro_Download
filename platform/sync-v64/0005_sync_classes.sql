-- Additive only. Leave sync_records, accounts, payment tables and R2 untouched.
-- Independent collection keeps older legacy-v1 clients compatible.
CREATE TABLE IF NOT EXISTS sync_classes (
 account_id TEXT NOT NULL,
 kind TEXT NOT NULL DEFAULT 'class' CHECK(kind='class'),
 record_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision >= 1),
 payload_json TEXT NOT NULL,
 deleted_at TEXT,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(account_id,kind,record_id)
);
CREATE INDEX IF NOT EXISTS sync_classes_account_updated
 ON sync_classes(account_id,updated_at,kind,record_id);
