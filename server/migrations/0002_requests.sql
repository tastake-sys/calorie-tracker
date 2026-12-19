-- 追加のお願い（AI が一覧に見つけられなかった食品・種目）。オーナーが見て、アプリのデータに足す
-- kind：food（食品・メニュー）/ exercise（筋トレの種目）
-- status：open（未対応）/ done（足した）/ skip（足さない）
CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  shop TEXT,
  detail TEXT,
  kcal REAL,
  p REAL,
  f REAL,
  c REAL,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created INTEGER NOT NULL
);
CREATE INDEX requests_status ON requests (status, created);
