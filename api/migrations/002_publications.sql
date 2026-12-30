BEGIN;

ALTER TABLE content_items DROP CONSTRAINT content_items_status_check,
  ADD CONSTRAINT content_items_status_check CHECK (status IN ('private','draft','archived','published'));

CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  object_key text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

-- Keep original documents for reconciliation, never for public reads.
CREATE TABLE sanity_imports (
  project text NOT NULL,
  dataset text NOT NULL,
  document_id text NOT NULL,
  source jsonb NOT NULL,
  content_id uuid UNIQUE REFERENCES content_items,
  asset_id uuid REFERENCES assets,
  PRIMARY KEY (project, dataset, document_id)
);

CREATE TABLE publications (
  content_id uuid PRIMARY KEY,
  revision integer NOT NULL,
  section text NOT NULL CHECK (section IN ('post','project','upcoming')),
  slug text NOT NULL CHECK (slug <> ''),
  published_at timestamptz NOT NULL,
  display_order integer,
  metadata jsonb NOT NULL,
  image_id uuid REFERENCES assets,
  UNIQUE (section, slug),
  FOREIGN KEY (content_id, revision) REFERENCES content_revisions
);

CREATE VIEW public_content AS
SELECT p.content_id, p.section, p.slug, p.published_at, p.display_order, p.metadata, p.image_id,
       r.snapshot->>'title' AS title, r.snapshot->>'summary' AS summary,
       r.snapshot->>'body' AS body
FROM publications p
JOIN content_revisions r USING (content_id, revision)
JOIN content_items c ON c.id = p.content_id
WHERE c.status = 'published' AND p.published_at <= now()
  AND c.type = r.snapshot->>'type'
  AND c.type = CASE WHEN p.section = 'post' THEN 'post' ELSE 'project' END;

COMMIT;
