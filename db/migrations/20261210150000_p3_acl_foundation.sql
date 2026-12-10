-- migrate:up

-- P3 ACL foundation: group clearance, KB-bound groups and auditable denial reasons.

ALTER TABLE acl_groups
    ADD COLUMN IF NOT EXISTS classification smallint NOT NULL DEFAULT 1;

ALTER TABLE acl_groups DROP CONSTRAINT IF EXISTS ck_acl_groups_classification;
ALTER TABLE acl_groups
    ADD CONSTRAINT ck_acl_groups_classification CHECK (classification BETWEEN 0 AND 2);

-- A personal group must never grant clearance; clearance comes from dept or
-- manual groups. Enforce the invariant in the database, not only in the mapper.
UPDATE acl_groups SET classification = 0 WHERE type = 'user';
ALTER TABLE acl_groups DROP CONSTRAINT IF EXISTS ck_acl_groups_user_classification;
ALTER TABLE acl_groups
    ADD CONSTRAINT ck_acl_groups_user_classification
    CHECK (type <> 'user' OR classification = 0);

ALTER TABLE knowledge_bases
    ADD COLUMN IF NOT EXISTS acl_group_ids uuid[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_knowledge_bases_acl_group_ids
    ON knowledge_bases USING gin (acl_group_ids);

ALTER TABLE audit_logs
    ADD COLUMN IF NOT EXISTS reason text;

-- Backfill ACL groups for departments created before P3. A department group is
-- the direct membership subject; the subtree group is what documents inherit.
INSERT INTO acl_groups (type, ref_id, name, classification)
SELECT 'dept', d.id, d.name, 1
FROM departments d
WHERE NOT EXISTS (
    SELECT 1 FROM acl_groups g WHERE g.type = 'dept' AND g.ref_id = d.id
);

INSERT INTO acl_groups (type, ref_id, name, classification)
SELECT 'dept_subtree', d.id, d.name || '（含子部门）', 1
FROM departments d
WHERE NOT EXISTS (
    SELECT 1 FROM acl_groups g WHERE g.type = 'dept_subtree' AND g.ref_id = d.id
);

-- Existing documents without an explicit ACL inherit the owner department's
-- subtree group. Documents stay invisible when the owner department has no
-- subtree group (fail-closed).
WITH kb_group AS (
    SELECT kb.id AS kb_id, g.id AS group_id
    FROM knowledge_bases kb
    JOIN acl_groups g ON g.type = 'dept_subtree' AND g.ref_id = kb.owner_dept_id
)
UPDATE documents d
SET acl_group_ids = ARRAY[kb_group.group_id]
FROM kb_group
WHERE d.kb_id = kb_group.kb_id
  AND cardinality(d.acl_group_ids) = 0;

WITH kb_group AS (
    SELECT kb.id AS kb_id, g.id AS group_id
    FROM knowledge_bases kb
    JOIN acl_groups g ON g.type = 'dept_subtree' AND g.ref_id = kb.owner_dept_id
)
UPDATE chunks c
SET acl_group_ids = ARRAY[kb_group.group_id]
FROM kb_group
WHERE c.kb_id = kb_group.kb_id
  AND cardinality(c.acl_group_ids) = 0;

WITH kb_group AS (
    SELECT kb.id AS kb_id, g.id AS group_id
    FROM knowledge_bases kb
    JOIN acl_groups g ON g.type = 'dept_subtree' AND g.ref_id = kb.owner_dept_id
)
UPDATE embeddings e
SET acl_group_ids = ARRAY[kb_group.group_id]
FROM kb_group
WHERE e.kb_id = kb_group.kb_id
  AND cardinality(e.acl_group_ids) = 0;

-- migrate:down

ALTER TABLE audit_logs DROP COLUMN IF EXISTS reason;
DROP INDEX IF EXISTS idx_knowledge_bases_acl_group_ids;
ALTER TABLE knowledge_bases DROP COLUMN IF EXISTS acl_group_ids;
ALTER TABLE acl_groups DROP CONSTRAINT IF EXISTS ck_acl_groups_user_classification;
ALTER TABLE acl_groups DROP CONSTRAINT IF EXISTS ck_acl_groups_classification;
ALTER TABLE acl_groups DROP COLUMN IF EXISTS classification;
