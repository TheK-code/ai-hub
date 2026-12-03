# AI Hub · 多 AI 服务聚合浏览器

一个基于 Electron 的 Windows 桌面应用：把 ChatGPT、Claude、Gemini、豆包、Kimi、Copilot 等 13 个 AI 服务收进同一个窗口，**一次输入同时发给多个 AI，并同屏对比回答**。

每个服务使用独立的会话分区，登录一次长期有效；侧边栏一键切换，像浏览器标签一样管理。

## 功能

- **13 个内置服务**：ChatGPT、Claude、Gemini、豆包、Kimi、通义千问、文心一言、智谱清言、DeepSeek、Poe、Grok、Copilot、WorkBuddy
- **自定义服务**：侧边栏底部「+」添加任意网页版 AI（填名称和网址即可），独立登录空间，右键可禁用/删除，重启后保留
- **登录态隔离与持久化**：每个服务独立 `session partition`，互相不干扰，重启后无需重新登录
- **广播 Prompt**：底部面板输入一次，勾选多个服务后同时发送（Ctrl+Enter）
- **同屏对比**：把各服务回答抽成卡片平铺对比，支持一键汇总分析；对比视图里可直接改 Prompt 重跑
- **会话恢复**：记住窗口位置/尺寸和上次打开的页面，下次启动原样恢复
- **无边框暗色界面**：自定义标题栏、缩放滑块（悬停浮出 −/+ 和百分比，双击重置 100%）
- **可拖动 Prompt 面板**：面板高度随意拖，自动记忆
- **右键菜单**：后退/前进/刷新/复制/粘贴/全选/新窗口打开
- **全局热键（可选）**：`tools/AIHubHotkey.exe` 提供一个 Alt+Win+U 的全局唤起助手

## 截图

> 欢迎 PR 补充截图到 `docs/` 目录。

## 快速开始

### 环境要求

- Windows 10 / 11
- Node.js >= 18（含 npm）

### 方式一：一键脚本

双击 `一键启动.bat`：自动检查 Node.js、安装依赖（走 npmmirror 镜像加速）、后台启动程序，不留黑窗口。

### 方式二：命令行

```bash
npm install
npm start
```

首次安装会下载 Electron 运行时（约 100MB+）。网络不佳时可先设置镜像：

```bash
npm config set electron_mirror https://npmmirror.com/mirrors/electron/
```

## 添加自定义服务

内置列表之外的网页版 AI，可以自己加进来：

1. 点侧边栏最底部的「+」，填写显示名称和网址（`https://` 可省略，自动补齐）后点「添加」
2. 新服务出现在侧边栏末尾，点击即打开；使用独立的登录空间，首次在页面内登录一次即可长期记住
3. 右键自定义服务可「禁用」或「删除」；添加/删除会写入 `%APPDATA%/ai-hub/services-config.json`，重启后保留

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 下一个 / 上一个标签 |
| `Ctrl+1~9` | 跳到第 N 个标签 |
| `Ctrl+W` | 关闭当前标签 |
| `Ctrl+T` | 展开 / 收起 Prompt 面板 |
| `Ctrl+Enter` | 发送广播 |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 放大 / 缩小 / 重置缩放 |

## 项目结构

```
ai-hub/
├── main.js           # 主进程：窗口、BrowserView、分区、IPC、右键菜单、快捷键
├── preload.js        # contextBridge 安全桥接
├── renderer.js       # 渲染进程：侧边栏、标签、缩放、广播、对比视图
├── index.html        # 界面与样式
├── favicons/         # 各服务图标
├── app.ico           # 应用图标
├── tools/
│   └── AIHubHotkey.cs/.exe   # 可选：Alt+Win+U 全局唤起助手（C# 源码可自行编译）
├── 一键启动.bat      # Windows 一键安装 + 启动
└── CHANGELOG.md      # 更新日志
```

## 实现要点

- 每个服务一个 `BrowserView`，`partition: persist:<serviceId>` 实现 Cookie/存储隔离与持久化
- 广播通过 `executeJavaScript` 向目标页面注入文本，兼容 `textarea` / `contenteditable` / `role=textbox`，按站点差异处理发送方式（如豆包需要模拟键盘、通义需要 CDP `insertText`）
- 对比视图用「DOM → Markdown」序列化抽取回答，隐藏的 view 关闭后台节流，避免生成被挂起
- `BrowserView` 始终盖在主窗口 DOM 之上，因此弹窗/toast 会先隐藏 view

## 说明与免责

- 本项目是个人效率工具，**与上述任何 AI 服务官方无关**，未获得其授权或背书
- 各服务的网页结构随时可能变化，导致注入/提取失效，属正常现象，欢迎提 issue
- 使用本工具访问第三方服务时，请遵守对应服务的使用条款；登录态仅保存在你本机的独立分区中，本程序不上传任何数据

## License

[MIT](LICENSE)
