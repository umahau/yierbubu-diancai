-- 菜单和推送配置分别保留版本快照。
CREATE TABLE catalog_versions (
  revision INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);

CREATE TABLE settings_versions (
  revision INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);

-- 订单编号和推送尝试编号用于跨请求去重。
CREATE TABLE orders (
  id TEXT PRIMARY KEY COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  data TEXT NOT NULL
) WITHOUT ROWID;

CREATE INDEX orders_created_at_idx ON orders (created_at DESC, id DESC);

CREATE TABLE deliveries (
  order_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (order_id, channel_id, attempt)
) WITHOUT ROWID;

CREATE TABLE login_attempts (
  id TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  count INTEGER NOT NULL
) WITHOUT ROWID;
