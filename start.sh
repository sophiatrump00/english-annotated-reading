#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

DO_BUILD=0
OPEN_BROWSER=1
INSTALL_DESKTOP=0

for arg in "$@"; do
  case "$arg" in
    --build) DO_BUILD=1 ;;
    --no-open) OPEN_BROWSER=0 ;;
    --install-desktop) INSTALL_DESKTOP=1 ;;
    -h|--help)
      cat <<'EOF'
英语沉浸与精读一体化系统 · 一键启动脚本

用法:
  ./start.sh                 一键启动（首次自动构建镜像，启动后自动打开浏览器）
  ./start.sh --build         强制重新构建镜像并启动
  ./start.sh --no-open       仅启动后台服务，不自动打开浏览器
  ./start.sh --install-desktop  安装 Linux 桌面快捷方式（之后可双击图标启动）
EOF
      exit 0
      ;;
  esac
done

if [ "$INSTALL_DESKTOP" -eq 1 ]; then
  APP_DIR="${HOME}/.local/share/applications"
  mkdir -p "$APP_DIR"
  cat > "${APP_DIR}/english-annotated-reading.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=英语沉浸与精读阅读器
Comment=一键启动 English Annotated Reading System 并打开阅读器
Exec=bash -lc 'cd "${ROOT_DIR}" && ./start.sh; read -n 1 -s -r -p "按任意键关闭..."'
Terminal=true
Categories=Education;Office;
EOF
  echo "已安装桌面启动器：${APP_DIR}/english-annotated-reading.desktop"
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "错误：未检测到 docker，请先安装 Docker Desktop 或 Docker Engine。"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "错误：未检测到 docker compose 插件，请升级 Docker Compose v2+。"
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "已自动创建 .env（免改配置，全部参数均可在网页右上角「⚙️ 系统设置」可视化修改）"
fi

APP_PORT="8080"
if [ -f ".env" ]; then
  parsed_port="$(grep -E '^APP_PORT=' .env | tail -n 1 | cut -d= -f2- | tr -d ' "\r' || true)"
  if [ -n "$parsed_port" ]; then
    APP_PORT="$parsed_port"
  fi
fi

IMAGE_EXISTS=0
if docker image inspect english-annotated-reading-app:latest >/dev/null 2>&1; then
  IMAGE_EXISTS=1
fi

if [ "$DO_BUILD" -eq 1 ] || [ "$IMAGE_EXISTS" -eq 0 ]; then
  if [ -z "${PIP_INDEX_URL:-}" ]; then
    # Use fast mirror automatically when reachable and official PyPI is slow
    if curl -fsI --max-time 3 https://pypi.tuna.tsinghua.edu.cn/simple/fastapi/ >/dev/null 2>&1; then
      export PIP_INDEX_URL="https://pypi.tuna.tsinghua.edu.cn/simple"
    fi
  fi
  echo "正在构建并启动服务..."
  docker compose up -d --build
else
  echo "正在启动服务..."
  docker compose up -d
fi

URL="http://localhost:${APP_PORT}"
echo -n "等待服务就绪 (${URL}/api/health)"
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    echo " -> 就绪！"
    curl --max-time 5 -fsS -X POST "http://127.0.0.1:${APP_PORT}/api/catalog/startup" >/dev/null || echo "书目检查未启动，请在书架中手动同步。"
    break
  fi
  echo -n "."
  sleep 2
done

echo ""
echo "=========================================================="
echo "  英语沉浸与精读阅读器已启动：${URL}"
echo "  · 网页内点「⚙️ 系统设置」即可可视化配置 AI 模型与美式发音"
echo "  · 停止服务请运行：./stop.sh"
echo "=========================================================="

if [ "$OPEN_BROWSER" -eq 1 ]; then
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  fi
fi
