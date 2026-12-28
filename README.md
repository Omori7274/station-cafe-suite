# 深夜车站咖啡馆 · 主题 + 双端黑猫站长桌宠套装（Station Cafe Suite）

为 Antigravity 打造的「深夜车站咖啡馆」完整视觉与双端桌宠陪伴套装，包含：
- **Antigravity 深夜咖啡馆深色主题插件**（`plugins/station-cafe`）
- **Antigravity 对话框内嵌黑猫站长插件**（`plugins/station-cafe-cat` · 纯原生遥测，零外部插件依赖）
- **独立 Windows 桌面黑猫伴侣**（`desktop/` · `v3.3.9` · 双猫零重影接力 + 随 Antigravity 自启 + 12 类原生叼物 + 空中暗木踏板）
- **可选 Obsidian Prism 便携视觉预设**（`presets/obsidian-prism` · 不装也可完全独立运行）

---

## 包含内容

1. **`plugins/station-cafe`**（约 `545 KB`）
   - 深夜暖灯咖啡馆深色主题（藏青背景、微暖深木灰面板、奶油白正文、琥珀暖黄强调色与低饱和复古语法高亮）。
   - 内置高清氛围壁纸原图（`assets/station-cafe.jpg`）。

2. **`plugins/station-cafe-cat`**（v12.5.0，运行版约 `375 KB`，与桌面端共享 `antigravity_step_parser.cjs` 单一事实来源解析器）
   - **纯 Antigravity 原生遥测（零外部插件依赖）**：内置 Sidecar 直接通过 `node:sqlite` 只读解析会话库（上下文占比、流式 `tok/s`，精确追踪后台任务 `task-*` 与子代理避免中途误摇铃；同时监测 `ask_question` 选项卡片、`status=4` 权限审批与 `RequestFeedback` 方案确认，触发专属等待摇铃与橙色 `?` / 绯红 `!` 徽标）、直连本地 LanguageServer 获取 5h / 周额度与倒计时、直读原生模型选择器。
   - **左侧道具**：小鱼干零食罐（联动周额度 5 档余量；拖出喂猫；`<5%` 断粮扒罐委屈彩蛋 + 右键晃罐强掉一条；周额度刷新满额庆祝）+ 日式三色铁路信号灯（上下文 `70% / 90%` 自动跑去拍灯变黄/红，右键打开设置浮层，自动避让新建对话顶部胶囊条）。
   - **右侧道具**：复古煤油提灯（联动 5h 额度 4 档暖光，`<10%` 转为微弱余烬与细灰烟，刷新满额复亮庆祝）+ 热咖啡杯（模型色签与思考档位奶泡/小勺外饰，点击续杯开启 45 分钟专注计时，变凉触发伸懒腰休息提醒）。
   - **稳定与低耗**：`19:00` 自动入夜光影、页面后台彻底暂停动画与轮询、SHA-256 哈希校验 `fs.watch` 热重载（无误报闪隐）。

3. **`desktop/`（独立 Windows 桌面黑猫伴侣 `v3.3.9`）**
   - **双猫无缝接力 + 随 Antigravity 自动启动**：原生 Win32 Z-order 遮挡检测——Antigravity 对话框露在屏幕上时桌面猫自动隐身交班；最小化、被遮挡或彻底关闭 Antigravity 后，桌面黑猫跳出常驻桌面；运行过一次 `.exe` 后即自动记录路径，后续每次打开 Antigravity 时自动以独立进程拉起桌面猫（托盘可随时开关「随 Antigravity 启动自动打开」，关掉 Antigravity 后桌面猫不受影响继续留守）。
   - **12 类全手绘原生叼物 + 剪贴板文本/截图暂存**：Win32 `IOleDropTarget` 彻底隐藏资源管理器白色预览框，改为像素道具角标；拖文件到猫身中心松手默认叼住，上下左右划出十字 4 钮轮盘（动态槽：图片压缩 / 纯文本抄录 / 打包 `.zip`；左复制 / 右剪切 / 下安静复制路径）；同时支持一键把当前剪贴板文本或截图叼进嘴里，单击写回剪贴板、按住可直接拖出到任意文件夹。
   - **任意高度隐形木板层 & 齐平暗木踏板**：拎猫放到屏幕任意高度松手即可定住高度平面，拥有与任务栏完全一致的全部玩法；走/跑时脚下实时升起端对端齐平的暗木踏板，扑跃萤火虫时仅在落点提前升起单块承接板；切回 Antigravity 再切出时准确恢复原平台坐标。
   - **高效顺手的日常控制**：
     - 右键猫身 6 槽轮盘：**小鱼干（随鼠标左键投喂）** / **萤火虫（真实抛物线扑捉 + 扑空像素 `?`）** / **叼剪贴板** / **原地待命（6 点正中，不散步不乱跑只做原地动作）** / **站长报时（快捷倒计时，可选常驻猫身旁或仅悬停显示）** / **小夜灯打盹**；
     - 轮盘下方紧凑三段条 `[ ◀ 朝左 | 自动 | 朝右 ▶ ]`（以及鼠标中键一键翻转）：固定静止朝向，跑动/扑捉等动作时自动转向、结束后回正；
     - **按住 `Alt` 键**：光标靠近猫身自动平滑淡化为 `24%` 半透明并全屏穿透，不挡底层按钮与文字；
     - **双端联动 & 稳定自愈**：同步 Antigravity 假睡、45 分钟咖啡专注计时（托盘可反向续杯）、按模型配额组严格隔离的 5h/周额度重置庆祝，以及任务完成（金信封）/ 等待选择（橙 `?` + 问题摘要）/ 等待确认（绯红 `!` + 操作提示，确认后自动消退）；支持临时隐身、全屏进出防失灵恢复、软件级免打扰黑名单、滚动运行日志（`desktop.log`）与渲染层崩溃自动重建。

4. **`presets/obsidian-prism`**（可选便携脱敏预设，不含第三方源码）
   - 保存壁纸曝光/遮罩光学参数与联动开关（安装时自动避开 `.gemini` 路径限制复制到 `Pictures/StationCafe/station-cafe.jpg`）。

---

## 快速安装与使用

### 一、安装 Antigravity 主题 + 对话框黑猫插件

**前提条件**：已安装 Antigravity 客户端（运行脚本前建议先退出客户端）及 **Node.js 22.5+**。

```powershell
# Windows (PowerShell)
# 默认安装主题 + 对话框黑猫 + 可选 Obsidian Prism 预设
powershell -ExecutionPolicy Bypass -File .\install.ps1

# 不使用 Obsidian Prism 时，追加 -SkipPrism 即可独立安装
powershell -ExecutionPolicy Bypass -File .\install.ps1 -SkipPrism

# 如需一条命令同时安装桌面端便携伴侣（本地 ZIP 或 GitHub Releases 自动拉取，自动写入随 Antigravity 自启）
powershell -ExecutionPolicy Bypass -File .\install.ps1 -WithDesktop -DesktopZipPath ".\StationCafeCat-Portable-v3.3.9-win64.zip"
# 或指定仓库名自动拉取最新 Release：
powershell -ExecutionPolicy Bypass -File .\install.ps1 -WithDesktop -Repo "你的用户名/station-cafe-suite"

# 如需在新设备二次开发，追加 -Full 一并安装源码脚本
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Full
```

```bash
# macOS / Linux
chmod +x ./install.sh
./install.sh            # 或 ./install.sh --skip-prism / --full
```

重启 Antigravity 后，在 **Customizations / Plugins** 确认开启 `station-cafe` 与 `station-cafe-cat`，并在主题设置中切换为 **「深夜车站咖啡馆」**。

---

### 二、安装独立 Windows 桌面黑猫伴侣（两种方式）

#### 方式 1：直接下载绿色便携版（推荐，无需 Node.js）
1. 在本仓库右侧 **Releases** 页面下载最新的 `StationCafeCat-Portable-v3.3.9-win64.zip`（约 106 MB，内置完整运行时）。
2. 解压后直接双击 `StationCafeCat\StationCafeCat.exe` 即可运行。
3. 如需创建桌面快捷方式并开机自启，双击解压目录里的 **`安装快捷方式并开启开机自启.bat`**（卸载双击 **`卸载快捷方式与开机自启.bat`**）。

#### 方式 2：从本仓库 `desktop/` 源码本地运行或打包
> 源码仓库刻意不提交未签名的预编译 `win_bridge.exe` 与 42 MB 原始图集 `source_sheets/`；首次 `npm start` / `npm test` 会自动调用 Windows 内置 `.NET Framework csc.exe` 在 1 秒内编译出 `win_bridge.exe`。

```powershell
cd desktop
npm install

# 直接开发启动（首次自动编译 win_bridge.exe）
npm start

# 运行全链路自动化与渲染器帧级单测
npm test

# 重新编译 Win32 原生桥接 + 打包绿色 EXE + 导出便携 .zip 与 .sha256（自动保留最近 2 版）
npm run pack:portable
```

#### 方式 3：GitHub Actions 自动发版（推荐）
本仓库已内置双系统 CI（`.github/workflows/test.yml`：Linux 插件单测 + Windows 桌面端单测与安装脚本冒烟）与自动发版流（`.github/workflows/release.yml`）：推送 `v*` 标签（如 `v3.3.9`）或在 GitHub Actions 手动触发后，云端 Windows Runner 会自动跑完全部测试、打包 `StationCafeCat-Portable-v*.zip` 与 `SHA256SUMS.txt` 并发布到 GitHub Releases。

---

## 交互速查

### 对话框黑猫（Antigravity 内）
- **猫咪**：悬停滑动抚摸蹭手｜左键单击放萤火虫｜左键双击回工位｜右键去提灯旁假睡/唤醒
- **小鱼干罐**：按住拖出喂猫（拖到猫身直接吃 / 放地上跑去吃）｜断粮 `<5%` 点击触发扒罐委屈，右键晃罐强掉一条
- **煤油提灯 / 咖啡杯 / 信号灯**：点提灯灭灯由猫拍亮｜点咖啡杯续杯开 45 分钟专注｜左键试信号灯、**右键信号灯打开设置浮层**

### 桌面黑猫（Windows 独立伴侣）
- **左键拎后颈拖动**：放到屏幕任意高度固定隐形木板层｜拖到屏幕最左/最右边缘贴边探头｜拖回底部回任务栏
- **右键猫身**：6 槽微轮盘（鱼干 / 萤火虫 / 叼剪贴板 / 原地待命 / 站长报时 / 打盹）+ 底部朝向条 `[ ◀ 朝左 | 自动 | 朝右 ▶ ]`
- **鼠标中键点猫身**：一键左右翻转并固定静止朝向
- **按住 `Alt` 键**：猫身半透明并穿透鼠标，直接点击底层窗口内容
- **拖入文件/文件夹到猫身**：中心松手叼住｜上/右/下/左划出展开十字快捷动作｜按住嘴边包裹可拖出到任意文件夹或软件
- **托盘右键**：临时隐身、叼剪贴板、站长报时、续杯咖啡（双端同步）、原地待命、身体朝向、音量与软件免打扰黑名单、诊断与日志

---

## 日常二开与同步回仓库

```bash
# 对话框桌宠改完后打包与测试
node plugins/station-cafe-cat/scripts/build_widget.mjs
node plugins/station-cafe-cat/scripts/test_all.cjs

# 一键将本机最新的主题、对话框猫、桌面端源码及脱敏预设同步回本仓库（自动剔除 node_modules / dist / release / 日志）
node sync_from_local.mjs
```

---

## 素材与许可说明

- 本仓库代码采用 [MIT License](./LICENSE) 开源。
- `plugins/station-cafe/assets/station-cafe.jpg`、`plugins/station-cafe-cat/assets/` 与 `desktop/assets/` 中的半像素精灵素材为 AI 生成并经手工量化裁剪制作。
- `presets/obsidian-prism/` 仅包含个人脱敏壁纸与视觉参数模板，不包含第三方插件代码。
