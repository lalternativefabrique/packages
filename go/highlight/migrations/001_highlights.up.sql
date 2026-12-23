CREATE TABLE IF NOT EXISTS highlights (
    id         TEXT PRIMARY KEY,
    version    INTEGER NOT NULL DEFAULT 0,
    author     TEXT NOT NULL,
    target     TEXT NOT NULL,
    quote      JSONB NOT NULL,
    place      JSONB NOT NULL DEFAULT '{}',
    color      TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    tags       TEXT[] NOT NULL DEFAULT '{}',
    container  TEXT NOT NULL DEFAULT '',
    shared     BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS highlights_author_idx ON highlights (author, created_at);
CREATE INDEX IF NOT EXISTS highlights_target_idx ON highlights (target);
CREATE INDEX IF NOT EXISTS highlights_container_idx ON highlights (container) WHERE container <> '';
CREATE INDEX IF NOT EXISTS highlights_tags_idx ON highlights USING GIN (tags);
