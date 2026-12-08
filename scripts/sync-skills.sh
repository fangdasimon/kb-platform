#!/usr/bin/env bash
# 把 .scaffold/skills（源，供应商中立）同步到 .zcode/skills（ZCode 运行时注册）
# 修改技能后运行：./scripts/sync-skills.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
rsync -a --delete "$ROOT/.scaffold/skills/" "$ROOT/.zcode/skills/"
echo "synced: .scaffold/skills -> .zcode/skills"
