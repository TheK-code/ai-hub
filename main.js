const { app, BrowserWindow, BrowserView, Menu, clipboard, ipcMain, session, globalShortcut, screen, net, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// 安全日志：防止 stdout 关闭时 EPIPE 崩溃
const log = (...args) => { try { console.log(...args); } catch (e) { /* ignore EPIPE */ } };
const warn = (...args) => { try { console.warn(...args); } catch (e) { /* ignore EPIPE */ } };

// ── AI 服务定义 ──────────────────────────────────────────────────────────────
const AI_SERVICES = [
  { id: 'chatgpt',    name: 'ChatGPT',     url: 'https://chatgpt.com',    color: '#10a37f' },
  { id: 'claude',     name: 'Claude',      url: 'https://claude.ai',      color: '#cc785c' },
  { id: 'gemini',     name: 'Gemini',      url: 'https://gemini.google.com', color: '#4285f4' },
  { id: 'doubao',     name: '豆包',        url: 'https://www.doubao.com', color: '#00d4aa' },
  { id: 'kimi',       name: 'Kimi',        url: 'https://www.kimi.com',   color: '#2b2b2b' },
  { id: 'tongyi',     name: '通义千问',    url: 'https://www.qianwen.com', color: '#615ced' },
  { id: 'wenxin',     name: '文心一言',    url: 'https://yiyan.baidu.com', color: '#2932e1' },
  { id: 'zhipu',      name: '智谱清言',    url: 'https://chatglm.cn',     color: '#4338ca' },
  { id: 'deepseek',   name: 'DeepSeek',    url: 'https://chat.deepseek.com', color: '#1a56db' },
  { id: 'poe',        name: 'Poe',         url: 'https://poe.com',        color: '#5a47e0' },
  { id: 'grok',       name: 'Grok',        url: 'https://grok.com',       color: '#1d9bf0' },
  { id: 'copilot',    name: 'Copilot',     url: 'https://copilot.cloud.microsoft/chat', color: '#0078d4' },
  { id: 'workbuddy',  name: 'WorkBuddy',   url: 'https://www.workbuddy.cn/app', color: '#0EC8A9' },
];

// ── 服务配置持久化 ────────────────────────────────────────────────────────────
const CONFIG_PATH = path.join(app.getPath('userData'), 'services-config.json');

function loadServiceConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    }
  } catch (e) { /* ignore */ }
  return null;
}

function saveServiceConfig(config) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
  } catch (e) { warn('[Config] save failed:', e.message); }
}

// ── 自定义服务（用户自己添加的网页 AI）──────────────────────────────────────
const CUSTOM_ICON_DIR = path.join(app.getPath('userData'), 'custom-icons');
const CUSTOM_COLORS = ['#0ec8a9', '#615ced', '#1a56db', '#cc785c', '#10a37f', '#f59e0b', '#ec4899', '#64748b'];

function getCustomServices() {
  const config = loadServiceConfig();
  return (config && Array.isArray(config.custom)) ? config.custom : [];
}

function findServiceById(id) {
  return AI_SERVICES.find(s => s.id === id) || getCustomServices().find(s => s.id === id) || null;
}

function pickCustomColor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return CUSTOM_COLORS[h % CUSTOM_COLORS.length];
}

function getCustomIconPath(id) {
  for (const ext of ['png', 'ico', 'svg']) {
    const p = path.join(CUSTOM_ICON_DIR, `${id}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// 尝试抓取站点 favicon 作为图标（失败就用首字母占位）
async function fetchCustomIcon(id, pageUrl) {
  try {
    const host = new URL(pageUrl).host;
    fs.mkdirSync(CUSTOM_ICON_DIR, { recursive: true });
    for (const candidate of [`https://${host}/favicon.ico`, `https://${host}/favicon.png`]) {
      try {
        const res = await net.fetch(candidate, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const type = (res.headers.get('content-type') || '').toLowerCase();
        const ext = type.includes('png') ? 'png' : type.includes('svg') ? 'svg' : 'ico';
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 100 || buf.length > 512 * 1024) continue;
        fs.writeFileSync(path.join(CUSTOM_ICON_DIR, `${id}.${ext}`), buf);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('services-updated');
        return;
      } catch (e) { /* 尝试下一个候选 */ }
    }
  } catch (e) { /* 忽略 */ }
}

// 获取带配置的服务列表（enabled + order）
function getServicesWithConfig() {
  const config = loadServiceConfig();
  const customServices = (config && Array.isArray(config.custom)) ? config.custom : [];
  const allServices = [...AI_SERVICES, ...customServices];
  const defaultOrder = allServices.map(s => s.id);
  const enabledMap = {};
  let order = defaultOrder;

  if (config) {
    if (config.order && Array.isArray(config.order)) order = config.order;
    if (config.enabled) Object.assign(enabledMap, config.enabled);
  }

  // 确保所有 id 都在 order 中
  for (const s of allServices) {
    if (!order.includes(s.id)) order.push(s.id);
  }

  // 按 order 排序，附加 enabled 和 faviconPath
  const faviconDir = path.join(__dirname, 'favicons');
  const ordered = [];
  for (const id of order) {
    const svc = allServices.find(s => s.id === id);
    if (!svc) continue;
    let faviconPath = null;
    if (svc.custom) {
      faviconPath = getCustomIconPath(id);
    } else {
      const p = path.join(faviconDir, `${id}.png`);
      if (fs.existsSync(p)) faviconPath = p;
    }
    ordered.push({
      ...svc,
      enabled: enabledMap[id] !== false,  // 默认启用
      faviconPath,
    });
  }
  return ordered;
}

// ── 广播历史持久化 ──────────────────────────────────────────────────────────────
const HISTORY_PATH = path.join(app.getPath('userData'), 'broadcast-history.json');

function loadHistory() {
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      return JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
    }
  } catch (e) { /* ignore */ }
  return [];
}

function saveHistory(data) {
  try {
    fs.mkdirSync(path.dirname(HISTORY_PATH), { recursive: true });
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) { warn('[History] save failed:', e.message); }
}

// ── 全局状态 ──────────────────────────────────────────────────────────────────
let mainWindow = null;
let views = new Map();          // tabId -> BrowserView
let activeTabId = null;
let tabCounter = 0;
let viewsHidden = false;        // 弹窗/对比视图打开时为 true，禁止任何路径重新显示 view

// 布局常量（与 renderer 侧的 CSS 对应）
const SIDEBAR_W = 64;
const TITLEBAR_H = 38;
const TABBAR_H = 0;   // 标签栏已移除，由标题栏显示当前服务名
const BROADCAST_H_COLLAPSED = 36;  // 广播面板收起高度
const BROADCAST_H_EXPANDED = 280;  // 广播面板展开高度（含图片预览区）
const WIN_RESTORE_W = 800;  // 默认窗体尺寸（=最小尺寸）：首次启动与点"还原"都用它
const WIN_RESTORE_H = 520;

// ── 窗口状态持久化（位置/尺寸/最大化）────────────────────────────────────────
const WIN_STATE_PATH = path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try { return JSON.parse(fs.readFileSync(WIN_STATE_PATH, 'utf8')); } catch (e) { return null; }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const isMaximized = mainWindow.isMaximized();
    const b = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    fs.writeFileSync(WIN_STATE_PATH, JSON.stringify({ ...b, isMaximized }));
  } catch (e) { /* ignore */ }
}
let broadcastPanelHeight = BROADCAST_H_COLLAPSED;  // 当前广播面板高度
let broadcastExpandedHeight = BROADCAST_H_EXPANDED;  // 记住用户拖动调节后的展开高度

// ── 主窗口 ────────────────────────────────────────────────────────────────────
function createMainWindow() {
  // 恢复上次的窗体几何；无记录（首次启动）用默认窗体尺寸居中
  const saved = loadWindowState();
  const opts = { width: WIN_RESTORE_W, height: WIN_RESTORE_H, center: true };
  if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
    // 夹在当前显示器工作区内，换显示器/改分辨率后窗口不会跑出屏幕
    const area = screen.getDisplayMatching({
      x: saved.x ?? 0, y: saved.y ?? 0, width: saved.width, height: saved.height,
    }).workArea;
    const width = Math.max(WIN_RESTORE_W, Math.min(saved.width, area.width));
    const height = Math.max(WIN_RESTORE_H, Math.min(saved.height, area.height));
    opts.width = width;
    opts.height = height;
    opts.x = Math.min(Math.max(saved.x ?? area.x, area.x), area.x + area.width - width);
    opts.y = Math.min(Math.max(saved.y ?? area.y, area.y), area.y + area.height - height);
    delete opts.center;
  }

  mainWindow = new BrowserWindow({
    ...opts,
    minWidth: 800,
    minHeight: 520,
    frame: false,
    icon: path.join(__dirname, 'app.ico'),
    backgroundColor: '#1e1e1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    show: false,
  });

  mainWindow.loadFile('index.html');
  mainWindow.once('ready-to-show', () => {
    if (saved && saved.isMaximized) mainWindow.maximize();
    mainWindow.show();
  });

  // 记住窗体状态：拖动/缩放防抖保存，关闭前同步保存
  let stateSaveTimer = null;
  const scheduleSaveWindowState = () => {
    clearTimeout(stateSaveTimer);
    stateSaveTimer = setTimeout(saveWindowState, 500);
  };
  mainWindow.on('resize', scheduleSaveWindowState);
  mainWindow.on('move', scheduleSaveWindowState);
  mainWindow.on('maximize', scheduleSaveWindowState);
  mainWindow.on('unmaximize', scheduleSaveWindowState);
  mainWindow.on('close', () => {
    clearTimeout(stateSaveTimer);
    saveWindowState();
  });


  // 主窗口 resize → 重新调整当前 BrowserView 的 bounds
  // 注意：不使用 setAutoResize——高 DPI 下最大化时 autoResize 会产生 bounds 漂移、盖住广播栏
  let reflowTimer = null;
  const scheduleReflow = (delay) => {
    clearTimeout(reflowTimer);
    reflowTimer = setTimeout(() => reflowActiveView(), delay);
  };
  mainWindow.on('resize', () => { reflowActiveView(); scheduleReflow(150); });
  // Windows 最大化/还原会先过冲再回落，结束后需用最终尺寸补偿一次
  mainWindow.on('maximize', () => scheduleReflow(150));
  mainWindow.on('unmaximize', () => scheduleReflow(150));
  // 最大化状态变化 → 通知 renderer 切换标题栏 最大化/还原 图标
  const sendMaxState = () => mainWindow?.webContents.send('win-max-state', mainWindow.isMaximized());
  mainWindow.on('maximize', sendMaxState);
  mainWindow.on('unmaximize', sendMaxState);
  mainWindow.on('enter-full-screen', () => scheduleReflow(150));
  mainWindow.on('leave-full-screen', () => scheduleReflow(150));

  mainWindow.on('closed', () => {
    mainWindow = null;
    views.clear();
  });
}

// ─ BrowserView 管理 ──────────────────────────────────────────────────────────
function getViewBounds() {
  if (!mainWindow) return { x: 0, y: 0, width: 800, height: 600 };
  const [winW, winH] = mainWindow.getContentSize();
  return {
    x: SIDEBAR_W,
    y: TITLEBAR_H + TABBAR_H,
    width: winW - SIDEBAR_W,
    height: winH - TITLEBAR_H - TABBAR_H - broadcastPanelHeight,
  };
}

// 隐藏 bounds：零尺寸。注意 Chromium 对无可见区域的 BrowserView 会把页面
// 报告为 hidden（rAF 停止、Page Visibility=hidden）。定时器/网络回调由
// backgroundThrottling:false 保持全速，visibility 由 FORCE_ACTIVE_SCRIPT
// 注入补丁强制报告 visible（否则部分站点会在后台暂停流式生成）。
const HIDDEN_BOUNDS = { x: 0, y: 0, width: 0, height: 0 };

function createView(tabId, serviceId) {
  const service = findServiceById(serviceId);
  if (!service) return null;

  // 每个 tab 使用独立的 partition，保证登录状态隔离且持久
  const partitionName = `persist:${serviceId}`;

  const view = new BrowserView({
    webPreferences: {
      partition: partitionName,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // 对比视图/后台 tab 隐藏 view 时禁止 Chromium 后台节流：
      // 否则页面 visibility 变 hidden、rAF/定时器冻结，AI 流式生成会停滞
      backgroundThrottling: false,
    },
  });

  // 设置 user-agent，模拟正常浏览器
  const defaultUA = view.webContents.getUserAgent();
  view.webContents.setUserAgent(defaultUA.replace(/Electron\/\S+\s*/, ''));

  // 权限处理：自动允许基本权限
  const ses = view.webContents.session;
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    const allowed = ['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'];
    callback(allowed.includes(permission));
  });

  // Ctrl+T 切换广播面板：焦点在 AI 网页内时键盘走 view 的输入管线，
  // 主窗口 DOM 监听收不到，需在 view 侧拦截（主窗口自身的由 renderer 键盘监听处理）
  view.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && !input.alt && !input.meta && !input.shift
        && input.key && input.key.toLowerCase() === 't') {
      event.preventDefault();
      toggleBroadcastPanel();
    }
  });

  const bounds = getViewBounds();
  view.setBounds(bounds);

  // 先隐藏（零尺寸），等 activate 时再显示
  view.setBounds(HIDDEN_BOUNDS);
  mainWindow.addBrowserView(view);

  // 页面无可见区域时 Chromium 报告 visibilityState=hidden / document.hidden=true，
  // 部分聊天站点会据此暂停流式生成（表现为必须切到该 tab 才开始回答）。
  // 注入补丁强制报告 active 状态（幂等，SPA 内跳转后仍生效）。
  const forceActive = () => {
    view.webContents.executeJavaScript(FORCE_ACTIVE_SCRIPT, false).catch(() => {});
  };
  view.webContents.on('dom-ready', forceActive);
  view.webContents.on('did-navigate', forceActive);

  // 导航到目标 URL
  view.webContents.loadURL(service.url);

  // 右键菜单
  view.webContents.on('context-menu', (e, params) => {
    showContextMenu(params);
  });

  // 键盘快捷键拦截：BrowserView 会捕获键盘事件，需要在主进程拦截缩放快捷键
  view.webContents.on('before-input-event', (event, input) => {
    if (!input.control && !input.meta) return;
    const key = input.key.toLowerCase();
    log('[Main] before-input-event key:', key, 'type:', input.type, 'code:', input.code);
    if (key === '=' || key === '+') {
      event.preventDefault();
      const currentFactor = view.webContents.getZoomFactor();
      const newFactor = Math.min(1.8, Math.round((currentFactor + 0.1) * 10) / 10);
      view.webContents.setZoomFactor(newFactor);
      mainWindow.webContents.send('zoom-changed', { tabId, factor: newFactor });
    } else if (key === '-') {
      event.preventDefault();
      const currentFactor = view.webContents.getZoomFactor();
      const newFactor = Math.max(0.2, Math.round((currentFactor - 0.1) * 10) / 10);
      view.webContents.setZoomFactor(newFactor);
      mainWindow.webContents.send('zoom-changed', { tabId, factor: newFactor });
    } else if (key === '0') {
      event.preventDefault();
      view.webContents.setZoomFactor(1.0);
      mainWindow.webContents.send('zoom-changed', { tabId, factor: 1.0 });
    }
  });

  // 跟踪加载状态
  view.webContents.on('did-start-loading', () => {
    mainWindow.webContents.send('view-loading', { tabId, loading: true });
  });
  view.webContents.on('did-stop-loading', () => {
    mainWindow.webContents.send('view-loading', { tabId, loading: false, title: view.webContents.getTitle() });
  });
  view.webContents.on('did-fail-load', (e, code, desc) => {
    mainWindow.webContents.send('view-loading', { tabId, loading: false, error: desc });
  });

  views.set(tabId, view);
  return view;
}

function activateView(tabId) {
  if (!mainWindow || viewsHidden) return;
  const fullBounds = getViewBounds();
  for (const [id, view] of views) {
    if (id === tabId) {
      view.setBounds(fullBounds);
    } else {
      view.setBounds(HIDDEN_BOUNDS);
    }
  }
  activeTabId = tabId;
}

function destroyView(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  mainWindow.removeBrowserView(view);
  view.webContents.destroy();
  views.delete(tabId);
  if (activeTabId === tabId) {
    activeTabId = null;
  }
}

function reflowActiveView() {
  if (!mainWindow || !activeTabId || viewsHidden) return;
  const view = views.get(activeTabId);
  if (!view) return;
  const bounds = getViewBounds();
  view.setBounds(bounds);
}

function setViewZoom(tabId, factor) {
  const view = views.get(tabId);
  if (!view) return;
  view.webContents.setZoomFactor(factor);
}

function getViewZoom(tabId) {
  const view = views.get(tabId);
  if (!view) return 1.0;
  return view.webContents.getZoomFactor();
}

// ── 右键菜单 ──────────────────────────────────────────────────────────────────
function showContextMenu(params) {
  const activeView = views.get(activeTabId);
  const canBack = activeView ? activeView.webContents.canGoBack() : false;
  const canForward = activeView ? activeView.webContents.canGoForward() : false;
  const menu = Menu.buildFromTemplate([
    { label: '后退', accelerator: 'Alt+Left', click: () => goBack(), enabled: canBack },
    { label: '前进', accelerator: 'Alt+Right', click: () => goForward(), enabled: canForward },
    { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => reload() },
    { type: 'separator' },
    { label: '粘贴', accelerator: 'CmdOrCtrl+V', click: () => paste() },
    { label: '复制', accelerator: 'CmdOrCtrl+C', click: () => copy() },
    { label: '剪切', accelerator: 'CmdOrCtrl+X', click: () => cut() },
    { label: '全选', accelerator: 'CmdOrCtrl+A', click: () => selectAll() },
    { type: 'separator' },
    { label: '在浏览器中打开', click: () => openExternal() },
  ]);
  menu.popup({ window: mainWindow });
}

function goBack()    { const v = views.get(activeTabId); if (v && v.webContents.canGoBack()) v.webContents.goBack(); }
function goForward() { const v = views.get(activeTabId); if (v && v.webContents.canGoForward()) v.webContents.goForward(); }
function reload()    { const v = views.get(activeTabId); if (v) v.webContents.reload(); }
function paste()     { const v = views.get(activeTabId); if (v) v.webContents.paste(); }
function copy()      { const v = views.get(activeTabId); if (v) v.webContents.copy(); }
function cut()       { const v = views.get(activeTabId); if (v) v.webContents.cut(); }
function selectAll() { const v = views.get(activeTabId); if (v) v.webContents.selectAll(); }
function openExternal() {
  const v = views.get(activeTabId);
  if (!v) return;
  const url = v.webContents.getURL();
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

// ── 广播注入脚本 ──────────────────────────────────────────────────────────────
// 将文本注入到页面的输入框中，尝试多种策略适配不同 AI 服务
const BROADCAST_INJECT_SCRIPT = `
(function(text) {
  // 策略 1: textarea
  const ta = document.querySelector('textarea');
  if (ta) {
    ta.focus();
    // 全选后插入 = 整体替换（避免重试时追加）
    ta.select();
    // execCommand 走原生编辑管线（beforeinput/input），React 受控组件
    // （如豆包）能正确同步状态并点亮发送按钮；直接设 value 不行
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { /* fallback */ }
    if (ok) return { ok: true, method: 'execCommand' };
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype, 'value'
    ).set;
    nativeInputValueSetter.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    return { ok: true, method: 'textarea' };
  }

  // 策略 2: contenteditable / role=textbox / ProseMirror 富文本编辑器
  const ce = document.querySelector('[contenteditable="true"]') ||
             document.querySelector('[role="textbox"]') ||
             document.querySelector('.ProseMirror');
  if (ce) {
    ce.focus();
    // 光标移到末尾
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(ce);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    // execCommand 走浏览器原生编辑管线，触发 beforeinput/input，
    // React/ProseMirror 等框架编辑器能正确感知（直接改 textContent 不行）
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { /* fallback */ }
    if (!ok) {
      ce.textContent = text;
      ce.dispatchEvent(new Event('input', { bubbles: true }));
      ce.focus();
      return { ok: true, method: 'contenteditable-mutation' };
    }
    return { ok: true, method: 'execCommand' };
  }

  return { ok: false, method: null };
})
`;

// ── 自动发送脚本 ──────────────────────────────────────────────────────────────
// 注入文本后自动触发发送。关键点：部分站点（如豆包）校验输入可信性，
// JS 合成 click / 键盘事件无法触发发送 —— 因此每次尝试后验证输入框是否
// 还包含所注入文本（发送成功的重要特征），未清空则继续尝试下一策略，最终
// 由主进程的 OS 级键盘兜底（osKeyboardSend）接管。注意部分站点（通义）
// 发送后输入框会恢复占位文本而非清空，所以判据用"不再包含消息"而非"为空"。
const AUTO_SEND_SCRIPT = `
(async function(text) {
  var wait = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
  var probe = (text || '').replace(/\\s+/g, '').slice(0, 12);
  function composerHasMsg() {
    var norm = function(s) { return (s || '').replace(/\\s+/g, ''); };
    var ta = document.querySelector('textarea');
    if (ta) return probe ? norm(ta.value).includes(probe) : ta.value !== '';
    var ce = document.querySelector('[contenteditable="true"]');
    if (ce) return probe ? norm(ce.innerText).includes(probe) : (ce.innerText || '').trim() !== '';
    return false;
  }

  // 策略 1: 查找并点击发送按钮
  var selectors = [
    'button[data-testid="send"]',
    'button[aria-label="Send"]',
    'button[aria-label="发送"]',
    'button[aria-label="发送消息"]',
    'button[aria-label="Submit"]',
    'button[aria-label="提交"]',
    'button[aria-label="Send message"]',
    'button[aria-label="Send Message"]',
    'form button[type="submit"]',
    'button.send-button',
    'button[class*="send" i]',
    'button[class*="submit" i]',
  ];
  var tried = 0;
  for (var i = 0; i < selectors.length && tried < 3; i++) {
    var btn = document.querySelector(selectors[i]);
    if (btn && !btn.disabled) {
      tried++;
      btn.click();
      await wait(700);
      if (!composerHasMsg()) return { sent: true, method: 'button:' + selectors[i] };
    }
  }

  // 策略 2: 在所有按钮中找发送相关的
  var allBtns = document.querySelectorAll('button');
  for (var j = 0; j < allBtns.length && tried < 4; j++) {
    var b = allBtns[j];
    if (b.disabled) continue;
    var label = (b.textContent || '').trim().toLowerCase();
    var ariaLabel = (b.getAttribute('aria-label') || '').toLowerCase();
    if (label === 'send' || label === '发送' || label === 'submit' || label === '提交' ||
        ariaLabel === 'send' || ariaLabel === '发送' || ariaLabel === 'send message' ||
        ariaLabel === 'submit' || ariaLabel === 'submit message') {
      tried++;
      b.click();
      await wait(700);
      if (!composerHasMsg()) return { sent: true, method: 'button-text:' + label };
    }
  }

  // 策略 3: 在输入框中模拟 Enter 键（合成事件，豆包等站点无效）
  var input = document.querySelector('textarea') ||
              document.querySelector('[contenteditable="true"]') ||
              document.querySelector('[role="textbox"]');
  if (input) {
    input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true
    }));
    input.dispatchEvent(new KeyboardEvent('keyup', {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true
    }));
    await wait(700);
    return { sent: !composerHasMsg(), method: 'enter-key' };
  }

  return { sent: false, method: null };
})
`;

// ── 图片注入脚本 ──────────────────────────────────────────────────────────────
// 将 base64 图片通过模拟 paste 事件注入到 AI 聊天页面的输入区域
// 参数: images = [{ dataUrl, name, mimeType }]
const IMAGE_INJECT_SCRIPT = `
(function(images) {
  function base64ToBlob(base64, mimeType) {
    var binaryStr = atob(base64);
    var bytes = new Uint8Array(binaryStr.length);
    for (var i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
    return new Blob([bytes], { type: mimeType });
  }

  var target = document.querySelector('textarea') ||
               document.querySelector('[contenteditable="true"]') ||
               document.querySelector('[role="textbox"]') ||
               document.querySelector('.ProseMirror') ||
               document.body;

  var successCount = 0;

  for (var idx = 0; idx < images.length; idx++) {
    var img = images[idx];
    var base64Part = img.dataUrl.split(',')[1];
    if (!base64Part) continue;

    var blob = base64ToBlob(base64Part, img.mimeType || 'image/png');
    var file = new File([blob], img.name || 'image.png', { type: img.mimeType || 'image/png' });

    // 策略 1: 通过 DataTransfer 模拟 paste 事件（最通用）
    try {
      var dt = new DataTransfer();
      dt.items.add(file);
      var pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      target.dispatchEvent(pasteEvent);
      successCount++;
      continue;
    } catch(e) { /* fallback */ }

    // 策略 2: 通过 DataTransfer 模拟 drop 事件
    try {
      var dt2 = new DataTransfer();
      dt2.items.add(file);
      var dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt2
      });
      target.dispatchEvent(dropEvent);
      successCount++;
      continue;
    } catch(e) { /* fallback */ }

    // 策略 3: 查找 file input 元素
    try {
      var fileInputs = document.querySelectorAll('input[type="file"]');
      for (var fi = 0; fi < fileInputs.length; fi++) {
        var accept = (fileInputs[fi].getAttribute('accept') || '').toLowerCase();
        if (accept.indexOf('image') !== -1 || accept.indexOf('*') !== -1 || accept === '') {
          var dt3 = new DataTransfer();
          dt3.items.add(file);
          fileInputs[fi].files = dt3.files;
          fileInputs[fi].dispatchEvent(new Event('change', { bubbles: true }));
          successCount++;
          break;
        }
      }
    } catch(e) { /* ignore */ }
  }

  return { injected: successCount, total: images.length };
})
`;

// ── 强制 active 状态补丁 ────────────────────────────────────────────────────────
const FORCE_ACTIVE_SCRIPT = `
(function() {
  if (window.__aihubActivePatched) return true;
  window.__aihubActivePatched = true;
  try {
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true, get: function () { return 'visible'; }
    });
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true, get: function () { return false; }
    });
    Object.defineProperty(document, 'hasFocus', {
      configurable: true, value: function () { return true; }
    });
  } catch (e) { /* ignore */ }
  return true;
})()
`;

// ── 回答提取脚本 ──────────────────────────────────────────────────────────────
// 从 AI 聊天页面提取最后一条助手回答，并序列化为 Markdown（保留换行/标题/
// 列表/代码块/粗斜体/引用/表格），供对比卡片二次渲染。
// 注意：此字符串在模板字面量内，正则反斜杠需写成 \\，禁止出现裸反引号和 ${
const EXTRACT_RESPONSE_SCRIPT = `
(function() {
  var BT = String.fromCharCode(96);
  var SKIP = { SCRIPT:1, STYLE:1, NOSCRIPT:1, SVG:1, CANVAS:1, BUTTON:1,
               TEXTAREA:1, INPUT:1, SELECT:1, IFRAME:1, VIDEO:1, AUDIO:1, TEMPLATE:1 };

  function mdOf(root) {
    function ser(node, depth) {
      var stNode = null;
      try { stNode = window.getComputedStyle(node); } catch (e) { /* ignore */ }
      var wsPre = stNode && /^pre/.test(stNode.whiteSpace || '');
      var out = '';
      var kids = node.childNodes;
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (c.nodeType === 3) {
          var raw = (c.nodeValue || '').replace(/\\u00a0/g, ' ');
          out += wsPre ? raw : raw.replace(/\\s+/g, ' ');
          continue;
        }
        if (c.nodeType !== 1) continue;
        var tag = (c.tagName || '').toUpperCase();
        if (SKIP[tag]) continue;
        var st = null;
        try { st = window.getComputedStyle(c); } catch (e) { /* ignore */ }
        var disp = st ? (st.display || '') : '';
        if (disp === 'none' || (st && st.visibility === 'hidden') ||
            (st && Number(st.opacity) === 0)) continue;
        var blockish = disp === 'block' || disp === 'flex' || disp === 'grid' ||
          disp === 'table' || disp === 'table-row' || disp === 'table-caption' ||
          disp === 'list-item' || disp === 'flow-root' || disp === 'table-row-group';
        var inner;
        switch (tag) {
          case 'BR': out += '\\n'; break;
          case 'HR': out += '\\n\\n---\\n\\n'; break;
          case 'H1': out += '\\n\\n# ' + inline(c) + '\\n\\n'; break;
          case 'H2': out += '\\n\\n## ' + inline(c) + '\\n\\n'; break;
          case 'H3': out += '\\n\\n### ' + inline(c) + '\\n\\n'; break;
          case 'H4': case 'H5': case 'H6': out += '\\n\\n#### ' + inline(c) + '\\n\\n'; break;
          case 'STRONG': case 'B': out += '**' + ser(c, depth).trim() + '**'; break;
          case 'EM': case 'I': out += '*' + ser(c, depth).trim() + '*'; break;
          case 'DEL': case 'S': case 'STRIKE': out += '~~' + ser(c, depth).trim() + '~~'; break;
          case 'CODE':
            if (c.closest && c.closest('pre')) out += (c.textContent || '');
            else out += BT + (c.textContent || '').trim() + BT;
            break;
          case 'PRE':
            out += '\\n\\n' + BT+BT+BT + '\\n' + (c.textContent || '').replace(/\\n+$/, '') +
                   '\\n' + BT+BT+BT + '\\n\\n';
            break;
          case 'BLOCKQUOTE':
            out += '\\n\\n' + ser(c, depth).split('\\n').map(function (l) {
              var t = l.trim();
              return t ? '> ' + t : '>';
            }).join('\\n') + '\\n\\n';
            break;
          case 'UL': case 'OL': {
            var ordered = tag === 'OL';
            var n = 1;
            var lis = c.children;
            for (var j = 0; j < lis.length; j++) {
              var li = lis[j];
              if ((li.tagName || '').toUpperCase() !== 'LI') continue;
              var mk = ordered ? (n++ + '. ') : '- ';
              out += '\\n' + new Array(depth + 1).join('  ') + mk + ser(li, depth + 1).trim();
            }
            out += '\\n\\n';
            break;
          }
          case 'LI': out += '\\n' + new Array(depth + 1).join('  ') + '- ' + ser(c, depth + 1).trim(); break;
          case 'TABLE': {
            var rows = c.querySelectorAll('tr');
            for (var r = 0; r < rows.length; r++) {
              var cells = rows[r].querySelectorAll('th,td');
              var parts = [];
              for (var q = 0; q < cells.length; q++) parts.push(inline(cells[q]));
              if (parts.length) out += '\\n| ' + parts.join(' | ') + ' |';
            }
            out += '\\n\\n';
            break;
          }
          case 'IMG': out += ' [图片] '; break;
          case 'A': out += ser(c, depth); break;
          case 'P': out += '\\n\\n' + ser(c, depth) + '\\n\\n'; break;
          default:
            inner = ser(c, depth);
            if (disp === 'table-cell') out += ' ' + inner.trim() + ' ';
            else if (blockish) out += '\\n\\n' + inner + '\\n\\n';
            else out += inner;
        }
      }
      return out;
    }
    function inline(node) { return ser(node, 0).replace(/\\s+/g, ' ').trim(); }
    var md = ser(root, 0);
    md = md.replace(/\\r/g, '');
    md = md.replace(/[ \\t]+\\n/g, '\\n');
    md = md.replace(/\\n{3,}/g, '\\n\\n');
    return md.trim();
  }

  function txt(el) { return (el.textContent || '').replace(/\\s+/g, ' ').trim(); }
  var EXCLUDE = 'nav, header, footer, aside, form, textarea, input, button, [contenteditable="true"], [role="textbox"]';
  var selectors = [
    '[data-message-author-role="assistant"]',
    '[data-testid="assistant-message"]',
    'model-response',
    '.ds-markdown',
    '.ac-textBlock',
    '[class*="receive-msg" i]',
    '[class*="assistant" i]',
    '[class*="bot-message" i]',
    '[class*="ai-message" i]',
    '[class*="answer" i]',
    '[class*="markdown" i]',
    '[class*="message" i]',
    '[class*="response" i]:not([class*="input" i]):not(input):not(textarea)',
    '.prose'
  ];
  for (var s = 0; s < selectors.length; s++) {
    try {
      var els = document.querySelectorAll(selectors[s]);
      for (var i = els.length - 1; i >= 0; i--) {
        var el = els[i];
        if (el.closest && el.closest(EXCLUDE)) continue;
        if (txt(el).length < 20) continue;
        var md = mdOf(el);
        if (md.length > 50000) md = md.slice(0, 50000);
        if (md.length >= 10) return { text: md, method: selectors[s] };
      }
    } catch (e) { /* invalid selector, try next */ }
  }
  // 通用兜底：找页面中最后一个"大文本叶子"容器（类名混淆的站点如豆包），
  // 再向上爬到包含完整回答的气泡容器（搜索用 textContent 保证性能，仅结果序列化）
  try {
    var all = document.querySelectorAll('div, article, section, li, p');
    var found = null;
    for (var k = 0; k < all.length; k++) {
      var e2 = all[k];
      if (e2.closest && e2.closest(EXCLUDE)) continue;
      var t2 = txt(e2);
      if (t2.length < 80) continue;
      var bigChild = false;
      var ch = e2.children;
      for (var m = 0; m < ch.length; m++) {
        if (txt(ch[m]).length >= 80) { bigChild = true; break; }
      }
      if (!bigChild) found = e2;
    }
    if (found) {
      var node = found;
      var foundLen = txt(found).length;
      while (node.parentElement && node.parentElement !== document.body) {
        var pt = txt(node.parentElement).length;
        if (pt > foundLen * 4 + 200 || pt > 50000) break;
        node = node.parentElement;
      }
      var md2 = mdOf(node);
      if (md2.length > 50000) md2 = md2.slice(0, 50000);
      if (md2.length >= 10) return { text: md2, method: 'generic' };
    }
  } catch (e) { /* ignore */ }
  return { text: '', method: null };
})
`;


// ── IPC 处理 ──────────────────────────────────────────────────────────────────
ipcMain.handle('get-services', () => getServicesWithConfig());

ipcMain.handle('update-service-config', (event, { order, enabled }) => {
  const config = loadServiceConfig() || {};
  if (order) config.order = order;
  if (enabled) config.enabled = enabled;
  saveServiceConfig(config);
  return { ok: true };
});

ipcMain.handle('add-custom-service', (event, { name, url }) => {
  name = String(name || '').trim();
  url = String(url || '').trim();
  if (!name) return { ok: false, error: '名称不能为空' };
  if (url.length > 2048) return { ok: false, error: '网址过长' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'https://' + url;
  let parsed;
  try { parsed = new URL(url); } catch (e) { return { ok: false, error: '网址格式不正确' }; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: '仅支持 http / https 网址' };
  }

  const config = loadServiceConfig() || {};
  const custom = Array.isArray(config.custom) ? config.custom : [];
  if (custom.some(s => s.url === url)) return { ok: false, error: '该网址已存在' };
  if ([...AI_SERVICES, ...custom].some(s => s.name === name)) return { ok: false, error: '该名称已存在' };

  const id = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  custom.push({ id, name, url, color: pickCustomColor(name), custom: true });
  config.custom = custom;
  // 首次添加时 order 可能不存在：先取当前完整顺序再追加，避免自定义服务跑到最前
  const baseOrder = (Array.isArray(config.order) && config.order.length)
    ? config.order.slice()
    : getServicesWithConfig().map(s => s.id);
  if (!baseOrder.includes(id)) baseOrder.push(id);
  config.order = baseOrder;
  saveServiceConfig(config);

  fetchCustomIcon(id, url);
  return { ok: true, id };
});

ipcMain.handle('remove-custom-service', (event, { id }) => {
  const config = loadServiceConfig() || {};
  config.custom = (config.custom || []).filter(s => s.id !== id);
  if (Array.isArray(config.order)) config.order = config.order.filter(x => x !== id);
  if (config.enabled) delete config.enabled[id];
  saveServiceConfig(config);
  return { ok: true };
});

// 广播历史
ipcMain.handle('load-history', () => {
  return loadHistory();
});

ipcMain.handle('save-history', (event, { data }) => {
  saveHistory(data);
  return { ok: true };
});

// 剪贴板读取（文本/图片，用于广播面板一键导入）
ipcMain.handle('read-clipboard', () => {
  try {
    const image = clipboard.readImage();
    if (!image.isEmpty()) {
      return { type: 'image', dataUrl: image.toDataURL() };
    }
    const text = clipboard.readText();
    if (text) return { type: 'text', text };
    return { type: 'empty' };
  } catch (e) {
    return { type: 'error', message: e.message };
  }
});

// 剪贴板写入（renderer 的 navigator.clipboard 在 document 无焦点时会失败，走主进程保证可靠）
ipcMain.handle('write-clipboard', (event, { text }) => {
  try {
    clipboard.writeText(text || '');
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

// 显示/隐藏所有 BrowserView（BrowserView 渲染在主窗口 DOM 之上，弹窗/对比视图需临时隐藏）
ipcMain.handle('set-views-visible', (event, { visible }) => {
  if (!mainWindow) return { ok: true };
  viewsHidden = !visible;
  if (visible) {
    if (activeTabId && views.has(activeTabId)) activateView(activeTabId);
  } else {
    for (const [, view] of views) view.setBounds(HIDDEN_BOUNDS);
  }
  return { ok: true };
});

// 提取指定 tab 页面的最后一条助手回答（用于对比视图）
ipcMain.handle('extract-response', (event, { tabId }) => {
  const view = views.get(tabId);
  if (!view) return { ok: false, error: 'view not found' };
  return view.webContents.executeJavaScript(`(${EXTRACT_RESPONSE_SCRIPT})()`, false)
    .then(r => ({ ok: true, ...r }))
    .catch(e => ({ ok: false, error: e.message }));
});

ipcMain.handle('create-tab', (event, { serviceId }) => {
  log('[Main] create-tab IPC received for:', serviceId);
  const tabId = ++tabCounter;
  const view = createView(tabId, serviceId);
  if (!view) {
    warn('[Main] createView returned null for:', serviceId);
    return null;
  }
  log('[Main] Created view with tabId:', tabId);
  return { tabId, serviceId };
});

ipcMain.handle('activate-tab', (event, { tabId }) => {
  activateView(tabId);
  return { ok: true };
});

ipcMain.handle('destroy-tab', (event, { tabId }) => {
  destroyView(tabId);
  return { ok: true };
});

ipcMain.handle('set-zoom', (event, { tabId, factor }) => {
  setViewZoom(tabId, factor);
  return { ok: true };
});

ipcMain.handle('get-zoom', (event, { tabId }) => {
  return { factor: getViewZoom(tabId) };
});

// 广播面板状态统一由主进程管理（高度/开关），renderer 通过 broadcast-panel-state 事件同步 UI
function clampBroadcastHeight(h) {
  return Math.max(120, Math.min(800, Math.round(h)));
}
function broadcastPanelOpen() {
  return broadcastPanelHeight !== BROADCAST_H_COLLAPSED;
}
function notifyBroadcastPanelState() {
  mainWindow?.webContents.send('broadcast-panel-state', {
    open: broadcastPanelOpen(),
    height: broadcastPanelHeight,
  });
}
function toggleBroadcastPanel() {
  if (broadcastPanelOpen()) {
    broadcastExpandedHeight = broadcastPanelHeight;
    broadcastPanelHeight = BROADCAST_H_COLLAPSED;
  } else {
    broadcastPanelHeight = broadcastExpandedHeight;
  }
  reflowActiveView();
  notifyBroadcastPanelState();
}
ipcMain.handle('set-broadcast-panel', (event, { expanded }) => {
  broadcastPanelHeight = expanded ? broadcastExpandedHeight : BROADCAST_H_COLLAPSED;
  reflowActiveView();
  notifyBroadcastPanelState();
  return { ok: true };
});
// 拖动调节展开高度（拖动过程实时调用；面板收起时仅记住高度供下次展开使用）
ipcMain.handle('set-broadcast-height', (event, { height }) => {
  broadcastExpandedHeight = clampBroadcastHeight(height);
  if (broadcastPanelOpen()) {
    broadcastPanelHeight = broadcastExpandedHeight;
    reflowActiveView();
  }
  return { ok: true };
});
ipcMain.handle('toggle-broadcast-panel', () => {
  toggleBroadcastPanel();
  return { ok: true };
});

// ── OS 级键盘发送兜底 ──────────────────────────────────────────────────────────
// 豆包等站点校验输入可信性：合成事件（JS dispatch）和 webContents.sendInputEvent
// 均无法触发发送，仅接受真实输入管线的事件。OS 级 keybd_event 产生的可信 Enter
// 会派发给前台窗口内聚焦的 webContents —— 因此隐藏(0×0)的 view 需临时恢复可见
// 才能接收键盘焦点，发送后还原。发送前验证本窗口持有焦点，避免 Enter 误落到
// 其它应用。
function osEnterPress() {
  return new Promise((resolve) => {
    const ps = [
      "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name U32 -Namespace W",
      "[W.U32]::keybd_event(13, 28, 0, [UIntPtr]::Zero)",
      "Start-Sleep -Milliseconds 60",
      "[W.U32]::keybd_event(13, 28, 2, [UIntPtr]::Zero)",
    ].join('; ');
    // windowsHide 必须开启：否则 PowerShell 控制台窗口会抢占前台焦点，Enter 落到错误窗口
    const p = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true });
    p.on('error', () => resolve(false));
    p.on('close', () => resolve(true));
  });
}

const EDITOR_STATE_SCRIPT = `
(function(probe) {
  var norm = function(s) { return (s || '').replace(/\\s+/g, ''); };
  var ta = document.querySelector('textarea');
  if (ta) return { kind: 'ta', has: probe ? norm(ta.value).includes(probe) : ta.value !== '' };
  var ce = document.querySelector('[contenteditable="true"]');
  if (ce) return { kind: 'ce', has: probe ? norm(ce.innerText).includes(probe) : (ce.innerText || '').trim() !== '' };
  return { kind: 'none', has: false };
})
`;

async function osKeyboardSend(view, text) {
  const probe = (text || '').replace(/\s+/g, '').slice(0, 12);
  const editorState = () => view.webContents.executeJavaScript(`(${EDITOR_STATE_SCRIPT})(${JSON.stringify(probe)})`, false);
  try {
    const pre = await editorState();
    if (pre.kind === 'none') return { sent: false, method: 'os-enter', reason: 'no-input' };
    // 合成事件已发送成功（输入框不再包含消息）则无需兜底
    if (!pre.has) return { sent: true, method: 'enter-key' };

    // 隐藏的 view 无法接收 OS 键盘输入，临时恢复可见（约 2s，会有短暂闪现）
    const origBounds = view.getBounds();
    const wasHidden = origBounds.width === 0 || origBounds.height === 0;
    if (wasHidden) view.setBounds(getViewBounds());
    view.webContents.focus();
    await view.webContents.executeJavaScript(`(() => {
      const ta = document.querySelector('textarea');
      const ce = ta || document.querySelector('[contenteditable="true"]');
      if (ce) ce.focus();
      return true;
    })()`, false).catch(() => {});
    await new Promise(r => setTimeout(r, 350));

    let sent = false;
    for (let attempt = 0; attempt < 2 && !sent; attempt++) {
      mainWindow.focus();
      mainWindow.moveTop();
      await new Promise(r => setTimeout(r, 300));
      // 仅在本窗口持有焦点时按键（isFocused 是 Electron 主进程的真实窗口状态，
      // 不受页面 JS 补丁影响），防止 Enter 误发给其它应用
      if (!mainWindow.isFocused()) continue;
      await osEnterPress();
      await new Promise(r => setTimeout(r, 1000));
      const post = await editorState();
      sent = !post.has;
    }

    if (wasHidden) view.setBounds(HIDDEN_BOUNDS);
    mainWindow.webContents.focus();
    return { sent, method: 'os-enter' };
  } catch (e) {
    return { sent: false, method: 'os-enter', error: String(e).slice(0, 120) };
  }
}

// ── CDP 可信注入 ────────────────────────────────────────────────────────────────
// Input.insertText 走 Chromium 真实编辑管线（与真人键入等价），豆包 textarea、
// 通义 Lexical 编辑器等校验编辑器内部状态的组件仅认这条路径；页面内
// execCommand 对部分站点（通义）不同步编辑器模型，导致发送按钮不激活。
async function cdpInjectText(view, text) {
  const wc = view.webContents;
  try {
    const prep = await wc.executeJavaScript(`(() => {
      const ta = document.querySelector('textarea');
      if (ta) { ta.focus(); ta.select(); return 'ta'; }
      const ce = document.querySelector('[contenteditable="true"]') ||
                 document.querySelector('[role="textbox"]') ||
                 document.querySelector('.ProseMirror');
      if (ce) {
        ce.focus();
        try { document.execCommand('selectAll'); } catch (e) { /* ignore */ }
        return 'ce';
      }
      return 'none';
    })()`, false);
    if (prep === 'none') return { ok: false, reason: 'no-editor' };

    let attached = false;
    try { wc.debugger.attach('1.3'); attached = true; }
    catch (e) { /* 已被附加 */ }
    try {
      // 全选状态下插入 = 整体替换（天然支持重试，不会叠加文本）
      await wc.debugger.sendCommand('Input.insertText', { text });
    } finally {
      if (attached) { try { wc.debugger.detach(); } catch (e) { /* ignore */ } }
    }

    const landed = await wc.executeJavaScript(`(() => {
      const ta = document.querySelector('textarea');
      if (ta) return ta.value;
      const ce = document.querySelector('[contenteditable="true"]');
      if (ce) return ce.innerText || '';
      return '';
    })()`, false);
    const probe = text.replace(/\s+/g, '').slice(0, 12);
    if (probe && (landed || '').replace(/\s+/g, '').includes(probe)) {
      return { ok: true, method: 'cdp-insertText' };
    }
    return { ok: false, reason: 'not-landed' };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 80) };
  }
}

ipcMain.handle('broadcast', async (event, { text, tabIds, autoSend, images }) => {
  const results = [];
  for (const tabId of tabIds) {
    const view = views.get(tabId);
    if (!view) {
      results.push({ tabId, ok: false, error: 'view not found' });
      continue;
    }
    try {
      // 第零步：注入前提取基线。对比视图以"内容相对基线的增长"判定回答开始，
      // 若在注入后才取基线，秒回的服务（Kimi 约 2s）会把回答也纳入基线，
      // 导致卡片永远停在"等待响应"
      let baseline = '';
      try {
        const b = await view.webContents.executeJavaScript(`(${EXTRACT_RESPONSE_SCRIPT})()`, false);
        baseline = b && b.text ? b.text : '';
      } catch (e) { baseline = ''; }

      // 第一步：注入文本 —— 优先 CDP 可信注入（真实编辑管线），
      // 失败回退页面内脚本（SPA 未加载完成时重试）
      let injectResult = null;
      const cdpResult = await cdpInjectText(view, text);
      if (cdpResult.ok) {
        injectResult = { ok: true, method: cdpResult.method };
      } else {
        for (let attempt = 0; attempt < 4; attempt++) {
          injectResult = await view.webContents.executeJavaScript(
            `(${BROADCAST_INJECT_SCRIPT})(${JSON.stringify(text)})`
          );
          if (injectResult.ok) break;
          await new Promise(r => setTimeout(r, 1200));
        }
      }
      if (!injectResult || !injectResult.ok) {
        results.push({ tabId, ok: false, error: 'inject failed' });
        continue;
      }

      // 第二步：注入图片（如果有）
      let imageResult = null;
      if (images && images.length > 0) {
        await new Promise(r => setTimeout(r, 300));
        imageResult = await view.webContents.executeJavaScript(
          `(${IMAGE_INJECT_SCRIPT})(${JSON.stringify(images)})`
        );
      }

      // 第三步：如果开启自动发送，延迟后触发发送
      if (autoSend) {
        // 等待页面更新（React 等框架需要时间处理 input 事件）
        await new Promise(r => setTimeout(r, 500));
        const sendResult = await view.webContents.executeJavaScript(
          `(${AUTO_SEND_SCRIPT})(${JSON.stringify(text)})`
        );
        // 合成事件对校验可信输入的站点（豆包）无效，改用 OS 级真实键盘发送；
        // 已验证成功的发送（sent:true）不触发兜底，避免重复发送
        let finalSend = sendResult;
        if (sendResult && !sendResult.sent) {
          finalSend = await osKeyboardSend(view, text);
        }
        results.push({ tabId, ok: true, ...injectResult, imageResult, baseline, autoSend: finalSend });
      } else {
        results.push({ tabId, ok: true, ...injectResult, imageResult, baseline });
      }
    } catch (err) {
      results.push({ tabId, ok: false, error: err.message });
    }
  }
  return results;
});

ipcMain.handle('navigate', (event, { tabId, url }) => {
  const view = views.get(tabId);
  if (view) view.webContents.loadURL(url);
  return { ok: true };
});

ipcMain.handle('open-in-browser', () => { openExternal(); });

ipcMain.handle('get-view-info', (event, { tabId }) => {
  const view = views.get(tabId);
  if (!view) return null;
  return {
    url: view.webContents.getURL(),
    title: view.webContents.getTitle(),
    canGoBack: view.webContents.canGoBack(),
    canGoForward: view.webContents.canGoForward(),
  };
});

// 窗口控制（无边框窗口的最小化/最大化/关闭）
ipcMain.handle('win-minimize', () => mainWindow?.minimize());
ipcMain.handle('win-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    const b = mainWindow.getContentBounds();
    mainWindow.setContentBounds({ x: b.x, y: b.y, width: WIN_RESTORE_W, height: WIN_RESTORE_H });
    mainWindow.center();
  } else {
    mainWindow.maximize();
  }
});
ipcMain.handle('win-close', () => mainWindow?.close());
ipcMain.handle('win-is-maximized', () => mainWindow?.isMaximized() ?? false);

// ── 单实例锁：重复启动时聚焦已有窗口 ─────────────────────────────────────────
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ── 应用生命周期 ──────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // 任务栏身份：让任务栏/alt-tab 显示 AI Hub 而不是默认的 Electron
  app.setAppUserModelId('com.xpeng.aihub');
  createMainWindow();

  // 全局快捷键：缩放（优先级高于 BrowserView 的键盘捕获）
  globalShortcut.register('CommandOrControl+=', () => {
    const view = views.get(activeTabId);
    if (!view) return;
    const currentFactor = view.webContents.getZoomFactor();
    const newFactor = Math.min(1.8, Math.round((currentFactor + 0.1) * 10) / 10);
    view.webContents.setZoomFactor(newFactor);
    mainWindow.webContents.send('zoom-changed', { tabId: activeTabId, factor: newFactor });
  });

  globalShortcut.register('CommandOrControl+-', () => {
    const view = views.get(activeTabId);
    if (!view) return;
    const currentFactor = view.webContents.getZoomFactor();
    const newFactor = Math.max(0.2, Math.round((currentFactor - 0.1) * 10) / 10);
    view.webContents.setZoomFactor(newFactor);
    mainWindow.webContents.send('zoom-changed', { tabId: activeTabId, factor: newFactor });
  });

  globalShortcut.register('CommandOrControl+0', () => {
    const view = views.get(activeTabId);
    if (!view) return;
    view.webContents.setZoomFactor(1.0);
    mainWindow.webContents.send('zoom-changed', { tabId: activeTabId, factor: 1.0 });
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
