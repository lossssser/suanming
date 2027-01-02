CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nickname TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '留言建议',
  category TEXT NOT NULL DEFAULT '其他',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS werewolf_rooms (
  code TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quant_records (
  id TEXT PRIMARY KEY,
  trade_date TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  buy_price REAL,
  buy_shares REAL,
  sell_price REAL,
  market_value REAL,
  remark TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quant_notes (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  content TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trpg_rooms (
  code TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_strategies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_strategy_images (
  strategy_id TEXT NOT NULL REFERENCES stock_strategies(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('3m', '6m', '1y', '3y')),
  mime_type TEXT NOT NULL,
  image_base64 TEXT NOT NULL,
  PRIMARY KEY (strategy_id, period)
);

CREATE TABLE IF NOT EXISTS stock_strategy_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  strategy_id TEXT NOT NULL REFERENCES stock_strategies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('optimization', 'note')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_strategy_logs_strategy_id ON stock_strategy_logs (strategy_id, id);

CREATE TABLE IF NOT EXISTS stock_strategy_inline_images (
  id TEXT PRIMARY KEY,
  strategy_id TEXT NOT NULL REFERENCES stock_strategies(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL,
  image_base64 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_strategy_sections (
  strategy_id TEXT NOT NULL REFERENCES stock_strategies(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL CHECK (section_key IN ('selection', 'buy', 'sell')),
  content TEXT NOT NULL,
  PRIMARY KEY (strategy_id, section_key)
);
