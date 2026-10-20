"""
AI Hub — 多服务 AI 聊天调度台
基于 pywebview，Python 一键运行，无需 Node.js
"""

import webview
import json
import time
import threading
import subprocess
import sys
import os

# ── 自动安装 pywebview ────────────────────────────────────────────────────────
try:
    import webview
except ImportError:
    print("正在安装 pywebview ...")
    subprocess.check_call(
        [sys.executable, "-m", "pip", "install", "pywebview", "-q",
         "-i", "https://mirrors.aliyun.com/pypi/simple/"],
        stdout=subprocess.DEVNULL,
    )
    import webview


# ── AI 服务列表 ───────────────────────────────────────────────────────────────
SERVICES = [
    {"id": "chatgpt",  "name": "ChatGPT",    "url": "https://chatgpt.com",         "icon": "🤖", "color": "#10a37f"},
    {"id": "claude",   "name": "Claude",     "url": "https://claude.ai",           "icon": "🟠", "color": "#cc785c"},
    {"id": "gemini",   "name": "Gemini",     "url": "https://gemini.google.com",   "icon": "💎", "color": "#4285f4"},
    {"id": "doubao",   "name": "豆包",       "url": "https://www.doubao.com",      "icon": "🫘", "color": "#00d4aa"},
    {"id": "kimi",     "name": "Kimi",       "url": "https://kimi.moonshot.cn",    "icon": "🌙", "color": "#555"},
    {"id": "tongyi",   "name": "通义千问",   "url": "https://tongyi.aliyun.com",   "icon": "🔮", "color": "#615ced"},
    {"id": "wenxin",   "name": "文心一言",   "url": "https://yiyan.baidu.com",     "icon": "💬", "color": "#2932e1"},
    {"id": "zhipu",    "name": "智谱清言",   "url": "https://chatglm.cn",          "icon": "🧠", "color": "#4338ca"},
    {"id": "deepseek", "name": "DeepSeek",   "url": "https://chat.deepseek.com",   "icon": "🔍", "color": "#1a56db"},
    {"id": "poe",      "name": "Poe",        "url": "https://poe.com",             "icon": "⚡", "color": "#5a47e0"},
    {"id": "grok",     "name": "Grok",       "url": "https://grok.com",            "icon": "🚀", "color": "#1d9bf0"},
    {"id": "copilot",  "name": "Copilot",    "url": "https://copilot.microsoft.com","icon": "🪟", "color": "#0078d4"},
]


# ── 注入到每个服务页面的 JS 脚本 ───────────────────────────────────────────────
# 作用：在页面 DOM 中插入侧边栏 + 底部广播面板，并把页面内容右移 / 上缩
INJECT_JS = r"""
(servicesJson, currentId, tabsJson) => {
    // ── 清理旧注入 ──
    document.querySelectorAll('#aihub-sidebar,#aihub-bcast,#aihub-toast').forEach(e=>e.remove());
    const oldStyle = document.getElementById('aihub-page-style');
    if (oldStyle) oldStyle.remove();

    const services = JSON.parse(servicesJson);
    const tabs     = JSON.parse(tabsJson);

    // ── 页面内容让位 ──
    const ps = document.createElement('style');
    ps.id = 'aihub-page-style';
    ps.textContent = `
        html { margin-left: 60px !important; }
        body { margin-left: 0 !important; padding-bottom: 130px !important; }
    `;
    document.head.appendChild(ps);

    // ── 侧边栏 ──
    const sidebar = document.createElement('div');
    sidebar.id = 'aihub-sidebar';
    sidebar.innerHTML = `
        <style>
        #aihub-sidebar{
            position:fixed; left:0; top:0; bottom:0; width:60px;
            background:#1e1e1e; z-index:2147483647;
            display:flex; flex-direction:column; align-items:center;
            padding:8px 0; overflow-y:auto;
            font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;
            border-right:1px solid #333;
        }
        #aihub-sidebar::-webkit-scrollbar{width:2px}
        #aihub-sidebar::-webkit-scrollbar-thumb{background:#555;border-radius:2px}
        .ah-svc{
            display:flex; flex-direction:column; align-items:center;
            padding:8px 2px; cursor:pointer; width:56px;
            border-radius:6px; margin:1px 0; transition:background .15s;
        }
        .ah-svc:hover{background:#333}
        .ah-svc.active{background:#094771}
        .ah-svc .ah-icon{font-size:20px; line-height:1}
        .ah-svc .ah-name{font-size:9px; color:#999; margin-top:2px;
            white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:52px; text-align:center}
        .ah-svc.active .ah-name{color:#fff}
        .ah-svc .ah-dot{width:5px;height:5px;border-radius:50%;background:#0078d4;
            position:absolute;top:4px;right:4px;display:none}
        .ah-svc.open .ah-dot{display:block}
        .ah-svc{position:relative}
        #aihub-bcast{
            position:fixed; left:0; right:0; bottom:0; height:120px;
            background:#252526; z-index:2147483647;
            border-top:1px solid #444; display:flex; align-items:center;
            padding:8px 16px; gap:10px;
            font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;
        }
        #aihub-bcast textarea{
            flex:1; background:#1e1e1e; border:1px solid #444; border-radius:6px;
            color:#ccc; padding:8px 10px; font-size:13px; font-family:inherit;
            resize:none; outline:none; height:80px;
        }
        #aihub-bcast textarea:focus{border-color:#0078d4}
        #aihub-bcast textarea::placeholder{color:#666}
        .ah-btn{
            padding:8px 14px; border:none; border-radius:6px; cursor:pointer;
            font-size:12px; font-weight:500; transition:all .15s;
        }
        .ah-btn-p{background:#0078d4;color:#fff}
        .ah-btn-p:hover{background:#1a8cff}
        .ah-btn-s{background:#333;color:#999;border:1px solid #555}
        .ah-btn-s:hover{background:#444;color:#fff}
        #aihub-toast{
            position:fixed; bottom:140px; right:20px; z-index:2147483647;
            background:#333; color:#ccc; padding:8px 16px; border-radius:6px;
            font-size:12px; opacity:0; transition:opacity .3s; pointer-events:none;
            font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;
        }
        #aihub-toast.show{opacity:1}
        </style>
    `;

    // 渲染服务图标
    services.forEach(svc => {
        const d = document.createElement('div');
        const isActive = svc.id === currentId;
        const isOpen   = tabs.some(t => t.serviceId === svc.id);
        d.className = 'ah-svc' + (isActive ? ' active' : '') + (isOpen ? ' open' : '');
        d.innerHTML = `<div class="ah-dot"></div><div class="ah-icon">${svc.icon}</div><div class="ah-name">${svc.name}</div>`;
        d.addEventListener('click', () => {
            try { pywebview.api.open_service(svc.id); } catch(e) { console.log('pywebview api error', e); }
        });
        sidebar.appendChild(d);
    });

    // 底部留白 — 缩放提示
    const zoomHint = document.createElement('div');
    zoomHint.style.cssText = 'margin-top:auto;padding:6px;color:#555;font-size:9px;text-align:center;';
    zoomHint.textContent = 'Ctrl+滚轮缩放';
    sidebar.appendChild(zoomHint);

    document.body.appendChild(sidebar);

    // ── 广播面板 ──
    const bcast = document.createElement('div');
    bcast.id = 'aihub-bcast';
    bcast.innerHTML = `
        <textarea id="ah-ta" placeholder="输入 Prompt，点发送注入到已打开的 AI 服务…"></textarea>
        <div style="display:flex;flex-direction:column;gap:6px;">
            <button class="ah-btn ah-btn-p" id="ah-send">发送全部</button>
            <button class="ah-btn ah-btn-s" id="ah-clear">清空</button>
        </div>
    `;
    document.body.appendChild(bcast);

    document.getElementById('ah-send').addEventListener('click', () => {
        const text = document.getElementById('ah-ta').value.trim();
        if (!text) return;
        try { pywebview.api.broadcast(text); } catch(e) {}
    });
    document.getElementById('ah-clear').addEventListener('click', () => {
        document.getElementById('ah-ta').value = '';
    });

    // Ctrl+Enter 快捷发送
    document.addEventListener('keydown', e => {
        if (e.ctrlKey && e.key === 'Enter') {
            const ta = document.getElementById('ah-ta');
            if (ta && document.activeElement === ta) {
                e.preventDefault();
                document.getElementById('ah-send').click();
            }
        }
    });

    // ── Toast ──
    const toast = document.createElement('div');
    toast.id = 'aihub-toast';
    document.body.appendChild(toast);

    // 暴露 toast 给 Python 调用
    window.__ah_toast = function(msg) {
        toast.textContent = msg;
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 3000);
    };

    return true;
}
"""

# ── 广播注入脚本 — 把文本写入页面输入框 ──────────────────────────────────────
BROADCAST_INJECT_JS = r"""
(text) => {
    // 策略 1: textarea
    const ta = document.querySelector('textarea');
    if (ta) {
        const setter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype, 'value'
        ).set;
        setter.call(ta, text);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        return true;
    }
    // 策略 2: contenteditable
    const ce = document.querySelector('[contenteditable="true"]');
    if (ce) {
        ce.textContent = text;
        ce.dispatchEvent(new Event('input', { bubbles: true }));
        ce.focus();
        return true;
    }
    // 策略 3: role=textbox
    const rt = document.querySelector('[role="textbox"]');
    if (rt) {
        rt.textContent = text;
        rt.dispatchEvent(new Event('input', { bubbles: true }));
        rt.focus();
        return true;
    }
    return false;
}
"""


# ── Python API（供注入 JS 回调） ─────────────────────────────────────────────
class Api:
    def __init__(self, window):
        self.window = window
        self.current_service = None
        self.tabs = []            # [{"tabId", "serviceId"}]
        self.tab_counter = 0
        self._navigating = False  # 防止 loaded 事件重复注入
        self._zoom = 1.0

    # ── 打开 / 切换服务 ──
    def open_service(self, service_id):
        svc = self._find_service(service_id)
        if not svc:
            return

        # 如果已经打开过，只切换
        existing = next((t for t in self.tabs if t["serviceId"] == service_id), None)
        if not existing:
            self.tab_counter += 1
            self.tabs.append({"tabId": self.tab_counter, "serviceId": service_id})

        self.current_service = svc
        self._navigating = True
        self.window.load_url(svc["url"])

    # ── 关闭标签 ──
    def close_tab(self, service_id):
        self.tabs = [t for t in self.tabs if t["serviceId"] != service_id]
        if self.current_service and self.current_service["id"] == service_id:
            if self.tabs:
                last = self.tabs[-1]
                svc = self._find_service(last["serviceId"])
                if svc:
                    self.current_service = svc
                    self._navigating = True
                    self.window.load_url(svc["url"])
            else:
                self.current_service = None

    # ── 广播 ──
    def broadcast(self, text):
        """把 text 注入到所有已打开服务的输入框"""
        if not self.tabs:
            return
        original_svc = self.current_service
        results = []

        for tab in self.tabs:
            svc = self._find_service(tab["serviceId"])
            if not svc:
                continue
            self._navigating = True
            self.window.load_url(svc["url"])
            # 等待页面加载
            time.sleep(3)
            try:
                ok = self.window.evaluate_js(
                    f"({BROADCAST_INJECT_JS})({json.dumps(text)})"
                )
                results.append({"name": svc["name"], "ok": bool(ok)})
            except Exception as e:
                results.append({"name": svc["name"], "ok": False, "error": str(e)})

        # 回到原始服务
        if original_svc:
            self._navigating = True
            self.window.load_url(original_svc["url"])

        success = sum(1 for r in results if r["ok"])
        return {"total": len(results), "success": success, "details": results}

    # ── 缩放 ──
    def set_zoom(self, factor):
        self._zoom = max(0.3, min(3.0, factor))
        try:
            self.window.evaluate_js(f"document.body.style.zoom='{self._zoom}'")
        except:
            pass
        return self._zoom

    def zoom_in(self):
        return self.set_zoom(self._zoom + 0.1)

    def zoom_out(self):
        return self.set_zoom(self._zoom - 0.1)

    def zoom_reset(self):
        return self.set_zoom(1.0)

    def get_zoom(self):
        return self._zoom

    # ── 获取状态 ──
    def get_state(self):
        return {
            "services": SERVICES,
            "tabs": self.tabs,
            "currentServiceId": self.current_service["id"] if self.current_service else None,
            "zoom": self._zoom,
        }

    # ── 内部方法 ──
    def _find_service(self, service_id):
        return next((s for s in SERVICES if s["id"] == service_id), None)

    def _inject_ui(self):
        """注入侧边栏 + 广播面板到当前页面"""
        if not self.current_service:
            return
        try:
            self.window.evaluate_js(
                f"({INJECT_JS})("
                f"{json.dumps(json.dumps(SERVICES))},"
                f"{json.dumps(self.current_service['id'])},"
                f"{json.dumps(json.dumps(self.tabs))}"
                f")"
            )
        except Exception as e:
            print(f"[inject error] {e}")


# ── 主函数 ────────────────────────────────────────────────────────────────────
def main():
    api_instance = None

    def on_loaded():
        """页面加载完成 → 注入 UI 覆盖层"""
        if api_instance and not api_instance._navigating:
            # 用户在服务页面内点击链接导致的导航 → 也重新注入
            pass
        if api_instance and api_instance.current_service:
            api_instance._navigating = False
            time.sleep(0.3)  # 等 DOM 稳定
            api_instance._inject_ui()

    def on_shown():
        """窗口显示后自动打开第一个服务"""
        if api_instance and not api_instance.current_service and SERVICES:
            api_instance.open_service(SERVICES[0]["id"])

    window = webview.create_window(
        title="AI Hub",
        url="about:blank",
        width=1440,
        height=900,
        min_size=(900, 600),
        frameless=True,
        easy_drag=True,
        text_select=True,
    )

    api_instance = Api(window)
    window.expose(
        api_instance.open_service,
        api_instance.close_tab,
        api_instance.broadcast,
        api_instance.set_zoom,
        api_instance.zoom_in,
        api_instance.zoom_out,
        api_instance.zoom_reset,
        api_instance.get_zoom,
        api_instance.get_state,
    )

    window.events.loaded += on_loaded
    window.events.shown += on_shown

    webview.start(debug=False)


if __name__ == "__main__":
    main()
