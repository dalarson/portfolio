BEGIN;

CREATE TABLE content_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('project','post','note','reference','experience','milestone','idea')),
  status text NOT NULL DEFAULT 'private' CHECK (status IN ('private','draft','archived')),
  title text NOT NULL CHECK (btrim(title) <> ''),
  summary text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', title || ' ' || summary || ' ' || body)
  ) STORED
);
CREATE INDEX content_search ON content_items USING gin(search_vector);
CREATE INDEX content_recent ON content_items(updated_at DESC, id);
CREATE INDEX content_filter ON content_items(type, status);

CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (name = lower(btrim(name)) AND name <> '')
);
CREATE TABLE content_tags (
  content_id uuid REFERENCES content_items,
  tag_id uuid REFERENCES tags,
  PRIMARY KEY (content_id, tag_id)
);
CREATE INDEX tagged_items ON content_tags(tag_id);

CREATE TABLE content_relations (
  source_id uuid REFERENCES content_items,
  target_id uuid REFERENCES content_items,
  relation_type text CHECK (relation_type IN ('related_to','part_of','references','inspired_by','documents')),
  PRIMARY KEY (source_id, target_id, relation_type),
  CHECK (source_id <> target_id)
);
CREATE INDEX incoming_links ON content_relations(target_id);
CREATE UNIQUE INDEX symmetric_links ON content_relations
  (least(source_id,target_id), greatest(source_id,target_id)) WHERE relation_type = 'related_to';

CREATE TABLE content_revisions (
  content_id uuid REFERENCES content_items,
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (content_id, revision)
);

COMMIT;
