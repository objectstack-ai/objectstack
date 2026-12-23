-- fleet-write-service: one row per webhook delivery. ⛔ No column holds a payload's text (record.mjs, header).
CREATE TABLE IF NOT EXISTS deliveries (
  delivery_id   TEXT PRIMARY KEY,          -- X-GitHub-Delivery; a redelivery carries the same one
  request_id    TEXT,                      -- NULL when the payload's is not in the relay's shape
  dispatched_at TEXT,                      -- the seat's clock at the dispatch; NULL when absent or misspelled
  received_at   TEXT NOT NULL,             -- this service's clock at the first receipt
  sender        TEXT,                      -- sender.login of the signed delivery, never the payload
  target_repo   TEXT,                      -- NULL when outside the relay's target shape
  ops           TEXT NOT NULL,             -- JSON list of op names; a name outside the table is "unknown"
  answer        TEXT NOT NULL,             -- accepted | refused | dead-letter
  problem_count INTEGER NOT NULL,          -- how many reasons the validator gave; the reasons are not kept
  source_commit TEXT,                      -- the commit the answering service was built from
  receipts      INTEGER NOT NULL DEFAULT 1 -- times this delivery arrived
);
CREATE INDEX IF NOT EXISTS deliveries_received_at ON deliveries (received_at);
CREATE INDEX IF NOT EXISTS deliveries_request_id ON deliveries (request_id);
