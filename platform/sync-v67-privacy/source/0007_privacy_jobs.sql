-- Internal, minimal deletion-request audit and permanent sync denial.
-- No payload, name, email, password or payment details stored here.
CREATE TABLE IF NOT EXISTS champro_privacy_jobs (
 account_id TEXT PRIMARY KEY,
 request_ref TEXT NOT NULL UNIQUE,
 started_at INTEGER NOT NULL,
 finished_at INTEGER,
 phase TEXT NOT NULL CHECK(phase IN ('frozen','complete','financial_review'))
);

CREATE TABLE IF NOT EXISTS champro_privacy_settings (
 name TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
INSERT OR IGNORE INTO champro_privacy_settings(name,enabled) VALUES('account_erasure',0);
-- Block stale bridge/entitlement writers even if they use a different Worker sharing D1.
-- Inserts into another account and deletes by the authorized erasure job are unaffected.
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_account_insert
BEFORE INSERT ON accounts
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.id OR account_id=('wp:'||NEW.wp_user_id))
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_account_restore
BEFORE UPDATE ON accounts
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=OLD.id)
AND (NEW.id<>OLD.id OR NEW.wp_user_id<>OLD.wp_user_id OR NEW.status<>'suspended' OR NEW.plan<>'free' OR NEW.expires_at IS NOT NULL
 OR (NEW.email<>OLD.email AND NEW.email<>('erased-'||NEW.wp_user_id||'@invalid.example'))
 OR (NEW.display_name<>OLD.display_name AND NEW.display_name<>''))
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_records_insert
BEFORE INSERT ON sync_records
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_records_update
BEFORE UPDATE ON sync_records
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_classes_insert
BEFORE INSERT ON sync_classes
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_classes_update
BEFORE UPDATE ON sync_classes
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_photos_insert
BEFORE INSERT ON sync_photos
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_photos_update
BEFORE UPDATE ON sync_photos
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_photo_writes_insert
BEFORE INSERT ON sync_photo_writes
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_photo_writes_update
BEFORE UPDATE ON sync_photo_writes
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_exam_purges_insert
BEFORE INSERT ON sync_exam_purges
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
CREATE TRIGGER IF NOT EXISTS cp_privacy_no_sync_exam_purges_update
BEFORE UPDATE ON sync_exam_purges
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_devices_insert
BEFORE INSERT ON cp_devices
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_devices_update
BEFORE UPDATE ON cp_devices
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_photo_objects_insert
BEFORE INSERT ON cp_photo_objects
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_photo_objects_update
BEFORE UPDATE ON cp_photo_objects
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_records_insert
BEFORE INSERT ON cp_records
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_records_update
BEFORE UPDATE ON cp_records
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_sync_receipts_insert
BEFORE INSERT ON cp_sync_receipts
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_cp_sync_receipts_update
BEFORE UPDATE ON cp_sync_receipts
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_usage_events_insert
BEFORE INSERT ON usage_events
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_usage_events_update
BEFORE UPDATE ON usage_events
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_bonus_credits_insert
BEFORE INSERT ON bonus_credits
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_bonus_credits_update
BEFORE UPDATE ON bonus_credits
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_admin_audit_insert
BEFORE INSERT ON admin_audit
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;

CREATE TRIGGER IF NOT EXISTS cp_privacy_no_admin_audit_update
BEFORE UPDATE ON admin_audit
WHEN EXISTS(SELECT 1 FROM champro_privacy_jobs WHERE account_id=NEW.account_id OR account_id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'champro_account_erased'); END;
