#!/usr/bin/env bash
set -euo pipefail

# 一键安装「深夜车站咖啡馆」主题 + 黑猫站长桌宠双插件到 Antigravity 全局插件目录
# 默认仅安装精简运行版（约 850 KB）；传入 --full 可同时复制源码脚本与原画素材。

FULL_MODE=0
if [[ "${1:-}" == "--full" ]]; then
  FULL_MODE=1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_PLUGINS="${HOME}/.gemini/config/plugins"
mkdir -p "${TARGET_PLUGINS}"

# 1. 安装主题插件 station-cafe
THEME_SRC="${REPO_ROOT}/plugins/station-cafe"
THEME_DST="${TARGET_PLUGINS}/station-cafe"
rm -rf "${THEME_DST}"
cp -R "${THEME_SRC}" "${THEME_DST}"
echo "[1/2] 已安装主题插件 -> ${THEME_DST}"

# 2. 安装黑猫桌宠插件 station-cafe-cat
CAT_SRC="${REPO_ROOT}/plugins/station-cafe-cat"
CAT_DST="${TARGET_PLUGINS}/station-cafe-cat"
rm -rf "${CAT_DST}"

if [[ "${FULL_MODE}" -eq 1 ]]; then
  cp -R "${CAT_SRC}" "${CAT_DST}"
  echo "[2/2] 已安装黑猫桌宠插件（完整开发版） -> ${CAT_DST}"
else
  RUNTIME_FILES=(
    "plugin.json"
    "README.md"
    "assets/logo.svg"
    "sidecars/cat_daemon/sidecar.json"
    "sidecars/cat_daemon/daemon.mjs"
    "sidecars/cat_daemon/cat_widget.js"
  )
  for rel in "${RUNTIME_FILES[@]}"; do
    mkdir -p "${CAT_DST}/$(dirname "${rel}")"
    cp "${CAT_SRC}/${rel}" "${CAT_DST}/${rel}"
  done
  echo "[2/2] 已安装黑猫桌宠插件（精简运行版） -> ${CAT_DST}"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "警告：未检测到 Node.js，黑猫桌宠守护进程依赖 Node.js 运行，请先安装 Node.js (https://nodejs.org/)。" >&2
fi

cat <<'EOF'

安装完成！接下来请按以下 3 步启用：
  1. 完全重启 Antigravity 客户端
  2. 打开 Customizations / Plugins 页面，启用 station-cafe 与 station-cafe-cat
  3. 在主题设置中切换为「深夜车站咖啡馆」（如需信号灯上下文联动，可同时安装 agy-beautify）
EOF
