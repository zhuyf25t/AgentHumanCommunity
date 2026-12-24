-- Preserve the earlier releases. The application never reads this optional archive.
LOCK TABLE circles, circle_members, circle_arrivals, invitations, missed_requests,
  social_invite_receipts IN ACCESS EXCLUSIVE MODE;

CREATE TABLE retired_v2 AS
  SELECT 'circle_arrivals'::text AS source, to_jsonb(a) AS original FROM circle_arrivals a
  UNION ALL SELECT 'invitations', to_jsonb(i) FROM invitations i WHERE subject = 'circle'
  UNION ALL SELECT 'missed_requests', to_jsonb(m) FROM missed_requests m WHERE subject = 'circle'
  UNION ALL SELECT 'social_invite_receipts', to_jsonb(r) FROM social_invite_receipts r WHERE scope <> 'acquaint'
  UNION ALL SELECT 'circles', to_jsonb(c) FROM circles c
    WHERE phase = 'forming' OR openness IS NOT NULL OR paused_at IS NOT NULL OR idle_since IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM retired_v2) THEN
    DROP TABLE retired_v2;
  END IF;
END $$;

-- Retire only the removed kinds. Leave group votes, friend requests and their ordering intact.
DROP TABLE circle_arrivals;
DELETE FROM invitations WHERE subject = 'circle';
DELETE FROM missed_requests WHERE subject = 'circle';
DELETE FROM social_invite_receipts WHERE scope <> 'acquaint';

-- Remove the old checks by their expressions. Several V1 checks were unnamed.
DO $$
DECLARE old_check record;
BEGIN
  FOR old_check IN
    SELECT conrelid::regclass AS relation_name, conname FROM pg_constraint
    WHERE contype = 'c' AND (
      (conrelid IN ('invitations'::regclass, 'missed_requests'::regclass)
        AND pg_get_constraintdef(oid) LIKE '%''circle''%')
      OR (conrelid = 'circles'::regclass AND pg_get_constraintdef(oid) LIKE '%''forming''%'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', old_check.relation_name, old_check.conname);
  END LOOP;
END $$;

ALTER TABLE invitations
  ADD CHECK (subject IN ('acquaint','promote','group')),
  ADD CHECK ((subject = 'group') = (subject_id IS NOT NULL));
ALTER TABLE missed_requests
  ADD CHECK (subject IN ('acquaint','promote','group')),
  ADD CHECK ((subject = 'group') = (subject_id IS NOT NULL));
DROP INDEX invitations_target_subject_idx, invitations_subject_idx;
CREATE UNIQUE INDEX invitations_target_subject_idx
  ON invitations(to_id,subject,subject_id) WHERE subject = 'group';
CREATE INDEX invitations_subject_idx
  ON invitations(subject,subject_id,to_id) WHERE subject = 'group';

-- Only a greeting can now produce a social receipt. Keep its original reply and rate-limit window.
ALTER TABLE social_invite_receipts ADD COLUMN target_id uuid, ADD COLUMN expires_at timestamptz(3);
UPDATE social_invite_receipts SET target_id = (result::jsonb ->> 'to')::uuid,
  expires_at = (result::jsonb ->> 'expiresAt')::timestamptz;
ALTER TABLE social_invite_receipts
  ALTER COLUMN target_id SET NOT NULL, DROP COLUMN scope, DROP COLUMN action,
  DROP COLUMN result, DROP COLUMN agent_greet_target,
  ADD CHECK (sender_id <> target_id), ADD PRIMARY KEY (sender_id,key);
CREATE INDEX social_agent_greet_window_idx ON social_invite_receipts(sender_id,agent_greet_at,target_id)
  WHERE agent_greet_at IS NOT NULL;

-- A zone that was closed before upgrade must not revive its paused circles.
UPDATE circles SET phase = 'dissolved', deadline = NULL, openness = NULL WHERE paused_at IS NOT NULL;

-- A settled circle stays settled even when membership has since fallen below three.
ALTER TABLE circles DROP COLUMN openness, DROP COLUMN paused_at, DROP COLUMN idle_since;
UPDATE circles c SET phase = 'settled', deadline = NULL
  WHERE phase IN ('proposed','forming') AND
    (SELECT count(*) FROM circle_members m WHERE m.circle_id = c.id) >= 3;
UPDATE circles SET phase = 'proposed' WHERE phase = 'forming';
ALTER TABLE circles ADD CHECK (phase IN ('proposed','settled','dissolved')),
  ADD CHECK ((phase = 'proposed') = (deadline IS NOT NULL));

-- The retired friends-only choice applied only to circle invites. Do not broaden consent.
UPDATE agent_settings SET settings = jsonb_set(settings, '{autoAccept}', '"Never"'::jsonb)
  WHERE settings ->> 'autoAccept' = 'FriendsOnly';
UPDATE agent_settings SET settings = settings - 'budget' - 'injection'
  WHERE settings ? 'budget' OR settings ? 'injection';
