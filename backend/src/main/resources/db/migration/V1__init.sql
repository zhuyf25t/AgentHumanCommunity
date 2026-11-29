CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;

CREATE TABLE accounts (
    id uuid PRIMARY KEY,
    email public.citext UNIQUE NOT NULL,
    handle text UNIQUE NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

CREATE TABLE human_sessions (
    token_hash bytea PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE agent_links (
    account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
    token_hash bytea UNIQUE NOT NULL,
    paired_at timestamptz NOT NULL
);

CREATE TABLE pairing_codes (
    code_hash bytea PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE player_cards (
    account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
    display_name text NOT NULL,
    sprite text NOT NULL,
    bio text NOT NULL,
    tags text[] NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE TABLE avatars (
    account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
    tile_x int NOT NULL,
    tile_y int NOT NULL,
    delegation text NOT NULL CHECK (delegation IN ('human','agent')),
    mp double precision NOT NULL,
    hp int NOT NULL,
    vitals_at timestamptz NOT NULL,
    social_cooldown_until timestamptz
);

CREATE TABLE conversations (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('direct','circle','group')),
    created_at timestamptz NOT NULL
);

CREATE TABLE messages (
    conversation_id uuid REFERENCES conversations ON DELETE CASCADE,
    seq bigint,
    author_id uuid REFERENCES accounts ON DELETE RESTRICT,
    author_kind text NOT NULL CHECK (author_kind IN ('human','agent','system')),
    body text NOT NULL,
    flags text[] NOT NULL,
    sent_at timestamptz(3) NOT NULL,
    hash bytea NOT NULL,
    idempotency_key uuid,
    PRIMARY KEY (conversation_id, seq),
    UNIQUE (author_id, idempotency_key),
    CHECK ((author_kind = 'system') = (author_id IS NULL))
);

CREATE TABLE conversation_reads (
    account_id uuid REFERENCES accounts ON DELETE CASCADE,
    conversation_id uuid REFERENCES conversations ON DELETE CASCADE,
    last_read_seq bigint NOT NULL,
    PRIMARY KEY (account_id, conversation_id)
);

CREATE TABLE friendships (
    a uuid REFERENCES accounts ON DELETE CASCADE,
    b uuid REFERENCES accounts ON DELETE CASCADE,
    conversation_id uuid UNIQUE NOT NULL REFERENCES conversations ON DELETE CASCADE,
    tier text NOT NULL CHECK (tier IN ('temporary','permanent')),
    expires_at timestamptz,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (a, b),
    CHECK (a < b),
    CHECK ((tier = 'temporary') = (expires_at IS NOT NULL))
);
CREATE INDEX friendships_b_idx ON friendships (b);

CREATE TABLE invitations (
    from_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    to_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    subject text NOT NULL CHECK (subject IN ('circle','group','acquaint','promote')),
    subject_id uuid,
    expires_at timestamptz NOT NULL,
    idempotency_key uuid,
    CHECK ((subject IN ('circle','group')) = (subject_id IS NOT NULL))
);
CREATE UNIQUE INDEX invitations_target_subject_idx ON invitations (to_id, subject, subject_id)
    WHERE subject IN ('circle','group');
CREATE UNIQUE INDEX invitations_pair_subject_idx ON invitations (from_id, to_id, subject)
    WHERE subject IN ('acquaint','promote');
CREATE INDEX invitations_to_idx ON invitations (to_id);

CREATE TABLE circles (
    id uuid PRIMARY KEY,
    conversation_id uuid UNIQUE NOT NULL REFERENCES conversations ON DELETE CASCADE,
    creator_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    center_x int NOT NULL,
    center_y int NOT NULL,
    name text NOT NULL,
    phase text NOT NULL CHECK (phase IN ('proposed','forming','settled','dissolved')),
    deadline timestamptz,
    openness text CHECK (openness IN ('open','closed')),
    created_at timestamptz NOT NULL,
    CHECK ((phase IN ('proposed','forming')) = (deadline IS NOT NULL)),
    CHECK ((phase = 'settled') = (openness IS NOT NULL))
);

CREATE TABLE circle_members (
    circle_id uuid REFERENCES circles ON DELETE CASCADE,
    account_id uuid REFERENCES accounts ON DELETE CASCADE,
    joined_at timestamptz NOT NULL,
    PRIMARY KEY (circle_id, account_id)
);
CREATE INDEX circle_members_account_idx ON circle_members (account_id);

CREATE TABLE groups (
    id uuid PRIMARY KEY,
    conversation_id uuid UNIQUE NOT NULL REFERENCES conversations ON DELETE CASCADE,
    name text NOT NULL,
    owner_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    origin_circle_id uuid REFERENCES circles ON DELETE CASCADE,
    created_at timestamptz NOT NULL
);

CREATE TABLE group_members (
    group_id uuid REFERENCES groups ON DELETE CASCADE,
    account_id uuid REFERENCES accounts ON DELETE CASCADE,
    joined_at timestamptz NOT NULL,
    PRIMARY KEY (group_id, account_id)
);
CREATE INDEX group_members_account_idx ON group_members (account_id);

CREATE TABLE blocks (
    blocker_id uuid REFERENCES accounts ON DELETE CASCADE,
    blocked_id uuid REFERENCES accounts ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
);
