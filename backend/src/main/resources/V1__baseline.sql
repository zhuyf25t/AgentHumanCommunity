-- 1 / accounts
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  email public.citext NOT NULL UNIQUE,
  handle text COLLATE "C" NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
  CHECK (char_length(email::text) BETWEEN 1 AND 254),
  CHECK (handle ~ '^[a-z0-9_]{3,20}$'),
  CHECK (password_hash <> '')
);

-- 2 / invite_codes
CREATE TABLE IF NOT EXISTS invite_codes (
  code text COLLATE "C" PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6,16}$'),
  uses integer NOT NULL CHECK (uses BETWEEN 1 AND 10000),
  used integer NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND uses),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 60),
  created_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz(3)
);

-- 3 / conversations
CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('direct', 'circle', 'group')),
  created_at timestamptz(3) NOT NULL
);

-- 4 / human_sessions
CREATE TABLE IF NOT EXISTS human_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS human_sessions_account_idx ON human_sessions(account_id);
CREATE INDEX IF NOT EXISTS human_sessions_expiry_idx ON human_sessions(expires_at);

-- 5 / agent_links
CREATE TABLE IF NOT EXISTS agent_links (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  paired_at timestamptz(3) NOT NULL
);

-- 6 / pairing_codes
CREATE TABLE IF NOT EXISTS pairing_codes (
  code_hash bytea PRIMARY KEY CHECK (octet_length(code_hash) = 32),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS pairing_codes_expiry_idx ON pairing_codes(expires_at);

-- 7 / account_bans
CREATE TABLE IF NOT EXISTS account_bans (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  until timestamptz(3) NOT NULL,
  reason text NOT NULL DEFAULT ''
);

-- 8 / player_cards
CREATE TABLE IF NOT EXISTS player_cards (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 16),
  skin_id text NOT NULL DEFAULT 'default'
    CHECK (skin_id COLLATE "C" ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'),
  bio text NOT NULL CHECK (char_length(bio) <= 140),
  tags text[] NOT NULL CHECK (
    cardinality(tags) <= 8 AND COALESCE(array_ndims(tags), 1) = 1
    AND array_position(tags, NULL) IS NULL
  ),
  college text CHECK (char_length(college) BETWEEN 1 AND 20),
  campus_identity text CHECK (campus_identity IN (
    'Undergraduate', 'MastersStudent', 'DoctoralStudent', 'Staff', 'Alumni'
  )),
  about text CHECK (char_length(about) BETWEEN 1 AND 500),
  updated_at timestamptz(3) NOT NULL
);

-- 9 / skin_grants
CREATE TABLE IF NOT EXISTS skin_grants (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  skin_id text NOT NULL CHECK (skin_id COLLATE "C" ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND skin_id <> 'default'),
  PRIMARY KEY (account_id, skin_id)
);

-- 10 / avatars
CREATE TABLE IF NOT EXISTS avatars (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  delegation text NOT NULL CHECK (delegation IN ('human', 'agent')),
  mp double precision NOT NULL CHECK (mp >= 0 AND mp < 'Infinity'::double precision),
  mp_at timestamptz(3) NOT NULL,
  hp integer NOT NULL CHECK (hp >= 0),
  hp_at timestamptz(3) NOT NULL,
  social_cooldown_until timestamptz(3)
);

-- 11 / friendships
CREATE TABLE IF NOT EXISTS friendships (
  a uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('temporary','permanent')),
  created_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3),
  PRIMARY KEY (a,b),
  CHECK (a < b),
  CHECK ((tier = 'temporary') = (expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS friendships_b_idx ON friendships(b);

-- 12 / blocks
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- 13 / invitations
CREATE TABLE IF NOT EXISTS invitations (
  arrival_seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  subject text NOT NULL,
  subject_id uuid,
  expires_at timestamptz(3),
  queued boolean NOT NULL DEFAULT false,
  CHECK (from_id <> to_id),
  CHECK (subject IN ('acquaint','promote','circle','group')),
  CHECK ((subject IN ('circle','group')) = (subject_id IS NOT NULL)),
  CHECK (subject NOT IN ('acquaint','promote') OR queued = (expires_at IS NULL)),
  CHECK (subject <> 'circle' OR expires_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS invitations_target_subject_idx
  ON invitations(to_id,subject,subject_id) WHERE subject IN ('circle','group');
CREATE UNIQUE INDEX IF NOT EXISTS invitations_pair_subject_idx
  ON invitations(from_id,to_id,subject) WHERE subject IN ('acquaint','promote');
CREATE INDEX IF NOT EXISTS invitations_to_idx ON invitations(to_id);
CREATE INDEX IF NOT EXISTS invitations_queue_idx ON invitations(to_id,arrival_seq) WHERE queued;
CREATE INDEX IF NOT EXISTS invitations_subject_idx
  ON invitations(subject,subject_id,to_id) WHERE subject IN ('circle','group');

-- 14 / missed_requests
CREATE TABLE IF NOT EXISTS missed_requests (
  arrival_seq bigint PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  subject text NOT NULL,
  subject_id uuid,
  expires_at timestamptz(3),
  expired_at timestamptz(3) NOT NULL,
  CHECK (from_id <> to_id),
  CHECK (subject IN ('acquaint','promote','circle','group')),
  CHECK ((subject IN ('circle','group')) = (subject_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS missed_requests_inbox_idx
  ON missed_requests(to_id,expired_at DESC,arrival_seq DESC);
CREATE INDEX IF NOT EXISTS missed_requests_expiry_idx ON missed_requests(expired_at);

-- 15 / social_invite_receipts
CREATE TABLE IF NOT EXISTS social_invite_receipts (
  sender_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('acquaint','circle/invite','agent.act')),
  key uuid NOT NULL,
  action text NOT NULL,
  result text NOT NULL,
  until_at timestamptz(3) NOT NULL,
  agent_greet_target uuid,
  agent_greet_at timestamptz(3),
  CHECK ((agent_greet_target IS NULL AND agent_greet_at IS NULL) OR
         (scope = 'acquaint' AND agent_greet_target IS NOT NULL AND agent_greet_at IS NOT NULL)),
  PRIMARY KEY (sender_id,scope,key)
);
CREATE INDEX IF NOT EXISTS social_invite_receipts_expiry ON social_invite_receipts(until_at);
CREATE INDEX IF NOT EXISTS social_agent_greet_window_idx
  ON social_invite_receipts(sender_id,agent_greet_at,agent_greet_target)
  WHERE agent_greet_target IS NOT NULL;

-- 16 / circles
CREATE TABLE IF NOT EXISTS circles (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by_agent boolean NOT NULL,
  scene_id text NOT NULL CHECK (btrim(scene_id) <> ''),
  center_x integer NOT NULL,
  center_y integer NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  phase text NOT NULL CHECK (phase IN ('proposed','forming','settled','dissolved')),
  deadline timestamptz(3),
  paused_at timestamptz(3),
  idle_since timestamptz(3),
  openness text CHECK (openness IN ('open','closed')),
  created_at timestamptz(3) NOT NULL,
  idempotency_key uuid NOT NULL,
  CHECK ((phase IN ('proposed','forming')) = (deadline IS NOT NULL)),
  CHECK ((phase = 'settled') = (openness IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS circles_creator_key_idx
  ON circles(creator_id,idempotency_key);
CREATE INDEX IF NOT EXISTS circles_live_idx ON circles(phase) WHERE phase <> 'dissolved';
CREATE INDEX IF NOT EXISTS circles_scene_live_idx
  ON circles(scene_id,created_at,id) WHERE phase <> 'dissolved';
CREATE INDEX IF NOT EXISTS circles_agent_window_idx
  ON circles(creator_id,created_at) WHERE created_by_agent;

-- 17 / messages
CREATE TABLE IF NOT EXISTS messages (
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq BETWEEN 1 AND 9007199254740991),
  author_id uuid REFERENCES accounts(id) ON DELETE RESTRICT,
  author_kind text NOT NULL CHECK (author_kind IN ('human', 'agent', 'system')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  flags text[] NOT NULL,
  sent_at timestamptz(3) NOT NULL,
  idempotency_key uuid,
  PRIMARY KEY (conversation_id, seq),
  UNIQUE (author_id, idempotency_key),
  CHECK ((author_kind = 'system') = (author_id IS NULL)),
  CHECK ((author_kind = 'system') = (idempotency_key IS NULL))
);

-- 18 / conversation_reads
CREATE TABLE IF NOT EXISTS conversation_reads (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  last_read_seq bigint NOT NULL CHECK (last_read_seq BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (account_id, conversation_id)
);

-- 19 / conversation_clears
CREATE TABLE IF NOT EXISTS conversation_clears (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  cleared_seq bigint NOT NULL CHECK (cleared_seq BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (account_id, conversation_id)
);

-- 20 / agent_settings
CREATE TABLE IF NOT EXISTS agent_settings (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz(3) NOT NULL
);

-- 21 / card_proposals
CREATE TABLE IF NOT EXISTS card_proposals (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  patch jsonb NOT NULL CHECK (jsonb_typeof(patch) = 'object' AND patch <> '{}'::jsonb),
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 200),
  created_at timestamptz(3) NOT NULL,
  decided_at timestamptz(3),
  accepted boolean,
  CHECK ((decided_at IS NULL) = (accepted IS NULL))
);
CREATE INDEX IF NOT EXISTS card_proposals_account_created
  ON card_proposals (account_id, created_at DESC);

-- 22 / reports
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY,
  reporter_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  target_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  target_handle text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('globalChat', 'player')),
  excerpt text CHECK (char_length(excerpt) BETWEEN 1 AND 200),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  created_at timestamptz(3) NOT NULL,
  handled_at timestamptz(3),
  CHECK ((kind = 'globalChat') = (excerpt IS NOT NULL)),
  CHECK (reporter_id IS NULL OR reporter_id <> target_id)
);
CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at);
CREATE INDEX IF NOT EXISTS reports_reporter ON reports (reporter_id, created_at);

-- 23 / global_mutes
CREATE TABLE IF NOT EXISTS global_mutes (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  until timestamptz(3) NOT NULL,
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200)
);

-- 24 / map_invisible
CREATE TABLE IF NOT EXISTS map_invisible (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);

-- 25 / circle_members
CREATE TABLE IF NOT EXISTS circle_members (
  circle_id uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  joined_at timestamptz(3) NOT NULL,
  PRIMARY KEY (circle_id,account_id)
);
CREATE INDEX IF NOT EXISTS circle_members_account_idx ON circle_members(account_id);

-- 26 / circle_arrivals
CREATE TABLE IF NOT EXISTS circle_arrivals (
  circle_id uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agent boolean NOT NULL,
  PRIMARY KEY (circle_id, account_id),
  CHECK (account_id <> sender_id)
);
CREATE INDEX IF NOT EXISTS circle_arrivals_pair_idx ON circle_arrivals(sender_id,account_id);

-- 27 / groups
CREATE TABLE IF NOT EXISTS groups (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  owner_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  origin_circle_id uuid REFERENCES circles(id) ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL,
  vote_deadline timestamptz(3),
  vote_needed integer,
  dissolved_at timestamptz(3),
  CONSTRAINT group_vote_phase CHECK (
    (vote_deadline IS NULL AND vote_needed IS NULL)
    OR (vote_deadline IS NOT NULL AND vote_needed IS NOT NULL AND vote_needed > 0
        AND origin_circle_id IS NOT NULL AND dissolved_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_one_vote_per_circle
  ON groups(origin_circle_id) WHERE vote_deadline IS NOT NULL;
CREATE INDEX IF NOT EXISTS groups_vote_deadlines
  ON groups(vote_deadline) WHERE vote_deadline IS NOT NULL;

-- 28 / group_members
CREATE TABLE IF NOT EXISTS group_members (
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  joined_at timestamptz(3) NOT NULL,
  join_seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  PRIMARY KEY (group_id,account_id)
);
CREATE INDEX IF NOT EXISTS group_members_account_idx ON group_members(account_id);
