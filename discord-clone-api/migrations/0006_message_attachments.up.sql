ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_check
  CHECK (char_length(content) BETWEEN 0 AND 2000);

CREATE TABLE IF NOT EXISTS message_attachments (
  id           UUID         PRIMARY KEY,
  channel_id   UUID         NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  message_id   UUID                  REFERENCES messages(id) ON DELETE CASCADE,
  uploader_id  UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename     VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  size_bytes   BIGINT       NOT NULL CHECK (size_bytes > 0),
  storage_key  TEXT         NOT NULL UNIQUE,
  width        INT,
  height       INT,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_message_attachments_message
  ON message_attachments (message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_message_attachments_channel
  ON message_attachments (channel_id, created_at DESC);
