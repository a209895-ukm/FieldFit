-- Staff sign-in: one pending email code per address, and events used for rate limiting.
CREATE TABLE login_codes (
	email text PRIMARY KEY NOT NULL,
	code_hash text NOT NULL,
	expires text NOT NULL,
	attempts integer DEFAULT 0 NOT NULL
);
CREATE TABLE rate_events (
	id text PRIMARY KEY NOT NULL,
	key text NOT NULL,
	created text NOT NULL
);
CREATE INDEX rate_events_key_created ON rate_events (key, created);
