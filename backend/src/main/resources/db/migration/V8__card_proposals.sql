-- M6.2：Agent 提交的名片修改建议，主人在网页同意或拒绝。
CREATE TABLE card_proposals (
  id          uuid        PRIMARY KEY,
  account_id  uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  card        jsonb       NOT NULL,
  note        text        NOT NULL CHECK (char_length(note) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL,
  decided_at  timestamptz,
  accepted    boolean,
  CHECK ((decided_at IS NULL) = (accepted IS NULL))
);

CREATE INDEX card_proposals_account_created ON card_proposals (account_id, created_at DESC);
