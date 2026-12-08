-- 清空聊天记录（主人反馈 2026-12-08）：消息链不可改写，所以「清空」只对本人生效，
-- 记下本人看不到的最大序号；会话本身和其他成员的记录都不变。
CREATE TABLE conversation_clears (
    account_id uuid REFERENCES accounts ON DELETE CASCADE,
    conversation_id uuid REFERENCES conversations ON DELETE CASCADE,
    cleared_seq bigint NOT NULL CHECK (cleared_seq >= 0),
    PRIMARY KEY (account_id, conversation_id)
);

-- 永久群退到 2 人及以下时自动解散：剩下的成员仍能读历史，不能再发言。
ALTER TABLE groups ADD COLUMN dissolved_at timestamptz;
