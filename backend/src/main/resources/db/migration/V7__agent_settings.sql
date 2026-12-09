-- Agent 权利（M6.1）：人类在网页填写问卷 E 部分，Agent 只读。整份 JSON 存一列，
-- 字段由 AgentSettings 的 JSON 编解码校验；问卷改题时不必再迁移表结构。
CREATE TABLE agent_settings (
    account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
    settings jsonb NOT NULL,
    updated_at timestamptz NOT NULL
);
