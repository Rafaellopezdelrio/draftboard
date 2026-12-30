-- The game each champ select ended in: its id, 0 = none (dodge), NULL = not
-- known (stored before this, or the app was closed at the start). The account
-- that drafted it, NULL on older rows.
ALTER TABLE drafts ADD COLUMN game_id INTEGER;
ALTER TABLE drafts ADD COLUMN account TEXT;
