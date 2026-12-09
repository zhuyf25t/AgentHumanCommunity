-- M6.3 社区：邀请码注册、举报（保留 30 天）、全服禁言、封号、地图隐身。
-- 全服聊天本身只在内存里，不建表；被举报的那一条会把正文抄进 reports.excerpt。

CREATE TABLE invite_codes (
  code        text        PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6,16}$'),
  uses        integer     NOT NULL CHECK (uses BETWEEN 1 AND 10000),
  used        integer     NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= uses),
  note        text        NOT NULL DEFAULT '' CHECK (char_length(note) <= 60),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz
);

CREATE TABLE reports (
  id              uuid        PRIMARY KEY,
  reporter_id     uuid        REFERENCES accounts (id) ON DELETE SET NULL,
  target_id       uuid        REFERENCES accounts (id) ON DELETE CASCADE,
  target_handle   text        NOT NULL,
  kind            text        NOT NULL CHECK (kind IN ('globalChat', 'player')),
  excerpt         text        CHECK (excerpt IS NULL OR char_length(excerpt) <= 200),
  reason          text        NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  created_at      timestamptz NOT NULL,
  handled_at      timestamptz
);
CREATE INDEX reports_created ON reports (created_at);
CREATE INDEX reports_reporter ON reports (reporter_id, created_at);

CREATE TABLE global_mutes (
  account_id  uuid        PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  until       timestamptz NOT NULL,
  reason      text        NOT NULL DEFAULT ''
);

CREATE TABLE map_invisible (
  account_id  uuid        PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE
);

-- 封号：管理员工具写入，同时删掉该账号的登录会话、Agent 凭证和配对码；登录时检查。
CREATE TABLE account_bans (
  account_id  uuid        PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  until       timestamptz NOT NULL,
  reason      text        NOT NULL DEFAULT ''
);
