-- Team mode per draft: whether the team mode card was on screen at lock-in
-- (5 premades on the Rift) and which team style it showed. NULL on rows
-- stored before this = not recorded, not "off".
ALTER TABLE drafts ADD COLUMN team_mode INTEGER;
ALTER TABLE drafts ADD COLUMN team_style TEXT;
