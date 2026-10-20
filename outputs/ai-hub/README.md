# AI Hub - 多服务 AI 聊天调度台

一款基于 Electron 的桌面应用，帮助你同时管理多个 AI 聊天服务，支持一键广播 Prompt 到多个平台并同屏对比结果。

## 功能特性

### 1. 多服务快速切换
内置 12 个主流 AI 聊天服务的快捷入口：ChatGPT、Claude、Gemini、豆包、Kimi、通义千问、文心一言、智谱清言、DeepSeek、Poe、Grok、Copilot。点击侧边栏图标即可打开，每个服务使用独立的会话分区，**登录状态自动持久化**，关闭后再打开无需重新登录。

### 2. 缩放与右键控制
- 标签栏右侧提供缩放按钮（+/−/1:1），支持对当前页面进行 30%~300% 的缩放
- 右键菜单支持：后退、前进、重新加载、复制、粘贴、剪切、全选、在新窗口打开

### 3. 广播 Prompt
底部广播面板可以将同一段 Prompt 同时注入到多个已打开的 AI 服务中，实现一次输入、多平台对比。支持全选/单选目标，Ctrl+Enter 快速发送。

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+Tab` | 切换到下一个标签 |
| `Ctrl+Shift+Tab` | 切换到上一个标签 |
| `Ctrl+1~9` | 切换到第 N 个标签 |
| `Ctrl+W` | 关闭当前标签 |
| `Ctrl+T` | 打开/聚焦广播面板 |
| `Ctrl+Enter` | 发送广播 |
| `Ctrl++/−/0` | 放大/缩小/重置缩放 |

## 安装与运行

### 环境要求
- Node.js >= 18
- npm >= 9

### 安装步骤

```bash
# 1. 进入项目目录
cd ai-hub

# 2. 安装依赖
npm install

# 3. 启动应用
npm start
```

### 常见问题

**Q: 首次启动较慢？**
A: Electron 首次启动需要下载 Chromium 内核，请耐心等待。如果网络不畅，可以设置淘宝镜像：
```bash
npm config set electron_mirror https://npmmirror.com/mirrors/electron/
```

**Q: 某些 AI 服务无法登录？**
A: 部分服务可能对内嵌浏览器有限制。尝试右键菜单 → 重新加载，或检查网络连接。

**Q: 广播注入不生效？**
A: 广播通过向页面输入框注入文本实现。如果目标页面尚未加载完成或 DOM 结构特殊，可能注入失败。请等页面完全加载后再试。

## 项目结构

```
ai-hub/
├── main.js         # Electron 主进程（窗口管理、BrowserView、右键菜单、IPC）
├── preload.js      # 安全桥接 API（contextBridge）
├── index.html      # UI 界面（侧边栏、标签栏、广播面板）
├── renderer.js     # 渲染进程逻辑（标签管理、缩放、广播）
├── package.json    # 项目配置
└── README.md       # 说明文档
```

## 技术架构

- **Electron** 提供桌面运行环境
- 每个 AI 服务使用独立的 `BrowserView` + `session partition`，实现登录状态隔离与持久化
- 广播功能通过 `executeJavaScript` 向目标页面注入文本，兼容 textarea / contenteditable / role=textbox 三种输入模式
- 无边框窗口 + 自定义标题栏，暗色主题

## License

MIT
