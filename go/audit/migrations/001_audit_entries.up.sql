CREATE TABLE IF NOT EXISTS audit_entries (
    id           TEXT PRIMARY KEY,
    organization TEXT NOT NULL,
    seq          BIGINT NOT NULL,
    actor        TEXT NOT NULL,
    action       TEXT NOT NULL,
    object       TEXT NOT NULL,
    detail       JSONB,
    at           TIMESTAMPTZ NOT NULL,
    prev_hash    TEXT NOT NULL,
    hash         TEXT NOT NULL,
    UNIQUE (organization, seq)
);

CREATE INDEX IF NOT EXISTS audit_entries_actor_idx ON audit_entries (organization, actor, seq DESC);
CREATE INDEX IF NOT EXISTS audit_entries_object_idx ON audit_entries (organization, object, seq DESC);

-- Only a member of the audit_retention role may delete, and nobody may
-- update or truncate: the application's own role can only add and read.
CREATE OR REPLACE FUNCTION audit_entries_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' AND to_regrole('audit_retention') IS NOT NULL
       AND pg_has_role(current_user, 'audit_retention', 'MEMBER') THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'audit_entries is append-only';
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_entries_append_only ON audit_entries;
CREATE TRIGGER audit_entries_append_only
    BEFORE UPDATE OR DELETE ON audit_entries
    FOR EACH ROW EXECUTE FUNCTION audit_entries_append_only();

DROP TRIGGER IF EXISTS audit_entries_no_truncate ON audit_entries;
CREATE TRIGGER audit_entries_no_truncate
    BEFORE TRUNCATE ON audit_entries
    FOR EACH STATEMENT EXECUTE FUNCTION audit_entries_append_only();
