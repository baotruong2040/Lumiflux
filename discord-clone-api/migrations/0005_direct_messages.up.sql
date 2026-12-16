ALTER TABLE channels
  ALTER COLUMN guild_id DROP NOT NULL;

ALTER TABLE channels
  DROP CONSTRAINT IF EXISTS channels_guild_id_name_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_guild_name_unique
  ON channels (guild_id, name)
  WHERE guild_id IS NOT NULL;

ALTER TABLE channels
  DROP CONSTRAINT IF EXISTS chk_channels_type;

ALTER TABLE channels
  ADD CONSTRAINT chk_channels_type
  CHECK (type IN (0, 1, 2));

ALTER TABLE channels
  DROP CONSTRAINT IF EXISTS chk_channels_dm_guild;

ALTER TABLE channels
  ADD CONSTRAINT chk_channels_dm_guild
  CHECK ((type = 2 AND guild_id IS NULL) OR (type <> 2 AND guild_id IS NOT NULL));

CREATE TABLE IF NOT EXISTS dm_participants (
  channel_id UUID        NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_participants_user
  ON dm_participants (user_id, channel_id);
