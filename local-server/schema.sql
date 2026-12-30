-- One authoritative PostgreSQL database per server. Never put database credentials on clients.
CREATE TABLE IF NOT EXISTS sync_workspaces (
  id text PRIMARY KEY,
  next_sequence bigint NOT NULL DEFAULT 0 CHECK(next_sequence>=0),
  next_invoice bigint NOT NULL DEFAULT 0 CHECK(next_invoice>=0),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Permanent tombstones for removed, never-approved legacy financial data.
-- Old offline devices must not recreate a retired journal or source record.
CREATE TABLE IF NOT EXISTS sync_retired_legacy_records (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  entity text NOT NULL,
  record_id text NOT NULL,
  reason text NOT NULL DEFAULT '',
  retired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,entity,record_id)
);

CREATE TABLE IF NOT EXISTS sync_records (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  entity text NOT NULL,
  record_id text NOT NULL,
  version bigint NOT NULL CHECK (version>0),
  value jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,entity,record_id)
);
CREATE TABLE IF NOT EXISTS sync_commands (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  command_id text NOT NULL,
  fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  actor_id text,
  committed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,command_id)
);
-- Compatible with already-created tables from earlier local PostgreSQL builds.
ALTER TABLE sync_commands ADD COLUMN IF NOT EXISTS actor_id text;
CREATE TABLE IF NOT EXISTS sync_events (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  sequence bigint NOT NULL CHECK(sequence>0),
  command_id text NOT NULL,
  changes jsonb NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,sequence)
);
CREATE INDEX IF NOT EXISTS sync_events_command_idx ON sync_events(workspace,command_id);
-- Multipart TRANSPORT ONLY. Fragments are NOT financial postings.
-- They are private to the original authenticated actor and self-expire.
-- No sync_records, journal or inventory changes occur before full verification.
CREATE TABLE IF NOT EXISTS sync_ingest_chunks (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  owner_id text NOT NULL,
  command_id text NOT NULL,
  sha256 text NOT NULL,
  total_parts integer NOT NULL CHECK(total_parts BETWEEN 1 AND 128),
  part_index integer NOT NULL CHECK(part_index BETWEEN 0 AND 127),
  part_bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,owner_id,command_id,part_index)
);
CREATE INDEX IF NOT EXISTS sync_ingest_chunks_expiry_idx
  ON sync_ingest_chunks(workspace,created_at);

CREATE TABLE IF NOT EXISTS invoice_claims (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  invoice_number text NOT NULL,
  invoice_id text NOT NULL,
  PRIMARY KEY(workspace,invoice_number),
  UNIQUE(workspace,invoice_id)
);

-- Additive-only permanent workshop serial reservation. Retain claims even
-- after a workshop card is hidden or deleted, so a second device cannot
-- accidentally recycle a previously displayed JOB number. No sales,
-- stock, treasury or customer balance is stored in these registry tables.
CREATE TABLE IF NOT EXISTS print_order_sequences (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 9999),
  last_number bigint NOT NULL CHECK (last_number BETWEEN 0 AND 999999999999),
  PRIMARY KEY(workspace,year)
);
CREATE TABLE IF NOT EXISTS print_order_claims (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  order_number text NOT NULL,
  order_id text NOT NULL,
  PRIMARY KEY(workspace,order_number),
  UNIQUE(workspace,order_id)
);

-- New individually authenticated accounts, independent of legacy Firebase records.
-- No plaintext passwords or browser-shared device credentials belong here.
CREATE TABLE IF NOT EXISTS sync_auth_users (
  workspace text NOT NULL,
  user_id text NOT NULL,
  username_normalized text NOT NULL,
  email_normalized text,
  display_name text NOT NULL DEFAULT '',
  role_id text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('active','inactive')),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,user_id),
  UNIQUE(workspace,username_normalized)
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_auth_users_email_unique
  ON sync_auth_users(workspace,email_normalized) WHERE email_normalized IS NOT NULL;
CREATE TABLE IF NOT EXISTS sync_auth_sessions (
  workspace text NOT NULL,
  session_hash text NOT NULL,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,session_hash),
  FOREIGN KEY(workspace,user_id) REFERENCES sync_auth_users(workspace,user_id)
);
CREATE INDEX IF NOT EXISTS sync_auth_sessions_expiry_idx ON sync_auth_sessions(expires_at);
-- Device grants are not interactive sessions. Only the background posting
-- allowlist recognizes these hashes. They cannot open a financial report,
-- directory, Telegram credentials, user management, or a normal UI session.
CREATE TABLE IF NOT EXISTS sync_background_grants (
  workspace text NOT NULL,
  user_id text NOT NULL,
  device_id text NOT NULL,
  grant_hash text NOT NULL,
  password_fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,user_id,device_id),
  UNIQUE(workspace,grant_hash),
  FOREIGN KEY(workspace,user_id) REFERENCES sync_auth_users(workspace,user_id)
);


-- Transactionally queued, post-commit Telegram confirmations.
-- This is NOT a separate database; it is an outbox table in lobnan_main.
CREATE TABLE IF NOT EXISTS sync_telegram_outbox (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 command_id text NOT NULL,
 changes jsonb NOT NULL,
 committed_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0,
 next_part integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,
 last_error text,
 PRIMARY KEY(workspace,command_id)
);
CREATE INDEX IF NOT EXISTS sync_telegram_outbox_pending_idx
 ON sync_telegram_outbox(workspace,next_attempt_at)
 WHERE delivered_at IS NULL;

ALTER TABLE sync_telegram_outbox ADD COLUMN IF NOT EXISTS next_part integer NOT NULL DEFAULT 0;
-- Idempotent financial invoice amendments; receipt and audit linkage remain in the SAME PostgreSQL transaction.
CREATE TABLE IF NOT EXISTS sync_invoice_revision_requests (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 request_id text NOT NULL,
 invoice_id text NOT NULL,
 request_fingerprint text NOT NULL,
 actor_id text,
 receipt jsonb NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,request_id)
);
CREATE INDEX IF NOT EXISTS sync_invoice_revision_invoice_idx ON sync_invoice_revision_requests(workspace,invoice_id);


-- Public Telegram bot subscriptions: explicitly started chats receive future
-- PostgreSQL-committed transaction notifications, without a one-chat limit.
CREATE TABLE IF NOT EXISTS sync_telegram_subscribers (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 chat_id text NOT NULL,
 active boolean NOT NULL DEFAULT true,
 subscribed_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,chat_id)
);

-- One central Telegram long-poller prevents browsers from racing getUpdates.
CREATE TABLE IF NOT EXISTS sync_telegram_bot_offsets (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 bot_id text NOT NULL,
 last_update_id bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(workspace,bot_id)
);

-- Incoming report requests remain durable until one connected app instance
-- acknowledges processing them. The bot need not expose PostgreSQL credentials.
CREATE TABLE IF NOT EXISTS sync_telegram_inbox (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 update_id bigint NOT NULL,
 payload jsonb NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 claim_token text,
 claimed_until timestamptz,
 processed_at timestamptz,
 PRIMARY KEY(workspace,update_id)
);
-- Durable Telegram job lifecycle; safe additive upgrades on existing installations.
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS failed_at timestamptz;
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS failure_code text;
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS progress_message_id bigint;
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS document_delivered_at timestamptz;
ALTER TABLE sync_telegram_inbox ADD COLUMN IF NOT EXISTS document_message_id bigint;
CREATE INDEX IF NOT EXISTS sync_telegram_inbox_pending_idx
 ON sync_telegram_inbox(workspace,received_at)
 WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS sync_telegram_inbox_ready_idx
 ON sync_telegram_inbox(workspace,attempts,received_at)
 WHERE processed_at IS NULL AND failed_at IS NULL;

-- Telegram Mini App cashier. Pair codes are random, hashed, one-use and time-limited.
-- This remains in the SAME authoritative PostgreSQL workspace.
CREATE TABLE IF NOT EXISTS sync_telegram_pos_pair_codes (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 code_hash text NOT NULL,
 app_user_id text NOT NULL,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,code_hash)
);
CREATE INDEX IF NOT EXISTS sync_telegram_pos_pair_expiry_idx
 ON sync_telegram_pos_pair_codes(workspace,expires_at);

CREATE TABLE IF NOT EXISTS sync_telegram_pos_links (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 telegram_user_id text NOT NULL,
 app_user_id text NOT NULL,
 linked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,telegram_user_id),
 UNIQUE(workspace,app_user_id)
);

CREATE TABLE IF NOT EXISTS sync_telegram_pos_drafts (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 draft_id uuid NOT NULL,
 telegram_user_id text NOT NULL,
 app_user_id text NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted')),
 body jsonb NOT NULL,
 invoice_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,draft_id)
);
CREATE INDEX IF NOT EXISTS sync_telegram_pos_owner_drafts_idx
 ON sync_telegram_pos_drafts(workspace,telegram_user_id,updated_at DESC);

-- Per-recipient delivery checkpoints ensure a failed Telegram user does not
-- block other subscribers or cause a completed multipart message to repeat.
CREATE TABLE IF NOT EXISTS sync_telegram_recipients (
 workspace text NOT NULL,
 command_id text NOT NULL,
 chat_id text NOT NULL,
 next_part integer NOT NULL DEFAULT 0 CHECK(next_part>=0),
 attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,
 last_error text,
 PRIMARY KEY(workspace,command_id,chat_id),
 FOREIGN KEY(workspace,command_id) REFERENCES sync_telegram_outbox(workspace,command_id)
);
CREATE INDEX IF NOT EXISTS sync_telegram_recipients_pending_idx
 ON sync_telegram_recipients(workspace,next_attempt_at)
 WHERE delivered_at IS NULL;

-- Durable and owner-private cashier holds, not posted sales or sync events.
CREATE TABLE IF NOT EXISTS sync_pos_held_invoices (
  workspace text NOT NULL REFERENCES sync_workspaces(id),
  hold_id text NOT NULL,
  owner_user_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('desktop','mobile')),
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace,hold_id)
);
CREATE INDEX IF NOT EXISTS sync_pos_held_owner_idx
  ON sync_pos_held_invoices(workspace,owner_user_id,kind,updated_at DESC);

-- Tax print archive only: no FK, trigger or writes to accounting records.
CREATE TABLE IF NOT EXISTS tax_print_archive (
 workspace text NOT NULL, id text NOT NULL, serial text NOT NULL,
 serial_num bigint NOT NULL CHECK(serial_num BETWEEN 0 AND 999999999999),
 payload jsonb NOT NULL, actor_id text NOT NULL,
 PRIMARY KEY(workspace,id), UNIQUE(workspace,serial_num)
);
-- Independent, non-accounting payment follow-up. Old invoice clients never write it.
ALTER TABLE tax_print_archive ADD COLUMN IF NOT EXISTS payment_tracking jsonb;
CREATE TABLE IF NOT EXISTS tax_print_requests (
 workspace text NOT NULL, request_id text NOT NULL, actor_id text NOT NULL,
 fingerprint text NOT NULL, PRIMARY KEY(workspace,request_id)
);

-- Durable, immutable confirmation for Telegram financial operations. Written
-- in the same transaction as the canonical Windows-compatible command.
CREATE TABLE IF NOT EXISTS sync_telegram_financial_requests (
 workspace text NOT NULL REFERENCES sync_workspaces(id),
 request_id uuid NOT NULL,
 telegram_user_id text NOT NULL,
 app_user_id text NOT NULL,
 kind text NOT NULL,
 fingerprint text NOT NULL,
 receipt jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,request_id)
);
