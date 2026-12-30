-- One row per game AND account: match_id alone was the key, so a game played by
-- two accounts of this PC only fitted in one history. SQLite can't change a
-- primary key, so both tables are copied, every row and id included.

-- drafts first: its reference to matches(match_id) would block the change.
-- region: platform of the account that drafted ("EUW1"), NULL = not known.
-- match_row: matches.id of its game, since match_id no longer says whose it is.
CREATE TABLE drafts_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts_ms INTEGER NOT NULL,
  ally_keys TEXT NOT NULL,
  enemy_keys TEXT NOT NULL,
  banned_keys TEXT NOT NULL,
  picked_key TEXT,
  suggested_keys TEXT NOT NULL,
  followed_suggestion INTEGER NOT NULL,
  match_id TEXT,
  team_mode INTEGER,
  team_style TEXT,
  game_id INTEGER,
  account TEXT,
  region TEXT,
  match_row INTEGER
);
INSERT INTO drafts_new (id, ts_ms, ally_keys, enemy_keys, banned_keys, picked_key, suggested_keys,
    followed_suggestion, match_id, team_mode, team_style, game_id, account)
  SELECT id, ts_ms, ally_keys, enemy_keys, banned_keys, picked_key, suggested_keys,
    followed_suggestion, match_id, team_mode, team_style, game_id, account
  FROM drafts;
DROP TABLE drafts;
ALTER TABLE drafts_new RENAME TO drafts;
CREATE INDEX idx_drafts_ts ON drafts(ts_ms DESC);

-- region: only for games saved from the client ("LCU_<id>"); Riot's ids carry
-- theirs ("EUW1_<id>"). NULL on client games stored before this.
CREATE TABLE matches_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  champion_id INTEGER NOT NULL,
  win INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  deaths INTEGER NOT NULL,
  assists INTEGER NOT NULL,
  cs INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  end_ts_ms INTEGER NOT NULL,
  queue_id INTEGER NOT NULL,
  position TEXT NOT NULL,
  opponent_champion_id INTEGER NOT NULL DEFAULT 0,
  vision_score INTEGER,
  gold_earned INTEGER,
  account TEXT,
  region TEXT
);
INSERT INTO matches_new (match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms,
    queue_id, position, opponent_champion_id, vision_score, gold_earned, account)
  SELECT match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms,
    queue_id, position, opponent_champion_id, vision_score, gold_earned, account
  FROM matches ORDER BY end_ts_ms;
DROP TABLE matches;
ALTER TABLE matches_new RENAME TO matches;
CREATE UNIQUE INDEX idx_matches_game ON matches(match_id, ifnull(account, ''), ifnull(region, ''));
CREATE INDEX idx_matches_champ ON matches(champion_id);
CREATE INDEX idx_matches_end ON matches(end_ts_ms DESC);
CREATE INDEX idx_matches_position ON matches(position);
CREATE INDEX idx_matches_opponent ON matches(position, opponent_champion_id);
CREATE INDEX idx_matches_account_end ON matches(account, end_ts_ms);
UPDATE drafts SET match_row = (SELECT m.id FROM matches m WHERE m.match_id = drafts.match_id)
  WHERE match_id IS NOT NULL;
