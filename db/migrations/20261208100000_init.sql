-- migrate:up

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_search;

CREATE TABLE departments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id uuid,
    path text NOT NULL UNIQUE,
    name text NOT NULL,
    source text NOT NULL,
    synced_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_departments_parent FOREIGN KEY (parent_id)
        REFERENCES departments (id) ON DELETE RESTRICT
);

CREATE INDEX idx_departments_parent_id ON departments (parent_id);

CREATE TABLE employees (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    union_id text NOT NULL,
    name text NOT NULL,
    status text NOT NULL CHECK (status IN ('active', 'left')),
    employee_no text NOT NULL,
    email text,
    title text,
    source text NOT NULL,
    synced_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_employees_union_id ON employees (union_id);
CREATE UNIQUE INDEX uq_employees_employee_no ON employees (employee_no);
CREATE UNIQUE INDEX uq_employees_email ON employees (email) WHERE email IS NOT NULL;
CREATE INDEX idx_employees_status ON employees (status);

CREATE TABLE employee_departments (
    employee_id uuid NOT NULL,
    dept_id uuid NOT NULL,
    is_primary boolean NOT NULL DEFAULT false,
    PRIMARY KEY (employee_id, dept_id),
    CONSTRAINT fk_employee_departments_employee FOREIGN KEY (employee_id)
        REFERENCES employees (id) ON DELETE CASCADE,
    CONSTRAINT fk_employee_departments_dept FOREIGN KEY (dept_id)
        REFERENCES departments (id) ON DELETE RESTRICT
);

CREATE INDEX idx_employee_departments_dept_id ON employee_departments (dept_id);

CREATE TABLE acl_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type text NOT NULL CHECK (type IN ('dept', 'dept_subtree', 'group', 'user')),
    ref_id uuid,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_acl_groups_type_ref
    ON acl_groups (type, ref_id) WHERE ref_id IS NOT NULL;
CREATE UNIQUE INDEX uq_acl_groups_type_name_manual
    ON acl_groups (type, name) WHERE ref_id IS NULL;

CREATE TABLE acl_group_members (
    group_id uuid NOT NULL,
    subject_type text NOT NULL CHECK (subject_type IN ('employee', 'dept', 'group')),
    subject_id uuid NOT NULL,
    PRIMARY KEY (group_id, subject_type, subject_id),
    CONSTRAINT fk_acl_group_members_group FOREIGN KEY (group_id)
        REFERENCES acl_groups (id) ON DELETE CASCADE
);

CREATE INDEX idx_acl_group_members_subject
    ON acl_group_members (subject_type, subject_id);

CREATE TABLE knowledge_bases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    owner_dept_id uuid NOT NULL,
    default_permission text NOT NULL
        CHECK (default_permission IN ('read', 'write', 'manage')),
    classification smallint NOT NULL CHECK (classification BETWEEN 0 AND 2),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_knowledge_bases_owner_dept FOREIGN KEY (owner_dept_id)
        REFERENCES departments (id) ON DELETE RESTRICT,
    CONSTRAINT fk_knowledge_bases_created_by FOREIGN KEY (created_by)
        REFERENCES employees (id) ON DELETE RESTRICT,
    CONSTRAINT uq_knowledge_bases_owner_dept_name UNIQUE (owner_dept_id, name)
);

CREATE INDEX idx_knowledge_bases_owner_dept_id ON knowledge_bases (owner_dept_id);
CREATE INDEX idx_knowledge_bases_created_by ON knowledge_bases (created_by);

CREATE TABLE documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kb_id uuid NOT NULL,
    title text NOT NULL,
    source_uri text NOT NULL,
    classification smallint NOT NULL CHECK (classification BETWEEN 0 AND 2),
    acl_group_ids uuid[] NOT NULL DEFAULT '{}',
    derived_from uuid[] NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'parsing', 'chunking', 'embedding', 'completed', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_documents_kb FOREIGN KEY (kb_id)
        REFERENCES knowledge_bases (id) ON DELETE RESTRICT
);

CREATE INDEX idx_documents_kb_id_status ON documents (kb_id, status);
CREATE INDEX idx_documents_acl_group_ids ON documents USING gin (acl_group_ids);

CREATE TABLE chunks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    doc_id uuid NOT NULL,
    kb_id uuid NOT NULL,
    parent_id uuid,
    chunk_index integer NOT NULL CHECK (chunk_index >= 0),
    content text NOT NULL,
    acl_group_ids uuid[] NOT NULL DEFAULT '{}',
    classification smallint NOT NULL CHECK (classification BETWEEN 0 AND 2),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_chunks_doc FOREIGN KEY (doc_id)
        REFERENCES documents (id) ON DELETE CASCADE,
    CONSTRAINT fk_chunks_kb FOREIGN KEY (kb_id)
        REFERENCES knowledge_bases (id) ON DELETE RESTRICT,
    CONSTRAINT fk_chunks_parent FOREIGN KEY (parent_id)
        REFERENCES chunks (id) ON DELETE CASCADE,
    CONSTRAINT uq_chunks_doc_id_chunk_index UNIQUE (doc_id, chunk_index)
);

CREATE INDEX idx_chunks_kb_id ON chunks (kb_id);
CREATE INDEX idx_chunks_parent_id ON chunks (parent_id);
CREATE INDEX idx_chunks_acl_group_ids ON chunks USING gin (acl_group_ids);

CREATE TABLE embeddings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    chunk_id uuid NOT NULL,
    kb_id uuid NOT NULL,
    dimension smallint NOT NULL CHECK (dimension > 0),
    embedding halfvec NOT NULL,
    content text NOT NULL,
    acl_group_ids uuid[] NOT NULL DEFAULT '{}',
    classification smallint NOT NULL CHECK (classification BETWEEN 0 AND 2),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_embeddings_chunk FOREIGN KEY (chunk_id)
        REFERENCES chunks (id) ON DELETE CASCADE,
    CONSTRAINT fk_embeddings_kb FOREIGN KEY (kb_id)
        REFERENCES knowledge_bases (id) ON DELETE RESTRICT,
    CONSTRAINT uq_embeddings_chunk_id_dimension UNIQUE (chunk_id, dimension)
);

CREATE INDEX idx_embeddings_kb_id ON embeddings (kb_id);
CREATE INDEX idx_embeddings_acl_group_ids ON embeddings USING gin (acl_group_ids);

CREATE TABLE conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    channel text NOT NULL DEFAULT 'feishu' CHECK (channel IN ('feishu')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_conversations_user FOREIGN KEY (user_id)
        REFERENCES employees (id) ON DELETE RESTRICT
);

CREATE INDEX idx_conversations_user_id_created_at
    ON conversations (user_id, created_at DESC);

CREATE TABLE messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content text NOT NULL,
    rendered_content text,
    "references" jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id)
        REFERENCES conversations (id) ON DELETE CASCADE
);

CREATE INDEX idx_messages_conversation_id_created_at
    ON messages (conversation_id, created_at);

CREATE TABLE audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid,
    action text NOT NULL,
    resource_type text NOT NULL,
    resource_id uuid,
    result text NOT NULL CHECK (result IN ('allowed', 'denied')),
    ip text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_actor_id_created_at
    ON audit_logs (actor_id, created_at DESC);
CREATE INDEX idx_audit_logs_resource
    ON audit_logs (resource_type, resource_id, created_at DESC);

-- migrate:down

DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS messages CASCADE;
DROP TABLE IF EXISTS conversations CASCADE;
DROP TABLE IF EXISTS embeddings CASCADE;
DROP TABLE IF EXISTS chunks CASCADE;
DROP TABLE IF EXISTS documents CASCADE;
DROP TABLE IF EXISTS knowledge_bases CASCADE;
DROP TABLE IF EXISTS acl_group_members CASCADE;
DROP TABLE IF EXISTS acl_groups CASCADE;
DROP TABLE IF EXISTS employee_departments CASCADE;
DROP TABLE IF EXISTS employees CASCADE;
DROP TABLE IF EXISTS departments CASCADE;
