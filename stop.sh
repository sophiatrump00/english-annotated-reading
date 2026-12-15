#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ "${1:-}" = "--down" ]; then
  docker compose down
  echo "已停止并移除容器（PostgreSQL 与书籍数据卷已安全保留）。"
else
  docker compose stop
  echo "已暂停所有服务容器（数据完整保留，下次运行 ./start.sh 秒级恢复）。"
fi
