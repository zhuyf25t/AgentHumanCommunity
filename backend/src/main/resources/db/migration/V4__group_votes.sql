ALTER TABLE groups
  ADD COLUMN vote_deadline timestamptz,
  ADD COLUMN vote_needed integer,
  ADD CONSTRAINT group_vote_phase CHECK (
    (vote_deadline IS NULL AND vote_needed IS NULL) OR
    (vote_deadline IS NOT NULL AND vote_needed IS NOT NULL AND vote_needed > 0 AND origin_circle_id IS NOT NULL)
  );

-- Several acceptances can share the same millisecond. Preserve their admission order for ownership transfer.
ALTER TABLE group_members ADD COLUMN join_seq bigserial NOT NULL;

-- Existing groups are active. Only unfinished votes compete for the same circle.
CREATE UNIQUE INDEX groups_one_vote_per_circle ON groups(origin_circle_id) WHERE vote_deadline IS NOT NULL;
CREATE INDEX groups_vote_deadlines ON groups(vote_deadline) WHERE vote_deadline IS NOT NULL;
