// ── State ─────────────────────────────────────────────────────────────────────
let services = [];          // 完整服务列表（含 enabled, faviconPath, order）
let tabs = [];              // { tabId, serviceId, name, color, loading }
let activeTabId = null;
let broadcastOpen = false;
let broadcastHeightCur = 280;  // 当前展开高度（可拖动调节，本地持久化）
let broadcastTargets = new Set();  // serviceIds（所有已启用的服务）
let autoSend = true;
let currentZoom = 1.0;
let broadcastImages = [];  // [{ dataUrl, name, mimeType }]
const MAX_IMAGES = 5;

// Drag & drop state
let dragSrcId = null;

// Prompt management
const BUILTIN_PROMPTS = [
  { id: 'translate', label: '翻译', text: '请将以下内容翻译成英文，保持原文格式和专业术语准确性：\n\n' },
  { id: 'summarize', label: '总结', text: '请对以下内容进行简洁总结，提取关键要点：\n\n' },
  { id: 'review',    label: '代码审查', text: '请审查以下代码，指出潜在问题、改进建议和最佳实践：\n\n' },
  { id: 'image',     label: '图片理解', text: '请分析这张图片的内容，描述你看到的细节和关键信息。' },
  { id: 'polish',    label: '润色', text: '请润色以下文本，使其更加流畅、专业，同时保持原意：\n\n' },
  { id: 'explain',   label: '解释', text: '请用通俗易懂的语言解释以下概念或问题：\n\n' },
];
let sendHistory = [];      // { text, timestamp }
const MAX_HISTORY = 50;

// DOM refs
const sidebar = document.getElementById('sidebar');
const webviewContainer = document.getElementById('webview-container');
const emptyState = document.getElementById('empty-state');
const broadcastPanel = document.getElementById('broadcast-panel');
const broadcastTextarea = document.getElementById('broadcast-textarea');
const broadcastTargetsEl = document.getElementById('broadcast-targets');
const broadcastToggleBtn = document.getElementById('broadcast-toggle-btn');
const quickPromptsEl = document.getElementById('quick-prompts');
const historyModal = document.getElementById('history-modal');
const historyList = document.getElementById('history-list');
const toastEl = document.getElementById('toast');
const appTitle = document.getElementById('app-title');
const zoomValueEl = document.getElementById('zoom-value');
const zoomSliderEl = document.getElementById('zoom-slider');
const zoomWrapEl = document.getElementById('zoom-slider-wrap');
const zoomStepOutEl = document.getElementById('zoom-step-out');
const zoomStepInEl = document.getElementById('zoom-step-in');
const openExternalBtn = document.getElementById('open-external');
const autoSendCb = document.getElementById('auto-send-cb');
const imagePreviewArea = document.getElementById('image-preview-area');
const imageFileInput = document.getElementById('image-file-input');
const clipboardImportWrap = document.getElementById('clipboard-import-wrap');
const clipboardImportBtn = document.getElementById('clipboard-import-btn');
const clipboardPreviewEl = document.getElementById('clipboard-preview');
const clipboardPreviewBody = document.getElementById('clipboard-preview-body');
const compareEl = document.getElementById('compare-view');
const compareGrid = document.getElementById('compare-grid');
const compareCountEl = document.getElementById('compare-count');
const comparePromptEl = document.getElementById('compare-prompt');
const maximizeBtn = document.getElementById('maximize-btn');

// ── Icon helper (fallback for services without favicon) ───────────────────────
function makeIconDataUri(name, color) {
  const ch = name.charAt(0);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36">'
    + '<rect width="36" height="36" rx="10" fill="' + color + '"/>'
    + '<text x="18" y="24" text-anchor="middle" fill="white" '
    + 'font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="600">'
    + ch + '</text></svg>';
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

function getServiceIcon(svc) {
  if (svc.faviconPath) {
    // file:// path → 需要在 Electron 中加载
    return 'file://' + svc.faviconPath.replace(/\\/g, '/');
  }
  return makeIconDataUri(svc.name, svc.color);
}

// ── 最大化/还原图标（跟随窗口状态切换，同 Qoder/VS Code）──────────────────────
const ICON_MAXIMIZE = '<svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="0.5" y="0.5" width="10" height="10" stroke="currentColor"/></svg>';
const ICON_RESTORE = '<svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="0.5" y="3.5" width="7" height="7" stroke="currentColor"/><path d="M3.5 3.5V0.5h7v7h-3" stroke="currentColor"/></svg>';
function applyMaxIcon(maximized) {
  maximizeBtn.innerHTML = maximized ? ICON_RESTORE : ICON_MAXIMIZE;
  maximizeBtn.title = maximized ? '还原' : '最大化';
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  services = await window.api.getServices();
  await loadHistoryFromStorage();
  loadLocalConfig();
  renderSidebar();
  // 自定义服务图标抓取完成后刷新侧边栏
  window.api.onServicesUpdated(async () => {
    services = await window.api.getServices();
    renderSidebar();
  });
  renderQuickPrompts();
  setupImageHandlers();
  setupClipboardImport();
  updateZoomDisplay();
  window.api.winIsMaximized().then(applyMaxIcon);
  window.api.onWinMaxState(applyMaxIcon);

  // Auto-send checkbox
  autoSendCb.checked = autoSend;
  autoSendCb.addEventListener('change', () => {
    autoSend = autoSendCb.checked;
    saveLocalConfig();
  });

  window.api.onViewLoading(({ tabId, loading, title, error }) => {
    const tab = tabs.find(t => t.tabId === tabId);
    if (!tab) return;
    tab.loading = loading;
    if (title) tab.name = title;
    if (error) tab.error = error;
    updateSidebarActive();
    updateTitle();
  });

  window.api.onZoomChanged(({ tabId, factor }) => {
    if (tabId === activeTabId) {
      currentZoom = factor;
      updateZoomDisplay();
      updateTitle();
    }
  });

  // 恢复上次打开的 AI 页面（监听已就绪，恢复过程的加载状态能正常显示）
  await restoreSession();
}

// ── Local config (auto-send, etc.) ────────────────────────────────────────────
function loadLocalConfig() {
  try {
    const saved = localStorage.getItem('ai-hub-local-config');
    if (saved) {
      const cfg = JSON.parse(saved);
      if (typeof cfg.autoSend === 'boolean') autoSend = cfg.autoSend;
      if (Number.isFinite(cfg.broadcastHeight) && cfg.broadcastHeight >= 120) {
        broadcastHeightCur = Math.round(cfg.broadcastHeight);
        // 面板收起时主进程仅记住高度；展开状态下同步面板样式
        window.api.setBroadcastHeight(broadcastHeightCur);
      }
    }
  } catch (e) { /* ignore */ }
}

function saveLocalConfig() {
  try {
    localStorage.setItem('ai-hub-local-config', JSON.stringify({ autoSend, broadcastHeight: broadcastHeightCur }));
  } catch (e) { /* ignore */ }
}

// ── 会话恢复：上次打开的 AI 页面 + 当前停留的页面 ──────────────────────────────
function persistSession() {
  try {
    const active = tabs.find(t => t.tabId === activeTabId);
    localStorage.setItem('ai-hub-session', JSON.stringify({
      serviceIds: tabs.map(t => t.serviceId),
      activeServiceId: active ? active.serviceId : null,
    }));
  } catch (e) { /* ignore */ }
}

async function restoreSession() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('ai-hub-session') || 'null'); } catch (e) { return; }
  if (!saved || !Array.isArray(saved.serviceIds) || saved.serviceIds.length === 0) return;
  for (const sid of saved.serviceIds) {
    if (!services.some(sv => sv.id === sid && sv.enabled)) continue;
    await openService(sid);
  }
  if (saved.activeServiceId) {
    const t = tabs.find(t => t.serviceId === saved.activeServiceId);
    if (t) await switchTab(t.tabId);
  }
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
function renderSidebar() {
  sidebar.innerHTML = '';

  // 分为启用和禁用两组
  const enabled = services.filter(s => s.enabled);
  const disabled = services.filter(s => !s.enabled);

  // 渲染启用的服务
  enabled.forEach(svc => {
    sidebar.appendChild(createServiceEl(svc));
  });

  // 分隔线（如果有禁用的）
  if (disabled.length > 0 && enabled.length > 0) {
    const sep = document.createElement('div');
    sep.className = 'sidebar-sep';
    sidebar.appendChild(sep);
  }

  // 渲染禁用的服务
  disabled.forEach(svc => {
    sidebar.appendChild(createServiceEl(svc));
  });

  // 添加自定义服务
  const addBtn = document.createElement('div');
  addBtn.className = 'service-item add-service';
  addBtn.title = '添加自定义 AI 服务';
  addBtn.innerHTML = '<div class="svc-icon">+</div>';
  addBtn.addEventListener('click', openServiceModal);
  sidebar.appendChild(addBtn);

  updateSidebarActive();
}

function createServiceEl(svc) {
  const el = document.createElement('div');
  el.className = 'service-item' + (svc.enabled ? '' : ' disabled');
  el.dataset.serviceId = svc.id;
  el.dataset.tooltip = svc.name;
  el.draggable = svc.enabled;

  const iconSrc = getServiceIcon(svc);
  el.innerHTML = `
    <div class="svc-icon">
      <img src="${iconSrc}" alt="${svc.name}" style="width:36px;height:36px;border-radius:10px;"
           onerror="this.src='${makeIconDataUri(svc.name, svc.color)}'">
    </div>
    <div class="active-dot"></div>
  `;

  // 点击：打开服务（如果启用）
  el.addEventListener('click', () => {
    if (!svc.enabled) {
      showToast('该服务已禁用，右键启用', 'error');
      return;
    }
    openService(svc.id);
  });

  // 右键：切换启用/禁用（自定义服务弹出菜单：启用/禁用、删除）
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (svc.custom) showServiceMenu(e.clientX, e.clientY, svc);
    else toggleServiceEnabled(svc.id);
  });

  // 拖拽（仅启用的服务）
  if (svc.enabled) {
    el.addEventListener('dragstart', (e) => {
      dragSrcId = svc.id;
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', svc.id);
    });

    el.addEventListener('dragend', () => {
      el.classList.remove('dragging');
      dragSrcId = null;
      clearDragIndicators();
    });

    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragSrcId && dragSrcId !== svc.id) {
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        clearDragIndicators();
        if (e.clientY < midY) {
          el.classList.add('drag-over');
        } else {
          el.classList.add('drag-over-below');
        }
      }
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over', 'drag-over-below');
    });

    el.addEventListener('drop', (e) => {
      e.preventDefault();
      clearDragIndicators();
      if (!dragSrcId || dragSrcId === svc.id) return;

      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const insertBefore = e.clientY < midY;

      reorderServices(dragSrcId, svc.id, insertBefore);
    });
  }

  return el;
}

function clearDragIndicators() {
  document.querySelectorAll('.drag-over, .drag-over-below').forEach(el => {
    el.classList.remove('drag-over', 'drag-over-below');
  });
}

function reorderServices(draggedId, targetId, insertBefore) {
  const enabledServices = services.filter(s => s.enabled);
  const enabledIds = enabledServices.map(s => s.id);

  // 移除 dragged
  const fromIdx = enabledIds.indexOf(draggedId);
  if (fromIdx === -1) return;
  enabledIds.splice(fromIdx, 1);

  // 找到 target 的位置
  let toIdx = enabledIds.indexOf(targetId);
  if (toIdx === -1) return;
  if (!insertBefore) toIdx += 1;

  // 插入
  enabledIds.splice(toIdx, 0, draggedId);

  // 构建新的完整顺序（启用的按新顺序，禁用的保持原位）
  const disabledIds = services.filter(s => !s.enabled).map(s => s.id);
  const newOrder = [...enabledIds, ...disabledIds];

  // 更新 services 数组
  const svcMap = {};
  services.forEach(s => { svcMap[s.id] = s; });
  services = newOrder.map(id => svcMap[id]).filter(Boolean);

  // 持久化
  window.api.updateServiceConfig({ order: newOrder });

  renderSidebar();
}

function toggleServiceEnabled(serviceId) {
  const svc = services.find(s => s.id === serviceId);
  if (!svc) return;
  svc.enabled = !svc.enabled;

  // 如果禁用时该服务有 tab，关闭 tab
  if (!svc.enabled) {
    const tab = tabs.find(t => t.serviceId === serviceId);
    if (tab) closeTab(tab.tabId);
  }

  // 持久化 enabled 状态
  const enabledMap = {};
  services.forEach(s => { enabledMap[s.id] = s.enabled; });
  window.api.updateServiceConfig({ enabled: enabledMap });

  renderSidebar();
}

// ── 自定义服务：添加/删除 ──────────────────────────────────────────────────────
const serviceModalEl = document.getElementById('service-modal');
const serviceNameEl = document.getElementById('service-name');
const serviceUrlEl = document.getElementById('service-url');
const serviceMenuEl = document.getElementById('service-menu');

function openServiceModal() {
  serviceNameEl.value = '';
  serviceUrlEl.value = '';
  serviceModalEl.classList.add('show');
  // BrowserView 会盖住弹窗，先隐藏
  window.api.setViewsVisible(false);
  serviceNameEl.focus();
}

function closeServiceModal() {
  serviceModalEl.classList.remove('show');
  window.api.setViewsVisible(true);
}

async function submitServiceModal() {
  const name = serviceNameEl.value.trim();
  const url = serviceUrlEl.value.trim();
  if (!name) return showToast('请输入服务名称', 'error');
  if (!url) return showToast('请输入网址', 'error');
  const result = await window.api.addCustomService({ name, url });
  if (!result || !result.ok) {
    showToast((result && result.error) || '添加失败', 'error');
    return;
  }
  services = await window.api.getServices();
  renderSidebar();
  closeServiceModal();
  showToast('已添加「' + name + '」');
}

function hideServiceMenu() {
  serviceMenuEl.classList.remove('show');
}

function showServiceMenu(x, y, svc) {
  serviceMenuEl.innerHTML = '';
  const toggleItem = document.createElement('div');
  toggleItem.className = 'sm-item';
  toggleItem.textContent = svc.enabled ? '禁用服务' : '启用服务';
  toggleItem.addEventListener('click', () => {
    hideServiceMenu();
    toggleServiceEnabled(svc.id);
  });
  const deleteItem = document.createElement('div');
  deleteItem.className = 'sm-item danger';
  deleteItem.textContent = '删除服务';
  deleteItem.addEventListener('click', () => {
    hideServiceMenu();
    deleteCustomService(svc);
  });
  serviceMenuEl.append(toggleItem, deleteItem);
  serviceMenuEl.classList.add('show');
  serviceMenuEl.style.left = Math.max(4, Math.min(x, window.innerWidth - 160)) + 'px';
  serviceMenuEl.style.top = Math.max(4, Math.min(y, window.innerHeight - 90)) + 'px';
}

async function deleteCustomService(svc) {
  const tab = tabs.find(t => t.serviceId === svc.id);
  if (tab) {
    // 关闭对应标签（会清理 BrowserView 和分区数据）
    await closeTab(tab.tabId);
  }
  await window.api.removeCustomService(svc.id);
  services = await window.api.getServices();
  renderSidebar();
  showToast('已删除「' + svc.name + '」');
}

serviceModalEl.addEventListener('click', (e) => {
  if (e.target === serviceModalEl) closeServiceModal();
});
document.getElementById('service-close').addEventListener('click', closeServiceModal);
document.getElementById('service-cancel').addEventListener('click', closeServiceModal);
document.getElementById('service-submit').addEventListener('click', submitServiceModal);
[serviceNameEl, serviceUrlEl].forEach(input => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitServiceModal();
    if (e.key === 'Escape') closeServiceModal();
  });
});
document.addEventListener('click', (e) => {
  if (!serviceMenuEl.contains(e.target)) hideServiceMenu();
});
window.addEventListener('blur', hideServiceMenu);

function updateSidebarActive() {
  document.querySelectorAll('.service-item').forEach(el => {
    const sid = el.dataset.serviceId;
    const hasTab = tabs.some(t => t.serviceId === sid);
    el.classList.toggle('has-tab', hasTab);
  });
}

// ── Open Service ──────────────────────────────────────────────────────────────
async function openService(serviceId) {
  if (compareState.open) closeCompareView();
  const svc = services.find(s => s.id === serviceId);
  if (!svc) return;

  const existing = tabs.find(t => t.serviceId === serviceId);
  if (existing) {
    await switchTab(existing.tabId);
    return;
  }

  const result = await window.api.createTab(serviceId);
  if (!result) return;

  const tab = {
    tabId: result.tabId,
    serviceId: result.serviceId,
    name: svc.name,
    color: svc.color,
    loading: true,
    error: null,
  };
  tabs.push(tab);
  activeTabId = tab.tabId;

  await window.api.activateTab(tab.tabId);

  // 获取初始缩放
  const zoomResult = await window.api.getZoom(tab.tabId);
  currentZoom = zoomResult.factor;
  updateZoomDisplay();

  emptyState.style.display = 'none';
  updateSidebarActive();
  renderBroadcastTargets();
  updateTitle();
  persistSession();
}

// ── Tab Management ────────────────────────────────────────────────────────────
async function switchTab(tabId) {
  activeTabId = tabId;
  await window.api.activateTab(tabId);

  // 获取缩放
  const zoomResult = await window.api.getZoom(tabId);
  currentZoom = zoomResult.factor;
  updateZoomDisplay();

  renderBroadcastTargets();
  updateTitle();
  persistSession();
}

async function closeTab(tabId) {
  // 对比视图中的卡片引用 tab，tab 销毁后先退出对比（快照保留，可随时返回）
  if (compareState.open && compareState.cards.some(c => c.tabId === tabId)) {
    closeCompareView();
  }
  await window.api.destroyTab(tabId);
  const tab = tabs.find(t => t.tabId === tabId);
  tabs = tabs.filter(t => t.tabId !== tabId);
  // 不从 broadcastTargets 移除，因为目标基于 serviceId 而非 tabId

  if (tabs.length === 0) {
    activeTabId = null;
    emptyState.style.display = 'flex';
    currentZoom = 1.0;
    updateZoomDisplay();
  } else if (activeTabId === tabId) {
    activeTabId = tabs[tabs.length - 1].tabId;
    await window.api.activateTab(activeTabId);
    const zoomResult = await window.api.getZoom(activeTabId);
    currentZoom = zoomResult.factor;
    updateZoomDisplay();
  }

  updateSidebarActive();
  renderBroadcastTargets();
  updateTitle();
  persistSession();
}

function updateTitle() {
  if (!activeTabId) {
    appTitle.textContent = 'AI Hub';
    return;
  }
  const tab = tabs.find(t => t.tabId === activeTabId);
  if (tab) {
    const zoomPct = Math.round(currentZoom * 100);
    appTitle.textContent = `${tab.name}  ·  ${zoomPct}%`;
  }
}

// ── Zoom Controls ─────────────────────────────────────────────────────────────
function updateZoomDisplay() {
  const pct = Math.round(currentZoom * 100);
  zoomValueEl.textContent = pct + '%';
  if (parseInt(zoomSliderEl.value, 10) !== pct) zoomSliderEl.value = pct;
  updateZoomEnabled();
}

function updateZoomEnabled() {
  const has = !!activeTabId;
  zoomSliderEl.disabled = !has;
  zoomStepOutEl.disabled = !has;
  zoomStepInEl.disabled = !has;
  zoomWrapEl.classList.toggle('disabled', !has);
  openExternalBtn.disabled = !has;
}

async function applyZoom(factor) {
  if (!activeTabId) return;
  await window.api.setZoom(activeTabId, factor);
  currentZoom = factor;
  updateZoomDisplay();
  updateTitle();
}

function zoomStep(delta) {
  const next = Math.min(1.8, Math.max(0.2, Math.round((currentZoom + delta) * 10) / 10));
  if (next !== currentZoom) applyZoom(next);
}

async function zoomReset() {
  await applyZoom(1.0);
}

zoomStepOutEl.addEventListener('click', () => zoomStep(-0.1));
zoomStepInEl.addEventListener('click', () => zoomStep(0.1));

zoomSliderEl.addEventListener('input', () => {
  const pct = parseInt(zoomSliderEl.value, 10);
  zoomValueEl.textContent = pct + '%';
  applyZoom(pct / 100);
});

zoomSliderEl.addEventListener('pointerdown', () => zoomWrapEl.classList.add('dragging'));
window.addEventListener('pointerup', () => zoomWrapEl.classList.remove('dragging'));

zoomSliderEl.addEventListener('dblclick', () => zoomReset());

openExternalBtn.addEventListener('click', () => {
  if (activeTabId) window.api.openInBrowser();
});

// ── Broadcast Panel ───────────────────────────────────────────────────────────
// 状态（开/关、高度）真身在主进程，renderer 收 broadcast-panel-state 事件后同步 UI
// 对比视图打开时也显示 Prompt 面板：把面板当前高度同步给 #compare-view 的 bottom
function syncCompareBottom() {
  const root = document.documentElement.style;
  if (broadcastOpen) root.setProperty('--broadcast-h', broadcastHeightCur + 'px');
  else root.removeProperty('--broadcast-h');
}

function applyBroadcastState(open, height) {
  const wasOpen = broadcastOpen;
  broadcastOpen = open;
  if (open && Number.isFinite(height)) broadcastHeightCur = height;
  broadcastPanel.classList.toggle('collapsed', !open);
  broadcastPanel.classList.toggle('expanded', open);
  broadcastPanel.style.height = open ? broadcastHeightCur + 'px' : '';
  broadcastToggleBtn.innerHTML = open ? '收起 &#x25BC;' : '展开 &#x25B2;';
  syncCompareBottom();
  if (open && !wasOpen) {
    // 初始目标 = 当前所有已打开（激活）的服务；没有打开的 tab 时全选已启用服务
    const openServiceIds = tabs.map(t => t.serviceId);
    if (openServiceIds.length > 0) {
      broadcastTargets = new Set(openServiceIds);
    } else {
      services.filter(s => s.enabled).forEach(s => broadcastTargets.add(s.id));
    }
    renderBroadcastTargets();
  }
}

function toggleBroadcast() {
  window.api.toggleBroadcastPanel();
}

window.api.onBroadcastPanelState(({ open, height }) => {
  applyBroadcastState(open, height);
  if (open) broadcastTextarea.focus();
});

// 拖动面板上边缘调节展开高度（实时同步主进程的 view bounds，松手后持久化）
const broadcastResizeHandle = document.getElementById('broadcast-resize-handle');
broadcastResizeHandle.addEventListener('pointerdown', (e) => {
  if (!broadcastOpen) return;
  e.preventDefault();
  try { broadcastResizeHandle.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件无活动指针 */ }
  broadcastPanel.classList.add('dragging');
  const startY = e.clientY;
  const startH = broadcastPanel.offsetHeight;
  const onMove = (ev) => {
    const maxH = Math.max(160, window.innerHeight - 140);  // 至少给内容区留 ~100px
    const h = Math.max(120, Math.min(maxH, Math.round(startH + (startY - ev.clientY))));
    broadcastHeightCur = h;
    broadcastPanel.style.height = h + 'px';
    syncCompareBottom();
    window.api.setBroadcastHeight(h);
  };
  const onUp = () => {
    broadcastPanel.classList.remove('dragging');
    broadcastResizeHandle.removeEventListener('pointermove', onMove);
    broadcastResizeHandle.removeEventListener('pointerup', onUp);
    broadcastResizeHandle.removeEventListener('pointercancel', onUp);
    saveLocalConfig();
  };
  broadcastResizeHandle.addEventListener('pointermove', onMove);
  broadcastResizeHandle.addEventListener('pointerup', onUp);
  broadcastResizeHandle.addEventListener('pointercancel', onUp);
});

function renderBroadcastTargets() {
  broadcastTargetsEl.innerHTML = '<span class="target-label">目标:</span>';
  const enabledServices = services.filter(s => s.enabled);

  if (enabledServices.length === 0) {
    broadcastTargetsEl.innerHTML += '<span style="font-size:11px;color:var(--text-muted);padding:2px 0;">暂无启用的服务</span>';
    return;
  }

  const allSelected = enabledServices.every(s => broadcastTargets.has(s.id));
  const selectAllChip = document.createElement('div');
  selectAllChip.className = 'target-chip' + (allSelected ? ' selected' : '');
  selectAllChip.textContent = allSelected ? '取消全选' : '全选';
  selectAllChip.addEventListener('click', () => {
    if (allSelected) broadcastTargets.clear();
    else enabledServices.forEach(s => broadcastTargets.add(s.id));
    renderBroadcastTargets();
  });
  broadcastTargetsEl.appendChild(selectAllChip);

  enabledServices.forEach(svc => {
    const iconSrc = getServiceIcon(svc);
    const chip = document.createElement('div');
    chip.className = 'target-chip' + (broadcastTargets.has(svc.id) ? ' selected' : '');
    chip.innerHTML = `<img src="${iconSrc}" style="width:12px;height:12px;border-radius:3px;"><span>${svc.name}</span>`;
    chip.addEventListener('click', () => {
      if (broadcastTargets.has(svc.id)) broadcastTargets.delete(svc.id);
      else broadcastTargets.add(svc.id);
      renderBroadcastTargets();
    });
    broadcastTargetsEl.appendChild(chip);
  });
}

async function sendBroadcast() {
  const wantCompare = pendingCompare;
  pendingCompare = false;
  const text = broadcastTextarea.value.trim();
  const hasImages = broadcastImages.length > 0;
  if (!text && !hasImages) { showToast('请输入 Prompt 内容或添加图片', 'error'); return; }

  const targetServiceIds = Array.from(broadcastTargets);
  if (targetServiceIds.length === 0) { showToast('请至少选择一个目标', 'error'); return; }

  // 对比模式必须有回答可提取，强制自动发送
  const autoSendNow = wantCompare || autoSendCb.checked;
  showToast(`正在准备 ${targetServiceIds.length} 个服务...`);

  // 确保所有目标服务都有打开的 tab
  const tabIdMap = {};  // serviceId -> tabId
  const newTabPromises = [];

  for (const serviceId of targetServiceIds) {
    const existing = tabs.find(t => t.serviceId === serviceId);
    if (existing) {
      tabIdMap[serviceId] = existing.tabId;
    } else {
      // 自动打开未开启的服务
      const promise = window.api.createTab(serviceId).then(result => {
        if (result) {
          const svc = services.find(s => s.id === serviceId);
          const tab = {
            tabId: result.tabId,
            serviceId: result.serviceId,
            name: svc ? svc.name : serviceId,
            color: svc ? svc.color : '#666',
            loading: true,
            error: null,
          };
          tabs.push(tab);
          tabIdMap[serviceId] = result.tabId;
          return result.tabId;
        }
        return null;
      });
      newTabPromises.push(promise);
    }
  }

  // 等待所有新 tab 创建完成
  if (newTabPromises.length > 0) {
    await Promise.all(newTabPromises);
    updateSidebarActive();
    updateTitle();
    persistSession();
  }

  // 等待新 tab 加载（最多等 10 秒）
  const newTabIds = Object.values(tabIdMap).filter(id => !tabs.find(t => t.tabId === id && !t.loading));
  if (newTabPromises.length > 0) {
    showToast(`等待 ${newTabPromises.length} 个服务加载...`);
    await new Promise(r => setTimeout(r, 2000));
  }

  // 收集所有 tabId
  const targetTabIds = Object.values(tabIdMap).filter(Boolean);
  if (targetTabIds.length === 0) { showToast('无法打开目标服务', 'error'); return; }

  // Save to history (text + images)
  addToHistory(text, hasImages ? [...broadcastImages] : []);

  // 准备图片数据
  const imagesPayload = hasImages ? broadcastImages.map(img => ({
    dataUrl: img.dataUrl,
    name: img.name,
    mimeType: img.mimeType,
  })) : undefined;

  try {
    const results = await window.api.broadcast(text, targetTabIds, autoSendNow, imagesPayload);
    const successCount = results.filter(r => r.ok).length;
    const failCount = results.length - successCount;
    if (failCount === 0) {
      if (autoSendNow) {
        showToast(`已发送到 ${successCount} 个服务`, 'success');
      } else {
        showToast(`已注入到 ${successCount} 个服务，请按 Enter 发送`, 'success');
      }
    } else {
      showToast(`${successCount} 成功，${failCount} 失败`, 'error');
    }
    if (wantCompare) {
      if (successCount > 0) {
        openCompareView(tabIdMap, results);
      } else {
        showToast('所有目标发送失败，无法进入对比视图', 'error');
      }
    }
  } catch (err) {
    showToast('广播失败: ' + err.message, 'error');
  }
}

function clearBroadcast() {
  broadcastTextarea.value = '';
  broadcastImages = [];
  renderImagePreviews();
  broadcastTextarea.focus();
}

// ── Quick Prompts ─────────────────────────────────────────────────────────────
function renderQuickPrompts() {
  quickPromptsEl.innerHTML = '<span class="qp-label">快捷:</span>';
  BUILTIN_PROMPTS.forEach(p => {
    const chip = document.createElement('div');
    chip.className = 'qp-chip';
    chip.textContent = p.label;
    chip.addEventListener('click', () => {
      broadcastTextarea.value = p.text;
      broadcastTextarea.focus();
      // Move cursor to end
      const len = broadcastTextarea.value.length;
      broadcastTextarea.setSelectionRange(len, len);
    });
    quickPromptsEl.appendChild(chip);
  });
}

// ── History Management ────────────────────────────────────────────────────────
async function loadHistoryFromStorage() {
  try {
    sendHistory = await window.api.loadHistory() || [];
  } catch (e) { sendHistory = []; }
}

async function saveHistoryToStorage() {
  try {
    await window.api.saveHistory(sendHistory);
  } catch (e) { /* ignore */ }
}

function addToHistory(text, images = []) {
  const entry = { text, timestamp: Date.now() };
  if (images.length > 0) {
    entry.images = images.map(img => ({
      dataUrl: img.dataUrl,
      name: img.name,
      mimeType: img.mimeType,
    }));
  }
  // Avoid duplicates at the top
  if (sendHistory.length > 0 && sendHistory[0].text === text &&
      sendHistory[0].images?.length === images.length) {
    sendHistory[0].timestamp = Date.now();
  } else {
    sendHistory.unshift(entry);
  }
  // Trim to max
  if (sendHistory.length > MAX_HISTORY) {
    sendHistory = sendHistory.slice(0, MAX_HISTORY);
  }
  saveHistoryToStorage();
}

function formatTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }) + ' ' +
         d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function openHistory() {
  historyModal.classList.add('show');
  // BrowserView 始终渲染在主窗口 DOM 之上，必须先隐藏才能完整显示弹窗
  window.api.setViewsVisible(false);
  renderHistoryList();
}

function closeHistory() {
  historyModal.classList.remove('show');
  window.api.setViewsVisible(true);
}

function renderHistoryList() {
  historyList.innerHTML = '';
  if (sendHistory.length === 0) {
    historyList.innerHTML = '<div id="history-empty">暂无历史记录</div>';
    return;
  }
  sendHistory.forEach((item, idx) => {
    const el = document.createElement('div');
    el.className = 'history-item';

    // 构建图片缩略图
    let imageThumbsHtml = '';
    if (item.images && item.images.length > 0) {
      imageThumbsHtml = '<div class="hi-images">' +
        item.images.map(img =>
          `<img src="${img.dataUrl}" class="hi-thumb" title="${escapeHtml(img.name)}">`
        ).join('') + '</div>';
    }

    el.innerHTML = `
      <div class="hi-text-wrap">
        <div class="hi-text">${escapeHtml(item.text)}</div>
        ${imageThumbsHtml}
      </div>
      <div class="hi-meta">
        <span class="hi-time">${formatTime(item.timestamp)}</span>
        <button class="hi-delete" title="删除">&#x2715;</button>
      </div>
    `;
    // Click to reuse
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('hi-delete')) return;
      broadcastTextarea.value = item.text || '';
      // 恢复图片
      if (item.images && item.images.length > 0) {
        broadcastImages = [...item.images];
        renderImagePreviews();
      }
      broadcastTextarea.focus();
      closeHistory();
      if (!broadcastOpen) toggleBroadcast();
    });
    // Delete button
    const delBtn = el.querySelector('.hi-delete');
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sendHistory.splice(idx, 1);
      saveHistoryToStorage();
      renderHistoryList();
    });
    historyList.appendChild(el);
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ── Image Input ───────────────────────────────────────────────────────────────
function setupImageHandlers() {
  // 粘贴图片
  broadcastTextarea.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        e.preventDefault();
        const file = items[i].getAsFile();
        if (file) addImageFromFile(file);
        return;
      }
    }
  });

  // 文件选择
  imageFileInput.addEventListener('change', () => {
    const files = imageFileInput.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      if (files[i].type.startsWith('image/')) {
        addImageFromFile(files[i]);
      }
    }
    imageFileInput.value = '';  // 重置，允许重复选择同一文件
  });
}

function addImageFromFile(file) {
  const reader = new FileReader();
  reader.onload = () => addImageFromDataUrl(
    reader.result, file.name || 'pasted-image.png', file.type || 'image/png'
  );
  reader.readAsDataURL(file);
}

function addImageFromDataUrl(dataUrl, name, mimeType) {
  if (broadcastImages.length >= MAX_IMAGES) {
    showToast(`最多添加 ${MAX_IMAGES} 张图片`, 'error');
    return;
  }
  broadcastImages.push({ dataUrl, name, mimeType: mimeType || 'image/png' });
  renderImagePreviews();
}

function removeImage(idx) {
  broadcastImages.splice(idx, 1);
  renderImagePreviews();
}

function renderImagePreviews() {
  if (!imagePreviewArea) return;
  imagePreviewArea.innerHTML = '';
  if (broadcastImages.length === 0) {
    imagePreviewArea.style.display = 'none';
    return;
  }
  imagePreviewArea.style.display = 'flex';
  broadcastImages.forEach((img, idx) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'img-preview';
    wrapper.innerHTML = `
      <img src="${img.dataUrl}" title="${escapeHtml(img.name)}">
      <button class="img-remove" title="移除">&#x2715;</button>
    `;
    wrapper.querySelector('.img-remove').addEventListener('click', () => removeImage(idx));
    imagePreviewArea.appendChild(wrapper);
  });
}

// ── Clipboard Import ──────────────────────────────────────────────────────────
let clipboardCache = null;  // { result, ts }
let clipboardHideTimer = null;
let clipboardHovering = false;

async function readClipboardContent() {
  if (clipboardCache && Date.now() - clipboardCache.ts < 600) return clipboardCache.result;
  const result = await window.api.readClipboard();
  clipboardCache = { result, ts: Date.now() };
  return result;
}

function positionClipboardPreview() {
  const rect = clipboardImportBtn.getBoundingClientRect();
  const pw = 260;
  let left = rect.left;
  if (left + pw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pw - 8);
  clipboardPreviewEl.style.left = left + 'px';
  clipboardPreviewEl.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
}

function renderClipboardPreview(result) {
  if (result.type === 'image') {
    clipboardPreviewBody.innerHTML = `<img src="${result.dataUrl}" alt="剪贴板图片">`;
  } else if (result.type === 'text' && result.text) {
    const t = result.text.length > 400 ? result.text.slice(0, 400) + '…' : result.text;
    clipboardPreviewBody.innerHTML = `<div class="cp-text">${escapeHtml(t)}</div>`;
  } else {
    clipboardPreviewBody.innerHTML = '<div class="cp-text" style="color:var(--text-muted);">（剪贴板为空或内容不可用）</div>';
  }
}

function setupClipboardImport() {
  clipboardImportBtn.addEventListener('mouseenter', async () => {
    clearTimeout(clipboardHideTimer);
    clipboardHovering = true;
    const result = await readClipboardContent();
    if (!clipboardHovering) return;  // 读取期间鼠标已移开
    renderClipboardPreview(result);
    positionClipboardPreview();
    clipboardPreviewEl.classList.add('show');
  });

  clipboardImportWrap.addEventListener('mouseleave', () => {
    clipboardHovering = false;
    clipboardHideTimer = setTimeout(() => clipboardPreviewEl.classList.remove('show'), 150);
  });
  clipboardPreviewEl.addEventListener('mouseenter', () => clearTimeout(clipboardHideTimer));

  clipboardImportBtn.addEventListener('click', async () => {
    clipboardCache = null;  // 点击时强制重新读取
    const result = await readClipboardContent();
    if (result.type === 'image') {
      addImageFromDataUrl(result.dataUrl, `clipboard-${Date.now()}.png`, 'image/png');
      showToast('已导入剪贴板图片', 'success');
    } else if (result.type === 'text' && result.text) {
      broadcastTextarea.value = broadcastTextarea.value
        ? broadcastTextarea.value + '\n' + result.text
        : result.text;
      showToast('已导入剪贴板文本', 'success');
      broadcastTextarea.focus();
    } else {
      showToast('剪贴板为空', 'error');
    }
    clipboardPreviewEl.classList.remove('show');
  });
}

// ── Compare View (平铺对比) ────────────────────────────────────────────────────
const COMPARE_POLL_MS = 2500;
const COMPARE_MAX_POLLS = 80;
let compareState = { open: false, cards: [], timer: null, polls: 0, prompt: '' };
let pendingCompare = false;
let compareReturn = null;  // "查看原页"时的快照，用于返回对比视图
const backToCompareBtn = document.getElementById('back-to-compare');

async function sendCompare() {
  pendingCompare = true;
  await sendBroadcast();
}

function updateBackToCompareBtn() {
  backToCompareBtn.classList.toggle('show', !!compareReturn);
}

function openCompareView(tabIdMap, results = null) {
  if (compareState.open) closeCompareView();
  // 新对比开始：旧快照作废，返回按钮在对比视图打开期间隐藏
  compareReturn = null;
  updateBackToCompareBtn();
  compareState.open = true;
  compareState.prompt = broadcastTextarea.value.trim();
  compareState.cards = Object.entries(tabIdMap).map(([serviceId, tabId]) => {
    const svc = services.find(s => s.id === serviceId);
    const res = results ? results.find(r => r.tabId === tabId) : null;
    let status = 'waiting', error = null;
    if (res && !res.ok) {
      status = 'error';
      error = res.error === 'inject failed'
        ? '注入失败（页面未就绪或需登录）'
        : (res.error || '发送失败');
    } else if (res && res.autoSend && res.autoSend.sent === false) {
      status = 'error';
      error = '自动发送失败，请到原页手动发送';
    }
    return {
      serviceId, tabId,
      name: svc ? svc.name : serviceId,
      iconSrc: svc ? getServiceIcon(svc) : '',
      // 基线由主进程在注入前提取（秒回服务的回答不会被误纳入基线）；
      // 旧路径（无结果）回退到打开时提取
      text: '',
      baseline: res && typeof res.baseline === 'string' ? res.baseline : null,
      stableCount: 0, status, error,
    };
  });
  compareEl.classList.add('show');
  // BrowserView 在 DOM 之上，对比视图打开时必须隐藏全部 view
  window.api.setViewsVisible(false);
  renderCompareCards();
  // 基线提取（仅广播结果未提供基线的卡片，如"刷新"重新进入对比视图）
  compareState.cards.forEach(c => { if (c.baseline === null && c.status !== 'error') refreshCompareCard(c, true); });
  startComparePolling();
}

async function refreshCompareCard(card, isBaseline = false) {
  try {
    const r = await window.api.extractResponse(card.tabId);
    if (!r.ok) {
      if (!isBaseline) { card.error = r.error || '提取失败'; card.status = 'error'; }
      return;
    }
    const t = r.text || '';
    if (isBaseline) { card.baseline = t; return; }
    if (t && t !== card.baseline) {
      if (t.length >= card.text.length) {
        if (t === card.text) {
          card.stableCount++;
          if (card.stableCount >= 2) card.status = 'done';
        } else {
          card.text = t;
          card.stableCount = 0;
          card.status = 'streaming';
        }
      } else {
        // 提取结果变短：站点流式结束后重渲染/提取元素跳变（豆包二次跳变），
        // 保留已获取的最长内容，视为趋于稳定
        card.stableCount++;
        if (card.stableCount >= 2) card.status = 'done';
      }
    }
  } catch (e) {
    if (!isBaseline) { card.error = e.message; card.status = 'error'; }
  }
}

function startComparePolling() {
  stopComparePolling();
  compareState.polls = 0;
  compareState.timer = setInterval(async () => {
    compareState.polls++;
    const pending = compareState.cards.filter(c => c.status !== 'done' && c.status !== 'error');
    if (pending.length === 0 || compareState.polls > COMPARE_MAX_POLLS) {
      compareState.cards.forEach(c => {
        if (c.status === 'streaming' && c.text) c.status = 'done';
        else if (c.status === 'waiting' && compareState.polls > COMPARE_MAX_POLLS) {
          c.status = 'error';
          c.error = '超时未检测到回答';
        }
      });
      stopComparePolling();
      renderCompareCards();
      return;
    }
    await Promise.all(pending.map(c => refreshCompareCard(c)));
    renderCompareCards();
  }, COMPARE_POLL_MS);
}

function stopComparePolling() {
  if (compareState.timer) { clearInterval(compareState.timer); compareState.timer = null; }
}

async function refreshAllCompare() {
  const active = compareState.cards.filter(c => !c.error);
  active.forEach(c => { c.stableCount = 0; c.status = c.text ? 'streaming' : 'waiting'; });
  await Promise.all(active.map(c => refreshCompareCard(c)));
  renderCompareCards();
  startComparePolling();
}

async function refreshOneCompare(idx) {
  const card = compareState.cards[idx];
  if (!card || card.error) return;
  card.stableCount = 0;
  card.status = 'streaming';
  await refreshCompareCard(card);
  renderCompareCards();
}

function viewCompareCard(idx) {
  const card = compareState.cards[idx];
  if (!card) return;
  // 关闭对比视图（内部会快照，标题栏"返回对比"按钮保持可见）
  closeCompareView();
  const tab = tabs.find(t => t.tabId === card.tabId);
  if (tab) switchTab(tab.tabId);
}

function returnToCompare() {
  if (!compareReturn) return;
  // 过滤已关闭的 tab 对应卡片
  const cards = compareReturn.cards.filter(c => tabs.some(t => t.tabId === c.tabId));
  if (cards.length === 0) {
    compareReturn = null;
    updateBackToCompareBtn();
    showToast('对比的服务已全部关闭', 'error');
    return;
  }
  compareState.open = true;
  compareState.cards = cards;
  compareState.prompt = compareReturn.prompt;
  compareReturn = null;
  updateBackToCompareBtn();
  compareEl.classList.add('show');
  window.api.setViewsVisible(false);
  renderCompareCards();
  refreshAllCompare();
}

function closeCompareView() {
  if (!compareState.open) return;
  compareState.open = false;
  stopComparePolling();
  compareEl.classList.remove('show');
  // 快照当前对比状态：标题栏"返回对比"按钮全局常驻，
  // 无论从哪条路径退出（退出按钮/Esc/查看原页），都能随时回到最近一次对比
  compareReturn = { cards: compareState.cards, prompt: compareState.prompt };
  updateBackToCompareBtn();
  window.api.setViewsVisible(true);
}

function copyCompareText(idx) {
  const card = compareState.cards[idx];
  if (!card || !card.text) return;
  window.api.writeClipboard(card.text)
    .then(r => showToast(r && r.ok ? '已复制回答' : '复制失败', r && r.ok ? 'success' : 'error'))
    .catch(() => showToast('复制失败', 'error'));
}

// ── 汇总分析（对比视图）────────────────────────────────────────────────────────
const summaryModal = document.getElementById('summary-modal');
const summaryTextarea = document.getElementById('summary-textarea');
const summaryTargetsEl = document.getElementById('summary-targets');
let summarySelectedService = null;

function buildCompareSummaryPrompt() {
  const cards = compareState.cards.filter(c => c.text && c.text.trim());
  if (cards.length === 0) return null;
  const MAX_PER = 4000;  // 单卡片截断上限，避免汇总提示词超出各AI输入框限制
  const parts = [];
  parts.push('请对比分析以下 ' + cards.length + ' 个AI助手对同一问题的回答：评估各回答在准确性、完整性、结构清晰度上的差异，指出各自独特的观点与不足之处，最后综合所有回答的要点，给出你认为最优的综合结论。');
  if (compareState.prompt) {
    parts.push('【原始问题】\n' + compareState.prompt);
  }
  cards.forEach((c, i) => {
    let t = c.text.trim();
    if (t.length > MAX_PER) t = t.slice(0, MAX_PER) + '\n…（内容过长已截断）';
    parts.push('【回答' + (i + 1) + '：' + c.name + '】\n' + t);
  });
  return parts.join('\n\n');
}

function openSummaryModal() {
  const prompt = buildCompareSummaryPrompt();
  if (!prompt) { showToast('暂无可汇总的回答内容', 'error'); return; }
  summaryTextarea.value = prompt;
  // 默认选中不在本次对比中的已启用服务（避免AI分析自己的回答），无则第一个
  const comparedIds = new Set(compareState.cards.map(c => c.serviceId));
  const enabled = services.filter(s => s.enabled);
  const preferred = enabled.find(s => !comparedIds.has(s.id)) || enabled[0];
  summarySelectedService = preferred ? preferred.id : null;
  renderSummaryTargets();
  summaryModal.classList.add('show');
}

function renderSummaryTargets() {
  summaryTargetsEl.innerHTML = '';
  services.filter(s => s.enabled).forEach(svc => {
    const chip = document.createElement('div');
    chip.className = 'target-chip' + (summarySelectedService === svc.id ? ' selected' : '');
    chip.innerHTML = `<img src="${getServiceIcon(svc)}" style="width:12px;height:12px;border-radius:3px;"><span>${svc.name}</span>`;
    chip.addEventListener('click', () => {
      summarySelectedService = summarySelectedService === svc.id ? null : svc.id;
      renderSummaryTargets();
    });
    summaryTargetsEl.appendChild(chip);
  });
}

function closeSummaryModal() {
  summaryModal.classList.remove('show');
}

function copySummaryPrompt() {
  const text = summaryTextarea.value.trim();
  if (!text) { showToast('汇总内容为空', 'error'); return; }
  window.api.writeClipboard(text)
    .then(r => showToast(r && r.ok ? '已复制汇总内容到剪贴板' : '复制失败', r && r.ok ? 'success' : 'error'))
    .catch(() => showToast('复制失败', 'error'));
}

async function sendSummaryToAi() {
  const text = summaryTextarea.value.trim();
  if (!text) { showToast('汇总内容为空', 'error'); return; }
  if (!summarySelectedService) { showToast('请选择一个目标AI', 'error'); return; }
  const svc = services.find(s => s.id === summarySelectedService);
  if (!svc) { showToast('目标AI不可用', 'error'); return; }
  closeSummaryModal();
  showToast('正在发送到 ' + svc.name + ' ...');

  try {
    // 确保目标服务有已打开的 tab（与广播面板相同的新建逻辑）
    let tabId;
    const existing = tabs.find(t => t.serviceId === svc.id);
    if (existing) {
      tabId = existing.tabId;
    } else {
      const result = await window.api.createTab(svc.id);
      if (!result) { showToast('无法打开 ' + svc.name, 'error'); return; }
      tabs.push({
        tabId: result.tabId, serviceId: svc.id, name: svc.name,
        color: svc.color, loading: true, error: null,
      });
      tabId = result.tabId;
      updateSidebarActive();
      updateTitle();
      await new Promise(r => setTimeout(r, 4000));  // 等新 tab 初载
    }

    // 先退对比（快照保留，"返回对比"按钮可随时回来）并切到目标 tab，
    // 让注入与发送在可见页面上进行
    closeCompareView();
    await switchTab(tabId);

    const results = await window.api.broadcast(text, [tabId], true, undefined);
    const ok = results[0] && results[0].ok;
    if (ok) {
      showToast('已发送到 ' + svc.name + ' 分析，可点标题栏"返回对比"回来', 'success');
    } else {
      showToast('发送到 ' + svc.name + ' 失败', 'error');
    }
  } catch (err) {
    showToast('发送失败: ' + err.message, 'error');
  }
}

function formatCompareText(raw) {
  const codeBlocks = [];
  let html = raw
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/```([a-zA-Z0-9+#.-]*)\n?([\s\S]*?)```/g, (m, lang, code) => {
      codeBlocks.push({ lang, code: code.replace(/\n+$/, '') });
      return '\x00CB' + (codeBlocks.length - 1) + '\x00';
    });
  html = html.replace(/`([^`\n]+)`/g, '<code class="cc-inline">$1</code>');
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // 表格行（| a | b |），分隔行跳过
  html = html.replace(/^\|(.+)\|$/gm, (m, cells) => {
    if (/^[\s|:-]+$/.test(cells)) return '';
    const tds = cells.split('|').map(c => c.trim());
    return '<div class="cc-trow">' + tds.map(t => '<span class="cc-td">' + t + '</span>').join('') + '</div>';
  });
  // 引用块（> 已被转义为 &gt;）
  html = html.replace(/^&gt; ?(.+)$/gm, '<div class="cc-quote">$1</div>');
  html = html.replace(/^#{4} (.+)$/gm, '<div class="cc-h4">$1</div>');
  html = html.replace(/^#{3} (.+)$/gm, '<div class="cc-h3">$1</div>');
  html = html.replace(/^#{2} (.+)$/gm, '<div class="cc-h2">$1</div>');
  html = html.replace(/^#{1} (.+)$/gm, '<div class="cc-h1">$1</div>');
  html = html.replace(/^(?:---+|\*\*\*+)$/gm, '<div class="cc-hr"></div>');
  // 列表：嵌套（缩进）优先，再普通/有序
  html = html.replace(/^( {2,})[-•*] (.+)$/gm, (m, ind, text) =>
    '<div class="cc-li cc-li-sub"><span class="cc-bullet">•</span><span>' + text + '</span></div>');
  html = html.replace(/^[-•*] (.+)$/gm, '<div class="cc-li"><span class="cc-bullet">•</span><span>$1</span></div>');
  html = html.replace(/^(\d{1,3})[.、] (.+)$/gm, '<div class="cc-li"><span class="cc-bullet">$1.</span><span>$2</span></div>');
  // 斜体（内容不以空格开头/结尾，避免误伤 "2 * 3 * 4" 之类算式）
  html = html.replace(/(^|[^*\w])\*([^*\n]*[^\s*])\*(?!\w)/g, '$1<em>$2</em>');
  html = html.replace(/\n{2,}/g, '<div class="cc-gap"></div>');
  html = html.replace(/\n/g, '<br>');
  html = html.replace(/\x00CB(\d+)\x00/g, (m, i) => {
    const b = codeBlocks[+i];
    return '<pre class="cc-code">' + (b.lang ? '<div class="cc-code-lang">' + escapeHtml(b.lang) + '</div>' : '') +
      '<code>' + b.code + '</code></pre>';
  });
  return html;
}

function renderCompareCards() {
  compareCountEl.textContent = compareState.cards.length;
  const p = compareState.prompt || '';
  comparePromptEl.textContent = p.length > 120 ? p.slice(0, 120) + '…' : p;
  // 保留各卡片滚动位置（生成中的卡片自动滚到底部）
  const scrollPos = [];
  compareGrid.querySelectorAll('.compare-card .cc-body').forEach(b => scrollPos.push(b.scrollTop));
  compareGrid.innerHTML = '';
  const statusLabels = { waiting: '等待响应', streaming: '生成中', done: '已完成', error: '异常' };
  compareState.cards.forEach((card, idx) => {
    const el = document.createElement('div');
    el.className = 'compare-card';
    let bodyContent;
    if (card.error) {
      bodyContent = `<div class="cc-empty">${escapeHtml(card.error)}<br>可点击"查看原页"直接浏览</div>`;
    } else if (card.text) {
      bodyContent = formatCompareText(card.text);
    } else {
      bodyContent = '<div class="cc-empty">等待响应…</div>';
    }
    const chars = card.text
      ? (card.text.length > 999 ? (card.text.length / 1000).toFixed(1) + 'k 字' : card.text.length + ' 字')
      : '';
    el.innerHTML = `
      <div class="cc-header">
        <img src="${card.iconSrc}" class="cc-icon" onerror="this.style.display='none'">
        <span class="cc-name">${escapeHtml(card.name)}</span>
        ${chars ? `<span class="cc-chars">${chars}</span>` : ''}
        <span class="cc-status ${card.status}">${statusLabels[card.status]}</span>
      </div>
      <div class="cc-body">${bodyContent}</div>
      <div class="cc-footer">
        <button class="cc-btn" onclick="copyCompareText(${idx})">复制</button>
        <button class="cc-btn" onclick="refreshOneCompare(${idx})">刷新</button>
        <button class="cc-btn" onclick="viewCompareCard(${idx})">查看原页</button>
      </div>
    `;
    compareGrid.appendChild(el);
    const body = el.querySelector('.cc-body');
    if (scrollPos[idx] !== undefined) {
      body.scrollTop = (card.status === 'streaming') ? body.scrollHeight : scrollPos[idx];
    }
  });
}

// ── Toast ─────────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(message, type = '') {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.className = 'show' + (type ? ' ' + type : '');
  toastTimer = setTimeout(() => { toastEl.className = ''; }, 3000);
}

// ── Keyboard Shortcuts ────────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  // Ctrl+Enter: send broadcast
  if (e.ctrlKey && e.key === 'Enter') {
    e.preventDefault();
    if (broadcastOpen) sendBroadcast();
  }
  // Ctrl+T: toggle broadcast
  if (e.ctrlKey && !e.shiftKey && (e.key === 't' || e.key === 'T')) {
    e.preventDefault();
    toggleBroadcast();
  }
  // Ctrl+W: close tab
  if (e.ctrlKey && e.key === 'w') {
    e.preventDefault();
    if (activeTabId) closeTab(activeTabId);
  }
  // Ctrl+Tab / Ctrl+Shift+Tab: switch tab
  if (e.ctrlKey && e.key === 'Tab') {
    e.preventDefault();
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex(t => t.tabId === activeTabId);
    let newIdx;
    if (e.shiftKey) newIdx = (idx - 1 + tabs.length) % tabs.length;
    else newIdx = (idx + 1) % tabs.length;
    switchTab(tabs[newIdx].tabId);
  }
  // Ctrl+1~9: switch to Nth tab
  if (e.ctrlKey && e.key >= '1' && e.key <= '9') {
    e.preventDefault();
    const idx = parseInt(e.key) - 1;
    if (idx < tabs.length) switchTab(tabs[idx].tabId);
  }
  // Escape: close summary modal / compare view / history modal
  if (e.key === 'Escape') {
    if (summaryModal.classList.contains('show')) {
      closeSummaryModal();
    } else if (compareEl.classList.contains('show')) {
      closeCompareView();
    } else if (historyModal.classList.contains('show')) {
      closeHistory();
    }
  }
});

// Close modal on backdrop click
historyModal.addEventListener('click', (e) => {
  if (e.target === historyModal) closeHistory();
});
summaryModal.addEventListener('click', (e) => {
  if (e.target === summaryModal) closeSummaryModal();
});

// ── Start ─────────────────────────────────────────────────────────────────────
init();
