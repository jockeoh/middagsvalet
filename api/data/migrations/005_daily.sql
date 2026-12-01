CREATE TABLE IF NOT EXISTS daily_households (
  householdId TEXT PRIMARY KEY REFERENCES households(id),
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_commands (
  householdId TEXT NOT NULL REFERENCES households(id),
  commandId TEXT NOT NULL,
  PRIMARY KEY (householdId,commandId)
);
CREATE TABLE IF NOT EXISTS daily_receipts (
  householdId TEXT NOT NULL REFERENCES households(id),
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (householdId,fingerprint)
);
CREATE TABLE IF NOT EXISTS local_prices (
  productId INTEGER PRIMARY KEY,
  fetched TEXT NOT NULL,
  offers TEXT NOT NULL
);
