# 深夜车站黑猫站长 · 独立高扩展 Windows 桌面伴侣（station-cafe-desktop v3.2）

基于 **Electron + 原生 Win32 COM/JSON-RPC 桥接 + 领域事件总线 + 插拔式 Providers + 开放本地 Event API** 打造的独立 Windows 桌面黑猫伴侣：

- **双猫无缝接力（零重影）**：通过 Win32 Z-order 遮挡检测判断 Antigravity 输入框是否真实可见——只要对话框露在屏幕上，桌面猫自动隐身交由窗口猫执勤；当你最小化、切屏遮挡或关闭 Antigravity 时，桌面黑猫从窗口边缘纵身跳出接班陪伴；切回时自动钻回。
- **独立常驻桌面 & 记忆停靠位**：彻底关闭 Antigravity 后黑猫仍常驻桌面，并自动记住你上次摆放的任务栏位置或左/右侧贴边探头高度；系统休眠唤醒/锁屏解锁后自动自愈工作区与桥接。
- **防误报后台站台信使 + 任务摘要**：只读解析 Antigravity 原生 SQLite 与 `LanguageServer` 状态，**精确追踪进行中的后台命令（`task-*`）与子代理（`invoke_subagent`）**，杜绝任务做到一半误摇铃铛；真正完成时举提灯摇铜铃，鼠标悬停气泡即可展开该次回复的前 22 字摘要，单击直接拉回 Antigravity。

---

## 桌面专属玩法

| 玩法 | 操作 / 触发方式 | 效果 |
| --- | --- | --- |
| **12 类全手绘原生叼物 + 隐身白框拖放** | 拖入任意文件/文件夹到猫身（中心松手默认叼住，上下左右划出展开十字 4 钮微轮盘） | 原生 Win32 `IOleDropTarget` 彻底隐藏资源管理器白色预览框，改为跟随鼠标的像素小道具角标；支持 12 类 2× 无滤镜高清手绘坐/递/走/探头叼物动画（信封/文件夹/图片/压缩包/PDF/文档/表格/PPT/代码/音频/视频/程序卡带） |
| **十字 4 钮高频快捷动作** | 上下左右划向对应方向松手（`90°` 大扇区防误触） | **中心**：叼在嘴里；**上（动态槽）**：图片→压缩、代码/文档→抄录纯文本、文件夹/多文件→打包 `.zip` 并叼住；**左**：复制文件本身；**右**：剪切文件本身；**下**：安静复制路径（不抢焦点切窗） |
| **叼物悬停预览 & 多文件口袋管理** | 悬停嘴边包裹 `0.4s` / 单击嘴边包裹 / 按住向外拖出 | 悬停 400ms 在猫头上方弹出暗金小胶囊显示 `文件名 · 大小/项数`；按住包裹可原生拖出到任意文件夹或软件；单击展开口袋轮盘（支持复制、剪切、一键打 `.zip`、吐出，多文件时可逐项单独复制或移除） |
| **任意高度自由层 · 动态随行暗木踏板** | 拎猫拖到屏幕任意高度松手（定住的是高度平面而非单点） | 不再自动乱爬其他窗口顶边；猫在该高度拥有与任务栏完全一致的全部功能（散步、奔跑、衔文件巡逻、追弹跳鱼干、扑萤火虫、亮夜灯打盹、听歌踩节拍、摇铃铛）；移动时脚前实时浮现复古暗木踏板承接落脚，身后踏板短暂停留后平滑下沉淡出并飘散星尘，拖回任务栏即自然收起 |
| **拖文件靠近自动定身防乱跑** | 拖着文件进入猫身 `240px` 范围时自动触发 | 立刻冻结随机散步与待机动作，黑猫原地坐稳抬头看你，绝不临门一脚突然跑掉 |
| **手拿小鱼干随鼠标投喂** | 右键猫咪微轮盘 / 托盘「拿一条小鱼干（随鼠标左键投喂）」 | 像素小鱼干吸附跟随鼠标并带暖金光晕，黑猫原地坐稳抬头紧盯鼠标；左键点击任意空处抛投落到当前平面由猫奔跑追吃，左键直接点在猫身则直接开吃；右键或 `Esc` 收回 |
| **屏幕侧边探头 & 探身摇铃** | 拎猫拖到屏幕最左/最右边缘松手，或微轮盘「贴边探头」 | 贴附在屏幕边缘微占屏探头；有任务完成通知时原地探出半身摇铃，不闪现回任务栏 |
| **听歌踩节拍（最低优先级让位）** | 系统播放音乐 ≥ 1.5 秒自动触发（托盘可开关） | 原生 WASAPI 电平检测，过滤短提示音；仅在安静空闲时戴复古铜边耳机轻点头，任意交互或叼物零延迟让位 |
| **全屏躲藏 & 软件级免打扰黑名单** | 托盘「铜铃音量与免打扰」菜单 | 支持全屏自动隐藏、开会静音 1 小时、**一键将当前前台软件加入免打扰黑名单**（切到 PPT/录屏/剪辑等指定软件时自动静默隐身，离开即恢复） |

---

## 快速启动与便携分发

本项目支持打包为**带黑猫站长图标的独立绿色 `.exe`** 及**跨电脑一键便携 `.zip`**：

- **直接运行**：`dist\StationCafeCat\StationCafeCat.exe`
- **系统托盘**：常驻右下角托盘，右键可调节音量/免打扰黑名单、开关开机自启、查看「运行状态与诊断」及一键重连。

```powershell
# 1. 重建 259 帧全套无损 WebP 精灵包（约 327 KB）与 12 枚 44×44 拖拽图标
npm run build:sprites

# 2. 重新编译原生 Win32 桥接助手（仅依赖系统自带 .NET Framework csc.exe）
npm run build:bridge

# 3. 打包独立绿色 EXE 程序（dist\StationCafeCat\StationCafeCat.exe）
npm run build:exe

# 4. 导出跨电脑便携压缩包（自动清理临时目录并仅保留最近 2 版 .zip，内置一键创建/卸载桌面快捷方式与开机自启脚本）
npm run pack:portable

# 5. 运行全链路自动化平台测试
npm test
```

---

## 模块化架构

```text
station-cafe-desktop/
├── native/
│   ├── win_bridge.cs              # 独立进程 Win32 COM/JSON-RPC 桥接（60Hz 追踪 + Z序遮挡 + WASAPI + CF_HDROP + IOleDropTarget）
│   └── bin/win_bridge.exe         # csc.exe 编译的 ~30.5 KB 零警告原生助手
├── assets/
│   ├── desktop_sprites_bundle.json# 259 帧无损 WebP 内联精灵包（~327 KB，全 12 类原生叼物）
│   ├── drag_icons/*.png           # 12 枚 44×44 原生 OLE 拖出图标
│   └── source_sheets/             # 完整归档的原画素材与 carry_variants/11 类原画
├── scripts/
│   ├── build_all_sprites.py       # 单一幂等 259 帧无损 WebP 切图与打包管线
│   ├── build_bridge.ps1           # 原生 Win32 桥接编译脚本
│   ├── build_exe.ps1              # 独立 EXE 打包与图标注入脚本
│   ├── pack_portable.ps1          # 便携版 .zip + 一键安装/卸载脚本导出器
│   └── cat-notify.ps1             # 任意命令行长任务摇铃通知包装器
├── src/
│   ├── core/                      # event_bus.js + handoff_coordinator.js（零重影交接 & 黑名单免打扰）
│   ├── bridge/                    # win_bridge_client.js（NDJSON JSON-RPC）
│   ├── api/                       # event_server.js（127.0.0.1 Bearer Token 开放事件 API）
│   ├── providers/                 # antigravity_provider.js / file_drop_provider.js / media_audio_provider.js / system_idle_provider.js
│   ├── main/                      # index.js / preload.js / settings_store.js
│   └── renderer/                  # audio.js / action_matrix.js / shelf_planks.js / firefly_hunt.js / handoff_stage.js / wheel_ui.js / renderer.js / stage.js
└── test/run_all.mjs               # 全链路自动化回归测试
```

### 外部命令行任务通知（Open Event API）

```powershell
# 包裹任意长耗时命令，结束后自动摇铃（失败自动切换红色感叹号警报）
.\scripts\cat-notify.ps1 -Title "构建完成" -Wrap { npm run build }
```
