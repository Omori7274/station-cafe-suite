#!/usr/bin/env bash
set -euo pipefail

# 一键安装「深夜车站咖啡馆」主题 + 黑猫站长桌宠双插件 + Obsidian Prism 壁纸与视觉预设
# 默认仅安装精简运行版（约 850 KB）：
#   --full        连同源码脚本与原画素材一起安装
#   --skip-prism  跳过写入 Obsidian Prism 壁纸与视觉预设
# 可通过环境变量 TARGET_CONFIG_DIR 覆盖目标 ~/.gemini/config 目录（便于沙盒验证）。

FULL_MODE=0
SKIP_PRISM=0
for arg in "$@"; do
  case "${arg}" in
    --full) FULL_MODE=1 ;;
    --skip-prism) SKIP_PRISM=1 ;;
    *) echo "未知参数: ${arg}" >&2; exit 1 ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TESTED_PRISM_VERSION="1.1.1"
IS_SANDBOX=0
if [[ -n "${TARGET_CONFIG_DIR:-}" ]]; then
  IS_SANDBOX=1
fi
TARGET_CONFIG_DIR="${TARGET_CONFIG_DIR:-${HOME}/.gemini/config}"
TARGET_PLUGINS="${TARGET_CONFIG_DIR}/plugins"
mkdir -p "${TARGET_PLUGINS}"

# 0. 运行前提示：避免客户端或 Prism 守护进程在运行时回写覆盖 config.json
if [[ "${IS_SANDBOX}" -eq 0 ]]; then
  if pgrep -if antigravity >/dev/null 2>&1 || [[ -f "${TARGET_PLUGINS}/obsidian-prism/.daemon.pid" ]]; then
    echo "警告：检测到 Antigravity 或 Obsidian Prism 守护进程可能正在运行。为防止 Prism 内存配置回写覆盖刚合并的设置，建议先完全退出 Antigravity 客户端后再运行本脚本。" >&2
  fi
fi

# 1. 安装主题插件 station-cafe
THEME_SRC="${REPO_ROOT}/plugins/station-cafe"
THEME_DST="${TARGET_PLUGINS}/station-cafe"
rm -rf "${THEME_DST}"
cp -R "${THEME_SRC}" "${THEME_DST}"
echo "[1/3] 已安装主题插件 -> ${THEME_DST}"

# 2. 安装黑猫桌宠插件 station-cafe-cat
CAT_SRC="${REPO_ROOT}/plugins/station-cafe-cat"
CAT_DST="${TARGET_PLUGINS}/station-cafe-cat"
rm -rf "${CAT_DST}"

if [[ "${FULL_MODE}" -eq 1 ]]; then
  cp -R "${CAT_SRC}" "${CAT_DST}"
  echo "[2/3] 已安装黑猫桌宠插件（完整开发版） -> ${CAT_DST}"
else
  RUNTIME_FILES=(
    "plugin.json"
    "README.md"
    "assets/logo.svg"
    "sidecars/cat_daemon/sidecar.json"
    "sidecars/cat_daemon/daemon.mjs"
    "sidecars/cat_daemon/native_telemetry.mjs"
    "sidecars/cat_daemon/antigravity_step_parser.cjs"
    "sidecars/cat_daemon/cat_widget.js"
  )
  for rel in "${RUNTIME_FILES[@]}"; do
    mkdir -p "${CAT_DST}/$(dirname "${rel}")"
    cp "${CAT_SRC}/${rel}" "${CAT_DST}/${rel}"
  done
  echo "[2/3] 已安装黑猫桌宠插件（精简运行版） -> ${CAT_DST}"
fi

# 3. 还原 Obsidian Prism 壁纸与视觉预设（将壁纸复制到非敏感目录 ~/Pictures/StationCafe，避开 Prism 对 .gemini 目录的安全拦截）
PRISM_INSTALLED=0
if [[ "${SKIP_PRISM}" -eq 0 ]]; then
  PRESET_DIR="${REPO_ROOT}/presets/obsidian-prism"
  WP_TEMPLATE="${PRESET_DIR}/wallpaper.template.json"
  CFG_OVERRIDES="${PRESET_DIR}/config.overrides.json"
  SOURCE_WALLPAPER="${THEME_DST}/assets/station-cafe.jpg"
  if [[ -z "${WALLPAPER_DIR:-}" ]]; then
    if [[ "${IS_SANDBOX}" -eq 1 ]]; then
      WALLPAPER_DIR="$(dirname "${TARGET_CONFIG_DIR}")/station-cafe-wallpapers"
    else
      WALLPAPER_DIR="${HOME}/Pictures/StationCafe"
    fi
  fi
  mkdir -p "${WALLPAPER_DIR}"
  INSTALLED_WALLPAPER="${WALLPAPER_DIR}/station-cafe.jpg"
  cp "${SOURCE_WALLPAPER}" "${INSTALLED_WALLPAPER}"

  if [[ -f "${WP_TEMPLATE}" ]]; then
    TARGET_WP="${TARGET_CONFIG_DIR}/obsidian-prism-wallpaper.json"
    if [[ -f "${TARGET_WP}" ]]; then
      cp "${TARGET_WP}" "${TARGET_WP}.bak"
    fi
    if command -v node >/dev/null 2>&1; then
      node -e '
        const fs = require("fs");
        const [tpl, wpPath, out] = process.argv.slice(1);
        const raw = fs.readFileSync(tpl, "utf8");
        const escaped = JSON.stringify(wpPath).slice(1, -1);
        fs.writeFileSync(out, raw.replaceAll("{{WALLPAPER_PATH}}", escaped), "utf8");
      ' "${WP_TEMPLATE}" "${INSTALLED_WALLPAPER}" "${TARGET_WP}"
      echo "[3/3] 已还原 Obsidian Prism 壁纸配置 -> ${TARGET_WP}"
      echo "      壁纸已复制到安全目录并自动绑定 -> ${INSTALLED_WALLPAPER}"
    else
      echo "警告：未检测到 Node.js，跳过写入 ${TARGET_WP}。安装 Node.js 后重新运行本脚本即可。" >&2
    fi
  fi

  PRISM_DIR="${TARGET_PLUGINS}/obsidian-prism"
  if [[ -d "${PRISM_DIR}" && -f "${CFG_OVERRIDES}" ]]; then
    PRISM_INSTALLED=1
    if [[ -f "${PRISM_DIR}/plugin.json" ]] && command -v node >/dev/null 2>&1; then
      PRISM_VER="$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version||"")}catch{}' "${PRISM_DIR}/plugin.json")"
      if [[ -n "${PRISM_VER}" && "${PRISM_VER}" != "${TESTED_PRISM_VERSION}" ]]; then
        echo "      提示：检测到本机 Obsidian Prism 版本为 ${PRISM_VER}（本套装实测版本为 ${TESTED_PRISM_VERSION}）。若后续接口变更导致信号灯未读取到百分比，会自动回退且不会报错。"
      fi
    fi
    PRISM_CFG="${PRISM_DIR}/config.json"
    PRISM_BASE="${PRISM_CFG}"
    if [[ ! -f "${PRISM_BASE}" ]]; then
      PRISM_BASE="${PRISM_DIR}/config.example.json"
    fi
    if [[ -f "${PRISM_CFG}" ]]; then
      cp "${PRISM_CFG}" "${PRISM_CFG}.bak"
    fi
    if command -v node >/dev/null 2>&1; then
      node -e '
        const fs = require("fs");
        const [basePath, overPath, outPath] = process.argv.slice(1);
        const base = basePath && fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : {};
        const over = JSON.parse(fs.readFileSync(overPath, "utf8"));
        for (const [k, v] of Object.entries(over)) {
          if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
            base[k] = { ...base[k], ...v };
          } else {
            base[k] = v;
          }
        }
        fs.writeFileSync(outPath, JSON.stringify(base, null, 2) + "\n", "utf8");
      ' "${PRISM_BASE}" "${CFG_OVERRIDES}" "${PRISM_CFG}"
      echo "      已合并 Obsidian Prism 视觉配置（palette=host / themeOverride=dark / mascot=off） -> ${PRISM_CFG}"
    fi
  else
    echo "      提示：当前尚未安装 Obsidian Prism 插件。请先通过 AGY Market 或 https://github.com/RMvdesi/obsidian-prism 安装它，再重新运行本脚本即可自动同步其视觉选项。"
  fi
else
  echo "[3/3] 已跳过 Obsidian Prism 预设（--skip-prism）"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "警告：未检测到 Node.js，黑猫桌宠守护进程依赖 Node.js 运行，请先安装 Node.js (https://nodejs.org/)。" >&2
fi

cat <<EOF

安装完成！接下来请按以下步骤启用：
  1. 完全重启 Antigravity 客户端
  2. 打开 Customizations / Plugins 页面，启用 station-cafe、station-cafe-cat 与 obsidian-prism
  3. 在主题设置中切换为「深夜车站咖啡馆」
EOF
if [[ "${SKIP_PRISM}" -eq 0 && "${PRISM_INSTALLED}" -eq 0 ]]; then
  echo "  4. 安装 Obsidian Prism 后，再运行一次本脚本，自动应用 palette=host / 深色锁定 / 关闭自带螃蟹桌宠"
fi
