-- 利用者。アプリが「クラウドと同期」を始めたときに作る。token は控え（ハッシュ）だけ持つ
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);

-- 日ごとの記録（アプリから送られたもの）。json はアプリの days[日付] と同じ形
-- u：アプリで最後に直した時刻、su：サーバーに届いた時刻（取りに来たアプリへの差分に使う）
CREATE TABLE days (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  json TEXT NOT NULL,
  u INTEGER NOT NULL,
  su INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);
CREATE INDEX days_su ON days (user_id, su);

-- アプリの設定のうち、AI のまとめに要るもの（今日の目標カロリーなど）
CREATE TABLE meta (
  user_id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  u INTEGER NOT NULL
);

-- AI からの書き込み（記録の追加・削除）。アプリが受け取って自分の記録に入れたら消す
-- アプリの記録をサーバーが直接書き換えないので、アプリとAIの書き込みがぶつからない
CREATE TABLE ops (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  op TEXT NOT NULL,
  json TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX ops_user ON ops (user_id, created);

-- 連携コード（アプリで出して、AI のつなぐ画面に入れる）。10分で切れる・1回だけ
CREATE TABLE link_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires INTEGER NOT NULL
);
