ALTER TABLE invitations
  ALTER COLUMN expires_at DROP NOT NULL,
  ADD COLUMN arrival_seq bigserial PRIMARY KEY,
  ADD COLUMN queued boolean NOT NULL DEFAULT false;

CREATE INDEX invitations_queue_idx ON invitations(to_id, arrival_seq) WHERE queued;

CREATE TABLE missed_requests (
  from_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  subject text NOT NULL, subject_id uuid, expires_at timestamptz,
  expired_at timestamptz NOT NULL, arrival_seq bigint PRIMARY KEY
);
CREATE INDEX missed_requests_inbox_idx ON missed_requests(to_id, expired_at DESC);

CREATE TABLE circle_arrivals (
  circle_id uuid REFERENCES circles ON DELETE CASCADE,
  account_id uuid REFERENCES accounts ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  agent boolean NOT NULL,
  PRIMARY KEY (circle_id, account_id)
);

CREATE TABLE social_invite_receipts (
  sender_id uuid REFERENCES accounts ON DELETE CASCADE,
  scope text NOT NULL, key uuid NOT NULL, action text NOT NULL, result text NOT NULL, until_at timestamptz NOT NULL,
  PRIMARY KEY (sender_id, scope, key)
);
CREATE INDEX social_invite_receipts_expiry ON social_invite_receipts(until_at);

-- Previously issued keys must still replay the original timed greeting after the upgrade.
INSERT INTO social_invite_receipts(sender_id,scope,key,action,result,until_at)
SELECT from_id,'acquaint',idempotency_key,to_id::text,
       jsonb_build_object('from',from_id,'to',to_id,'subject',jsonb_build_object('kind','Acquaint'),
         'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text,
       expires_at + interval '24 hours'
FROM invitations WHERE subject = 'acquaint' AND idempotency_key IS NOT NULL AND expires_at > now()
ON CONFLICT DO NOTHING;

-- Preserve historical circle expirations; only live invitations switch to the circle's lifetime.
WITH expired AS (
  DELETE FROM invitations i WHERE subject = 'circle' AND
    (expires_at <= now() OR NOT EXISTS (
      SELECT 1 FROM circles c WHERE c.id = i.subject_id AND c.phase <> 'dissolved'
    )) RETURNING *
)
INSERT INTO missed_requests(from_id,to_id,subject,subject_id,expires_at,expired_at,arrival_seq)
SELECT from_id,to_id,subject,subject_id,expires_at,LEAST(expires_at,now()),arrival_seq FROM expired
WHERE expires_at > now() - interval '7 days';

-- Existing timed requests keep their deadlines. Circle invitations follow the circle lifecycle.
UPDATE invitations SET expires_at = NULL WHERE subject = 'circle';
WITH ranked AS (
  SELECT arrival_seq, row_number() OVER (PARTITION BY to_id ORDER BY arrival_seq) AS slot
  FROM invitations WHERE expires_at IS NULL OR expires_at > now()
)
UPDATE invitations i SET queued = true, expires_at = NULL
FROM ranked r WHERE i.arrival_seq = r.arrival_seq AND r.slot > 20;
