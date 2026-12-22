-- Candidate records stored as one JSON document each (the same shape as the browser demo),
-- and one row of workspace state (settings, question bank, staff users).
CREATE TABLE records (
	id text PRIMARY KEY NOT NULL,
	workspace text NOT NULL,
	token_hash text NOT NULL,
	session_hash text,
	created text NOT NULL,
	doc text NOT NULL,
	version integer DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX records_token_hash ON records (token_hash);
CREATE INDEX records_workspace_created ON records (workspace, created);
CREATE TABLE workspace_state (
	id text PRIMARY KEY NOT NULL,
	data text NOT NULL,
	version integer DEFAULT 0 NOT NULL
);
