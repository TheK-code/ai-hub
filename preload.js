const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 获取所有 AI 服务列表（含配置）
  getServices: () => ipcRenderer.invoke('get-services'),

  // 更新服务配置（顺序、启用状态）
  updateServiceConfig: (data) => ipcRenderer.invoke('update-service-config', data),

  // 自定义服务：添加 / 删除
  addCustomService: (data) => ipcRenderer.invoke('add-custom-service', data),
  removeCustomService: (id) => ipcRenderer.invoke('remove-custom-service', { id }),

  // 服务列表变化（如自定义服务图标就绪）
  onServicesUpdated: (callback) => {
    ipcRenderer.on('services-updated', () => callback());
  },

  // 标签管理
  createTab: (serviceId) => ipcRenderer.invoke('create-tab', { serviceId }),
  activateTab: (tabId) => ipcRenderer.invoke('activate-tab', { tabId }),
  destroyTab: (tabId) => ipcRenderer.invoke('destroy-tab', { tabId }),

  // 缩放
  setZoom: (tabId, factor) => ipcRenderer.invoke('set-zoom', { tabId, factor }),
  getZoom: (tabId) => ipcRenderer.invoke('get-zoom', { tabId }),

  // 广播（支持 autoSend 和 images 参数）
  broadcast: (text, tabIds, autoSend, images) => ipcRenderer.invoke('broadcast', { text, tabIds, autoSend, images }),
  setBroadcastPanel: (expanded) => ipcRenderer.invoke('set-broadcast-panel', { expanded }),
  toggleBroadcastPanel: () => ipcRenderer.invoke('toggle-broadcast-panel'),
  setBroadcastHeight: (height) => ipcRenderer.invoke('set-broadcast-height', { height }),

  // 广播历史持久化
  loadHistory: () => ipcRenderer.invoke('load-history'),
  saveHistory: (data) => ipcRenderer.invoke('save-history', { data }),

  // 剪贴板读取（用于广播面板一键导入）
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),

  // 剪贴板写入（navigator.clipboard 无焦点时会失败，走主进程）
  writeClipboard: (text) => ipcRenderer.invoke('write-clipboard', { text }),

  // 显示/隐藏所有 BrowserView（弹窗遮挡场景）
  setViewsVisible: (visible) => ipcRenderer.invoke('set-views-visible', { visible }),

  // 提取页面回答（对比视图）
  extractResponse: (tabId) => ipcRenderer.invoke('extract-response', { tabId }),

  // 导航
  navigate: (tabId, url) => ipcRenderer.invoke('navigate', { tabId, url }),

  // 在系统默认浏览器中打开当前页面
  openInBrowser: () => ipcRenderer.invoke('open-in-browser'),
  getViewInfo: (tabId) => ipcRenderer.invoke('get-view-info', { tabId }),

  // 窗口控制
  winMinimize: () => ipcRenderer.invoke('win-minimize'),
  winMaximize: () => ipcRenderer.invoke('win-maximize'),
  winClose: () => ipcRenderer.invoke('win-close'),
  winIsMaximized: () => ipcRenderer.invoke('win-is-maximized'),

  // 最大化状态变化（renderer 用于切换 最大化/还原 图标）
  onWinMaxState: (callback) => {
    ipcRenderer.on('win-max-state', (event, maximized) => callback(maximized));
  },

  // 事件监听
  onViewLoading: (callback) => {
    ipcRenderer.on('view-loading', (event, data) => callback(data));
  },
  onZoomChanged: (callback) => {
    ipcRenderer.on('zoom-changed', (event, data) => callback(data));
  },
  onBroadcastPanelState: (callback) => {
    ipcRenderer.on('broadcast-panel-state', (event, data) => callback(data));
  },
});
