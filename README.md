# 深夜车站咖啡馆 · 主题 + 黑猫站长桌宠套装（Station Cafe Suite）

为 Antigravity 打造的「深夜车站咖啡馆」完整视觉与桌面陪伴套装，采用**双插件解耦结构**（主题与桌宠可独立开关），一键安装即可在新设备复原全套配色、壁纸与活猫站长桌宠。

## 包含内容

1. **`plugins/station-cafe`**（约 `545 KB`）
   - 深夜暖灯咖啡馆深色主题（藏青背景、微暖深木灰面板、奶油白正文、琥珀暖黄强调色与低饱和复古语法高亮）。
   - 自带 Home 首页与低透明度 Chat 对话氛围壁纸（`assets/station-cafe.jpg`）。
2. **`plugins/station-cafe-cat`**（运行版约 `301 KB`，本仓库同时归档完整前端源码、回归测试与 11 张原画精灵表）
   - 精细半像素（Hi-Bit）黑猫站长桌宠，全原生多帧躯干锁定局部动画，无悬停文字弹窗干扰。
   - **左侧道具**：小鱼干零食罐（按住拖拽投喂）+ 日式三色铁路信号灯（上下文达 `70% / 90%` 时猫猫弹出 `!` 警觉并跑去亲手拍灯变黄/红；左键试灯，右键打开设置面板）。
   - **右侧道具**：复古煤油提灯（实时轮廓受光与反向投影，点击灭灯后猫猫跑来拍亮）+ 热咖啡杯（点击续杯冒热气，触发闻咖啡嫌弃飞机耳 / 拍散热气）。
   - **沉浸与低耗优化**：`19:00` 自动入夜光影切换、可选 Web Audio 站台小铜铃提示音（默认静音）、多窗口设置与假睡同步、离屏缓存与自适应降频、`12s` 稳态心跳 + `fs.watch` 热重载守护进程。

---

## 换新设备一键安装

### 前提条件
- 已安装 Antigravity 客户端
- 已安装 **Node.js**（黑猫桌宠守护进程依赖 `node` 运行；日常使用不需要 Python）

### Windows（PowerShell）

下载并解压本仓库（或 `git clone`）后，在目录中打开 PowerShell 运行：

```powershell
# 默认安装精简运行版（仅约 850 KB，干净无冗余）
powershell -ExecutionPolicy Bypass -File .\install.ps1

# 如需在新设备二次开发/改代码，追加 -Full 参数连同源码与原画一起安装
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Full
```

### macOS / Linux

```bash
chmod +x ./install.sh
./install.sh          # 默认精简运行版
# ./install.sh --full # 完整开发版
```

### 手动安装（不用脚本）
直接把 `plugins/station-cafe` 和 `plugins/station-cafe-cat` 两个文件夹复制到全局插件目录即可：
- Windows：`%USERPROFILE%\.gemini\config\plugins\`
- macOS / Linux：`~/.gemini/config/plugins/`

### 启用步骤
1. **完全重启** Antigravity 客户端。
2. 进入 **Customizations / Plugins** 页面，确认开启 `station-cafe` 与 `station-cafe-cat`（带 Sidecar 的插件首次装入默认可能关闭，需手动开启一次）。
3. 在主题设置中选择 **「深夜车站咖啡馆」**。
4. *可选*：如需铁路信号灯自动监控上下文百分比及敲键盘速度联动 `tok/s`，一并安装 `agy-beautify` 插件即可（未安装也不报错，右键信号灯设置面板会显示监控状态）。

---

## 黑猫桌宠交互速查

- **猫咪**：鼠标来回滑动抚摸蹭手｜左键单击萤火虫逗猫扑击｜左键双击召回右侧工位｜右键去提灯旁假睡/唤醒
- **小鱼干罐**：按住拖出喂猫（拖到猫身上直接吃 / 放地上走或跑过来吃）
- **煤油提灯**：点击熄灭，猫猫会好奇跑过去拍亮
- **咖啡杯**：点击续杯冒热气，触发闻咖啡/拍热气互动
- **铁路信号灯**：左键单击试灯预览（绿/黄/红）｜**右键单击打开桌宠设置浮层**（内含「交互速查」、免打扰、铜铃音效、阈值微调、19:00 昼夜光影与临时隐藏）

---

## 日常二开与同步回仓库

```bash
# 修改桌宠源码后打包与测试（纯 Node.js）
node plugins/station-cafe-cat/scripts/build_widget.mjs
node plugins/station-cafe-cat/scripts/test_all.cjs

# 如果直接改了本机 ~/.gemini/config/plugins/ 下的插件，可一键同步回本仓库提交
node sync_from_local.mjs
```
