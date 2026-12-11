# T-042 备份恢复脚本与演练记录

日期：2026-12-11
代码：`feat/t-042-backup-restore`（基于 T-041 合并后的 main）
环境：本机 Docker Compose（ParadeDB PG17，`deploy/compose.yml`），未接触生产数据。

## 脚本

```bash
pnpm backup:db [--dir backups] [--retain-days 14]
pnpm restore:db --dump backups/kb-<stamp>.dump --target kb_restore_<stamp> [--recreate]
```

- `backup-db.cjs`：`pg_dump -Fc` 经 `docker compose exec -T postgres` 输出到主机，写 `.sha256`，按保留天数清理旧 dump；默认目录 `backups/` 已加入 `.gitignore`。
- `restore-db.cjs`：只接受 `kb_restore_*` 目标（`--force` 才放开），拒绝覆盖源库；从 `template0` 建库（ParadeDB 的 `template1` 自带扩展/schema，直接用会报 `schema "paradedb" already exists`），`pg_restore --exit-on-error`，`migrate:status` 必须 `Pending: 0`，然后逐表对比源库与恢复库行数；任一不一致非 0 退出。
- 行数对比表固定 13 张：`knowledge_bases`、`documents`、`chunks`、`embeddings`、`conversations`、`messages`、`employees`、`departments`、`employee_departments`、`acl_groups`、`acl_group_members`、`audit_logs`、`schema_migrations`。

## 演练结果（2026-12-11）

```text
dump:     /Users/fangda/project/github/kb-platform/backups/kb-20261211T034802Z.dump
bytes:    6,804,643
sha256:   acc57dc82f9d5bfcba38c7055e24feb5a3e49298abd43139ea23e9461d1bc747
target:   kb_restore_t042 (template0)
restoreMs: 845
migrationsPending: 0
mismatches: 0
```

| 表 | 源库 | 恢复库 | 一致 |
|---|---|---|---|
| knowledge_bases | 7 | 7 | ✅ |
| documents | 221 | 221 | ✅ |
| chunks | 2936 | 2936 | ✅ |
| embeddings | 1512 | 1512 | ✅ |
| conversations | 76 | 76 | ✅ |
| messages | 220 | 220 | ✅ |
| employees | 48 | 48 | ✅ |
| departments | 24 | 24 | ✅ |
| employee_departments | 48 | 48 | ✅ |
| acl_groups | 87 | 87 | ✅ |
| acl_group_members | 20 | 20 | ✅ |
| audit_logs | 567 | 567 | ✅ |
| schema_migrations | 5 | 5 | ✅ |

- 恢复库保留在本地供抽查；确认后可删：
  `docker compose -f deploy/compose.yml exec postgres dropdb -U postgres kb_restore_t042`。
- 演练只覆盖 PostgreSQL；MinIO 对象备份仍按 RUNBOOK §6 的 `mc mirror` 执行，未在本次演练范围内。
- 首次演练失败原因与修复：`createdb` 默认继承 `template1`，其中已有 ParadeDB 扩展与 `paradedb` schema，dump 的 `CREATE SCHEMA paradedb` 冲突导致 `pg_restore` 提前退出（EPIPE）；改为 `createdb -T template0` 后通过。

## T-044 索引迁移后复测（2026-12-11）

新增 retention 索引迁移（`Applied: 6`）后重新演练：

```text
dump:     backups/kb-20261211T141815Z.dump (7,467,879 bytes, sha256 f7ee70d6…)
target:   kb_restore_p4final
restoreMs: 2068
migrationsPending: 0
mismatches: 0
```

13/13 表行数一致：documents 221、chunks 2936、embeddings 1512、conversations 137、messages 1860、audit_logs 21907、schema_migrations 6 等。
恢复库保留本地供抽查；确认后可 `dropdb kb_restore_p4final`。
