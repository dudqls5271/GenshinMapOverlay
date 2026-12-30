using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;

// Activate an existing game window only on an explicit overlay command.
// Never synthesize keys, clicks or controller input, or bypass foreground locks.
public static class GameWindowFocus {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
    [ComImport, Guid("56FDF344-FD6D-11D0-958A-006097C9A090")] class TaskbarList {}
    [ComImport, Guid("602D4995-B13A-429B-A66E-1935E44F4317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList2 {
        void HrInit();
        void AddTab(IntPtr window);
        void DeleteTab(IntPtr window);
        void ActivateTab(IntPtr window);
        void SetActiveAlt(IntPtr window);
        void MarkFullscreenWindow(IntPtr window, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
    }
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    delegate bool EnumWindowProc(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowProc callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr window, out uint key, out byte alpha, out uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    static int Result(bool ok, string reason, int parked = 0) {
        Console.WriteLine("{\"ok\":" + (ok ? "true" : "false") + ",\"reason\":\"" + reason + "\",\"parked\":" + parked + "}");
        return ok ? 0 : 1;
    }
    public static bool CoversMonitor(Rect client, Rect monitor) {
        return monitor.Right > monitor.Left && monitor.Bottom > monitor.Top &&
            client.Left <= monitor.Left && client.Top <= monitor.Top &&
            client.Right >= monitor.Right && client.Bottom >= monitor.Bottom;
    }
    public static bool CanPark(uint windowPid, int ownerPid, bool visible, bool layered, uint flags, byte alpha) {
        return ownerPid > 0 && windowPid == (uint)ownerPid && visible && layered && (flags & 2) != 0 && alpha == 0;
    }
    static int ParkTransparentWindows(IntPtr target, int ownerPid) {
        int parked = 0;
        EnumWindows(delegate(IntPtr window, IntPtr ignored) {
            if (GetForegroundWindow() != target) return false;
            uint pid, key, flags; byte alpha;
            GetWindowThreadProcessId(window, out pid);
            if (pid != (uint)ownerPid || !IsWindowVisible(window)) return true;
            bool layered = GetLayeredWindowAttributes(window, out key, out alpha, out flags);
            if (CanPark(pid,ownerPid,true,layered,flags,alpha) && GetForegroundWindow() == target) {
                // HWND_BOTTOM, NOSIZE | NOMOVE | NOACTIVATE | NOOWNERZORDER.
                // Keep the app's taskbar entry, but remove its transparent
                // windows from in front of the fullscreen game. Never touch Shell.
                if (SetWindowPos(window,new IntPtr(1),0,0,0,0,0x213)) parked++;
            }
            return true;
        }, IntPtr.Zero);
        return parked;
    }
    static int RestoreFullscreen(IntPtr target, int ownerPid) {
        // Never hide Explorer, resize the game or activate another window.
        if (GetForegroundWindow() != target || IsIconic(target)) return Result(false,"focus-changed");
        Rect rect;
        if (!GetClientRect(target,out rect)) return Result(false,"bounds");
        var topLeft = new Point { X=rect.Left, Y=rect.Top };
        var bottomRight = new Point { X=rect.Right, Y=rect.Bottom };
        if (!ClientToScreen(target,ref topLeft) || !ClientToScreen(target,ref bottomRight)) return Result(false,"bounds");
        var info = new MonitorInfo { Size=Marshal.SizeOf(typeof(MonitorInfo)) };
        if (!GetMonitorInfo(MonitorFromWindow(target,2),ref info)) return Result(false,"monitor");
        var client = new Rect { Left=topLeft.X, Top=topLeft.Y, Right=bottomRight.X, Bottom=bottomRight.Y };
        bool fullscreen = CoversMonitor(client,info.Monitor);
        int parked = fullscreen ? ParkTransparentWindows(target,ownerPid) : 0;
        ITaskbarList2 taskbar = null;
        try {
            taskbar = (ITaskbarList2)new TaskbarList();
            taskbar.HrInit();
            if (GetForegroundWindow() != target) return Result(false,"focus-changed");
            // FALSE relinquishes our hint and restores normal Shell detection.
            taskbar.MarkFullscreenWindow(target,fullscreen);
            return Result(true,fullscreen ? "fullscreen-parked-" + parked : "windowed",parked);
        } finally { if (taskbar != null) Marshal.FinalReleaseComObject(taskbar); }
    }
    [STAThread]
    public static int Main(string[] args) {
        int ownerPid;
        if (args.Length < 1 || args.Length > 2 || !Int32.TryParse(args[0], out ownerPid) || ownerPid <= 0) return Result(false,"owner");
        bool fullscreenOnly = args.Length == 2 && args[1] == "--fullscreen-only";
        if (args.Length == 2 && !fullscreenOnly) return Result(false,"mode");
        try {
            SetProcessDPIAware();
            var windows = new List<IntPtr>();
            foreach (string name in new string[] {"GenshinImpact", "YuanShen"}) {
                foreach (Process process in Process.GetProcessesByName(name)) {
                    using (process) {
                        try {
                            IntPtr window = process.MainWindowHandle;
                            if (window != IntPtr.Zero && IsWindowVisible(window)) windows.Add(window);
                        } catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
                    }
                }
            }
            if (windows.Count != 1) return Result(false,windows.Count == 0 ? "missing" : "ambiguous");
            IntPtr target = windows[0], current = GetForegroundWindow();
            if (fullscreenOnly) return RestoreFullscreen(target,ownerPid);
            if (current == target) return Result(true,"already-active");
            uint currentPid;
            GetWindowThreadProcessId(current,out currentPid);
            if (currentPid != ownerPid) return Result(false,"focus-changed");
            if (IsIconic(target)) ShowWindowAsync(target,9);
            SetForegroundWindow(target);
            return Result(GetForegroundWindow()==target,"activation");
        } catch (System.ComponentModel.Win32Exception) { return Result(false,"access"); }
          catch (COMException) { return Result(false,"shell"); }
          catch (InvalidOperationException) { return Result(false,"unavailable"); }
    }
}
