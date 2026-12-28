-- 未手动配置时保存自动生成的会话与推送凭据加密密钥。
CREATE TABLE runtime_secrets (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
