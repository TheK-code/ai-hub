using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

static class Program {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern int GetMessage(out Msg m, IntPtr h, uint a, uint b);
    [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int px; public int py; }

    const uint WM_HOTKEY = 0x0312;

    // 应用根目录：本 exe 放在 <根>\tools\ 下；也兼容直接放在根目录
    static string AppRoot() {
        string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        if (System.IO.File.Exists(System.IO.Path.Combine(dir, "node_modules", "electron", "dist", "electron.exe"))) return dir;
        string parent = System.IO.Path.GetDirectoryName(dir);
        return parent ?? dir;
    }

    [STAThread]
    static void Main() {
        string root = AppRoot();
        string exePath = System.IO.Path.Combine(root, "node_modules", "electron", "dist", "electron.exe");
        string exeArgs = "\"" + root + "\"";
        // Alt+Win+U：Win<->Alt 对调后组合不变，PowerToys 改键开/关都能触发，且不涉及开始菜单
        if (!RegisterHotKey(IntPtr.Zero, 1, 0x1 | 0x8, 0x55)) return;
        Msg m;
        while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) {
            if (m.message == WM_HOTKEY && m.wParam.ToInt64() == 1) {
                try {
                    Process.Start(new ProcessStartInfo { FileName = exePath, Arguments = exeArgs, UseShellExecute = false });
                } catch (Exception) { }
            }
        }
        UnregisterHotKey(IntPtr.Zero, 1);
    }
}
