#!/usr/bin/env node
// Generates the v1.1 admin/auth contract. No runtime dependency: the OpenAPI
// object is plain data, serialized with a small YAML writer.
// Usage: node scripts/openapi-v11.cjs [--check]
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const TARGET = join(process.cwd(), 'docs/api/openapi.yaml');

const errorSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        requestId: { type: 'string', nullable: true },
      },
    },
  },
};

const authMeSchema = {
  type: 'object',
  properties: {
    employeeId: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    roles: {
      type: 'object',
      properties: {
        platformAdmin: { type: 'boolean' },
        knowledgeAdmin: { type: 'boolean' },
      },
    },
    directDepartments: {
      type: 'array',
      items: { $ref: '#/components/schemas/DirectDepartment' },
    },
    csrfToken: { type: 'string', nullable: true },
  },
};

const errorResponse = (description) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

const spec = {
  openapi: '3.0.3',
  info: {
    title: '企业知识助手 API',
    version: '0.1.0',
    description: 'P6/v1.1 新增端点由 scripts/openapi-v11.cjs 生成，不要手改；网页管理端使用 /ui/。',
  },
  servers: [{ url: '/' }],
  paths: {
    '/health': {
      get: {
        summary: '健康检查',
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { status: { type: 'string', example: 'ok' } },
                },
              },
            },
          },
        },
      },
    },
    '/auth/dev-login': {
      post: {
        summary: '开发登录（仅 AUTH_DEV_MODE && NODE_ENV != production）',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['unionId'],
                properties: { unionId: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          200: {
            description: '会话已建立',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthMe' } } },
          },
          403: errorResponse('员工不存在、离职或未启用 dev 模式'),
          404: errorResponse('dev 模式未开启'),
        },
      },
    },
    '/auth/me': {
      get: {
        summary: '当前管理端身份与 CSRF token',
        security: [{ sessionCookie: [] }],
        responses: {
          200: {
            description: '当前会话',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthMe' } } },
          },
          401: errorResponse('未登录或会话过期'),
          403: errorResponse('员工不可用'),
        },
      },
    },
    '/auth/logout': {
      post: {
        summary: '登出并删除服务端会话',
        security: [{ sessionCookie: [] }],
        parameters: [
          {
            name: 'x-csrf-token',
            in: 'header',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: { 204: { description: '已登出' }, 403: errorResponse('CSRF 校验失败') },
      },
    },
    '/auth/feishu/start': {
      get: {
        summary: '开始飞书 OAuth（302 到飞书授权页）',
        responses: {
          302: { description: '重定向到飞书授权页' },
          404: errorResponse('OAuth 未配置'),
        },
      },
    },
    '/auth/feishu/callback': {
      get: {
        summary: '飞书 OAuth 回调（state 一次性、5 分钟）',
        parameters: [
          { name: 'code', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'state', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          302: { description: '成功跳 /ui/；失败跳 /ui/login?error=oauth' },
          404: errorResponse('OAuth 未配置'),
        },
      },
    },
    '/admin/departments': {
      get: {
        summary: '当前管理员可见的部门（平台管理员全部；知识管理员直属部门子树）',
        security: [{ sessionCookie: [] }],
        responses: {
          200: {
            description: '部门列表',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/Department' } },
              },
            },
          },
          403: errorResponse('无管理权限'),
        },
      },
    },
    '/admin/acl-groups': {
      get: {
        summary: 'ACL 组选择器',
        security: [{ sessionCookie: [] }],
        parameters: [
          {
            name: 'type',
            in: 'query',
            schema: { type: 'string', enum: ['dept', 'dept_subtree', 'group', 'user'] },
          },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 80 } },
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
          },
        ],
        responses: {
          200: {
            description: 'ACL 组',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/AclGroup' } },
              },
            },
          },
          403: errorResponse('无管理权限'),
        },
      },
    },
    '/admin/kbs': {
      get: {
        summary: 'KB 列表（scope=managed 时按管理员范围）',
        security: [{ sessionCookie: [] }],
        parameters: [
          { name: 'scope', in: 'query', schema: { type: 'string', enum: ['managed'] } },
          { name: 'ownerDeptId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          200: {
            description: '知识库',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/KnowledgeBase' } },
              },
            },
          },
          403: errorResponse('无管理权限'),
        },
      },
    },
    '/admin/kbs/{kbId}/documents': {
      get: {
        summary: 'KB 内文档列表（keyset 分页）',
        security: [{ sessionCookie: [] }],
        parameters: [
          { name: 'kbId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          {
            name: 'status',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['pending', 'parsing', 'chunking', 'embedding', 'completed', 'failed'],
            },
          },
          {
            name: 'classification',
            in: 'query',
            schema: { type: 'integer', minimum: 0, maximum: 2 },
          },
          { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } },
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
        ],
        responses: {
          200: {
            description: '文档页',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DocumentPage' } },
            },
          },
          403: errorResponse('无管理权限'),
          404: errorResponse('KB 不存在'),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'kb_session' },
    },
    schemas: {
      Error: errorSchema,
      AuthMe: authMeSchema,
      DirectDepartment: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          path: { type: 'string' },
        },
      },
      Department: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          parentId: { type: 'string', format: 'uuid', nullable: true },
          name: { type: 'string' },
          path: { type: 'string' },
        },
      },
      AclGroup: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          type: { type: 'string', enum: ['dept', 'dept_subtree', 'group', 'user'] },
          classification: { type: 'integer', minimum: 0, maximum: 2 },
        },
      },
      KnowledgeBase: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          ownerDeptId: { type: 'string', format: 'uuid' },
          ownerDeptPath: { type: 'string' },
          defaultPermission: { type: 'string' },
          classification: { type: 'integer' },
          aclGroupIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          effectiveAclGroupIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Document: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          status: { type: 'string' },
          progress: { type: 'integer' },
          classification: { type: 'integer' },
          aclGroupIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          errorCode: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      DocumentPage: {
        type: 'object',
        properties: {
          data: { type: 'array', items: { $ref: '#/components/schemas/Document' } },
          nextCursor: { type: 'string', nullable: true },
        },
      },
    },
  },
};

function scalar(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function yamlKey(key) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) ? key : JSON.stringify(key);
}

function inlineValue(value) {
  if (Array.isArray(value)) {
    return value.length === 0 ? '[]' : null;
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value).length === 0 ? '{}' : null;
  }
  return scalar(value);
}

function emit(value, indent) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          const entries = Object.entries(item);
          const [first, ...rest] = entries;
          const inline = inlineValue(first[1]);
          const head =
            inline === null
              ? `${pad}- ${yamlKey(first[0])}:\n${emitObject(Object.entries(first[1]), indent + 4)}`
              : `${pad}- ${yamlKey(first[0])}: ${inline}`;
          return rest.length === 1 && inline !== null
            ? `${head}\n${emitObject(rest, indent + 2)}`
            : rest.length === 0
              ? head
              : `${head}\n${emitObject(rest, indent + 2)}`;
        }
        return `${pad}- ${scalar(item)}`;
      })
      .join('\n');
  }
  return emitObject(Object.entries(value), indent);
}

function emitObject(entries, indent) {
  const pad = ' '.repeat(indent);
  return entries
    .map(([key, value]) => {
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        if (Object.keys(value).length === 0) return `${pad}${yamlKey(key)}: {}`;
        return `${pad}${yamlKey(key)}:\n${emitObject(Object.entries(value), indent + 2)}`;
      }
      if (Array.isArray(value)) {
        if (value.length === 0) return `${pad}${yamlKey(key)}: []`;
        return `${pad}${yamlKey(key)}:\n${emit(value, indent + 2)}`;
      }
      return `${pad}${yamlKey(key)}: ${scalar(value)}`;
    })
    .join('\n');
}

const output = `${emitObject(Object.entries(spec), 0)}\n`;
if (process.argv.includes('--check')) {
  const current = readFileSync(TARGET, 'utf8');
  if (current !== output) {
    console.error('docs/api/openapi.yaml is stale; run pnpm openapi:generate');
    process.exitCode = 1;
  }
} else {
  writeFileSync(TARGET, output);
  console.log(`wrote ${TARGET}`);
}
