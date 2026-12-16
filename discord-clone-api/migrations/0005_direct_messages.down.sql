DROP INDEX IF EXISTS idx_dm_participants_user;
DROP TABLE IF EXISTS dm_participants;

DELETE FROM channels WHERE type = 2;

ALTER TABLE channels
  DROP CONSTRAINT IF EXISTS chk_channels_dm_guild;

ALTER TABLE channels
  DROP CONSTRAINT IF EXISTS chk_channels_type;

DROP INDEX IF EXISTS idx_channels_guild_name_unique;

ALTER TABLE channels
  ALTER COLUMN guild_id SET NOT NULL;

ALTER TABLE channels
  ADD CONSTRAINT channels_guild_id_name_key UNIQUE (guild_id, name);
