-- Account (Riot puuid) of the coach's memory, chats and training plans, like
-- matches (v11): a smurf's never mix with the main's. Only adds a column: rows
-- stored before this stay as they are, with NULL = not known whose they are.
ALTER TABLE ai_memory ADD COLUMN account TEXT;
ALTER TABLE chat_conversations ADD COLUMN account TEXT;
ALTER TABLE lesson_plans ADD COLUMN account TEXT;
