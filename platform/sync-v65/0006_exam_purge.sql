CREATE TABLE IF NOT EXISTS sync_exam_purges (
 account_id TEXT NOT NULL, exam_id TEXT NOT NULL,
 PRIMARY KEY(account_id,exam_id)
);
CREATE TABLE IF NOT EXISTS sync_photo_writes (
 account_id TEXT NOT NULL, result_id TEXT NOT NULL, token TEXT NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(account_id,result_id)
);
