DROP INDEX IF EXISTS idx_message_attachments_channel;
DROP INDEX IF EXISTS idx_message_attachments_message;
DROP TABLE IF EXISTS message_attachments;

DELETE FROM messages WHERE char_length(content) < 1;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_check
  CHECK (char_length(content) BETWEEN 1 AND 2000);
