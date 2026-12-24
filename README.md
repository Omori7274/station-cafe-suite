# 深夜车站咖啡馆 · 主题 + 黑猫站长桌宠 + Obsidian Prism 视觉套装（Station Cafe Suite）

为 Antigravity 打造的「深夜车站咖啡馆」完整视觉与桌面陪伴套装，包含**双插件 + Obsidian Prism 便携视觉预设**，一键安装即可在新设备 1:1 复原全套配色、背景壁纸（含曝光/遮罩参数）、Obsidian Prism 联动选项与活猫站长桌宠。

## 包含内容

1. **`plugins/station-cafe`**（约 `545 KB`）
   - 深夜暖灯咖啡馆深色主题（藏青背景、微暖深木灰面板、奶油白正文、琥珀暖黄强调色与低饱和复古语法高亮）。
   - 内置高清氛围壁纸原图（`assets/station-cafe.jpg`）。
2. **`plugins/station-cafe-cat`**（运行版约 `305 KB`，本仓库同时归档完整前端源码、回归测试与 11 张原画精灵表）
   - 精细半像素（Hi-Bit）黑猫站长桌宠，全原生多帧躯干锁定局部动画，无悬停文字弹窗干扰。
   - **上下文监控（v12.3.2）**：优先读取 **Obsidian Prism** 的脉冲栏上下文百分比与 `tok/s` 速率（已在 **Obsidian Prism `1.1.1`** 实测适配，若后续版本接口变化会自动回退到 `agy-beautify` 或静默显示「未检测到」）。首次加载及切换对话时静默对齐，短暂出现 `—` 占位符时保持原灯色，同一对话中新阈值连续稳定 `1.5s` 后猫猫才去拍灯。
   - **新建对话智能避让**：检测到输入框顶边左侧存在「这台电脑 / 项目目录」胶囊条时，自动将小鱼干罐与铁路信号灯右移到胶囊右侧（空间极窄放不下时自动暂隐避让），离开新建对话后自动回退到最左侧。
   - **左侧道具**：小鱼干零食罐（按住拖拽投喂）+ 日式三色铁路信号灯（上下文达 `70% / 90%` 时猫猫弹出 `!` 警觉并跑去亲手拍灯变黄/红；左键试灯，右键打开设置面板）。
   - **右侧道具**：复古煤油提灯（实时轮廓受光与反向投影，点击灭灯后猫猫跑来拍亮）+ 热咖啡杯（点击续杯冒热气，触发闻咖啡嫌弃飞机耳 / 拍散热气）。
   - **沉浸与低耗优化**：`19:00` 自动入夜光影切换、可选 Web Audio 站台小铜铃提示音（默认静音）、多窗口设置与假睡同步、离屏缓存与自适应降频、`12s` 稳态心跳 + `fs.watch` 热重载守护进程。
3. **`presets/obsidian-prism`**（便携脱敏预设，不含第三方源码）
   - `wallpaper.template.json`：完整保存你的 Obsidian Prism 壁纸光学参数（`stage: island`、`exposure: 0.36`、`dimOverlay: 0.5`、`zonalReadingMask: 0.94`、`zonalSidebarTrans: 0.72`、`surfaceCohesion: 0.75` 等）。由于 Obsidian Prism 的安全机制会拦截 `.gemini` 目录下的本地媒体，安装脚本会自动把 `station-cafe.jpg` 复制到系统图片目录 `Pictures/StationCafe/station-cafe.jpg` 并自动绑定路径（也可通过 `-WallpaperDir` / `WALLPAPER_DIR` 自定义目录）。
   - `config.overrides.json`：自动为 Obsidian Prism 同步关键联动开关——`palette: "host"`（沿用深夜车站咖啡馆配色）、`themeOverride: "dark"`（锁定深色氛围）、`mascot: "off"`（关闭自带螃蟹避免和黑猫重叠）、`features.wallpaper: true`。

---

## 换新设备 1:1 复原步骤

### 前提条件
- 已安装 Antigravity 客户端（**运行安装脚本前请先完全退出 Antigravity 客户端**，避免 Obsidian Prism 守护进程从内存回写覆盖刚合并的 `config.json`）
- 已安装 **Node.js**（黑猫桌宠守护进程依赖 `node` 运行；日常使用不需要 Python）
- 推荐先通过 **AGY Market** 或官方仓库（https://github.com/RMvdesi/obsidian-prism）安装 **Obsidian Prism**（已在 `1.1.1` 版本实测适配，用于渲染背景壁纸光学效果及提供上下文监控源）

### Windows（PowerShell）

下载并解压本仓库（或 `git clone`）后，在目录中打开 PowerShell 运行：

```powershell
# 默认安装精简运行版 + 自动还原 Obsidian Prism 壁纸与视觉预设
powershell -ExecutionPolicy Bypass -File .\install.ps1

# 如需在新设备二次开发/改代码，追加 -Full 参数连同源码与原画一起安装
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Full

# 如不想修改 Obsidian Prism 配置，可追加 -SkipPrism
powershell -ExecutionPolicy Bypass -File .\install.ps1 -SkipPrism
```

### macOS / Linux

```bash
chmod +x ./install.sh
./install.sh          # 默认精简运行版 + 自动还原 Obsidian Prism 预设
# ./install.sh --full # 完整开发版
```

### 启用步骤
1. **完全重启** Antigravity 客户端。
2. 进入 **Customizations / Plugins** 页面，确认开启 `station-cafe`、`station-cafe-cat` 与 `obsidian-prism`（带 Sidecar 的插件首次装入默认可能关闭，需手动开启一次）。
3. 在主题设置中选择 **「深夜车站咖啡馆」**。
4. 如果你是先装本套装、**后来**才装 `obsidian-prism`，装完后再重新运行一次 `install.ps1` / `install.sh` 即可自动合并 `palette: host` 等选项（原有配置会自动备份为 `.bak`）。

---

## 黑猫桌宠交互速查

- **猫咪**：鼠标来回滑动抚摸蹭手｜左键单击萤火虫逗猫扑击｜左键双击召回右侧工位｜右键去提灯旁假睡/唤醒
- **小鱼干罐**：按住拖出喂猫（拖到猫身上直接吃 / 放地上走或跑过来吃）
- **煤油提灯**：点击熄灭，猫猫会好奇跑过去拍亮
- **咖啡杯**：点击续杯冒热气，触发闻咖啡/拍热气互动
- **铁路信号灯**：左键单击试灯预览（绿/黄/红）｜**右键单击打开桌宠设置浮层**（内含「交互速查」、免打扰、铜铃音效、阈值微调、19:00 昼夜光影与临时隐藏，左下角显示 `上下文监控：XX% (Prism)`）

---

## 日常二开与同步回仓库

```bash
# 修改桌宠源码后打包与测试（纯 Node.js）
node plugins/station-cafe-cat/scripts/build_widget.mjs
node plugins/station-cafe-cat/scripts/test_all.cjs

# 如果改了本机 ~/.gemini/config/ 下的插件或调整了 Obsidian Prism 壁纸参数，可一键同步脱敏回本仓库
node sync_from_local.mjs
```

> 长期同步到 GitHub 建议使用 **GitHub Desktop** 或 `git` 命令行（网页拖拽上传只能新增/覆盖，无法自动删除已移除的旧文件）。

---

## 素材与许可说明

- 本仓库代码采用 [MIT License](./LICENSE) 开源。
- `plugins/station-cafe/assets/station-cafe.jpg` 及 `plugins/station-cafe-cat/assets/` 中的黑猫与道具半像素精灵素材为 AI 生成并经手工量化裁剪制作。
- `presets/obsidian-prism/` 仅包含用户个人壁纸与视觉参数模板，不包含第三方插件代码。
