-- V2__circle_keys.sql：圈的创建幂等键（026）与 sweep 用的部分索引。
ALTER TABLE circles ADD COLUMN idempotency_key uuid;
CREATE UNIQUE INDEX circles_creator_key_idx ON circles (creator_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX circles_live_idx ON circles (phase) WHERE phase <> 'dissolved';
