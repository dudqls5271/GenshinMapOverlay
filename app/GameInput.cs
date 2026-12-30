using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// Reads window metadata and input state only. Never injects input or opens game memory.
class GameInput {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct Gamepad {
        public ushort Buttons; public byte LT, RT;
        public short LX, LY, RX, RY;
    }
    [StructLayout(LayoutKind.Sequential)] struct PadState { public uint Packet; public Gamepad Pad; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Point p);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(uint index, out PadState state);

    static bool Down(int key) { return GetAsyncKeyState(key) < 0; }
    static string B(bool value) { return value ? "true" : "false"; }
    static void Main(string[] args) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        Process owner = Process.GetProcessById(int.Parse(args[0]));
        IntPtr game = IntPtr.Zero;
        bool oldM = false, oldEscape = false;
        int tick = 0;
        while (!owner.HasExited) {
            if (tick % 30 == 0) {
                game = IntPtr.Zero;
                foreach (string name in new string[] { "GenshinImpact", "YuanShen" }) {
                    foreach (Process p in Process.GetProcessesByName(name)) {
                        using (p) { try { if (p.MainWindowHandle != IntPtr.Zero) game = p.MainWindowHandle; } catch { } }
                    }
                }
            }
            IntPtr foreground = GetForegroundWindow();
            uint foregroundPid; GetWindowThreadProcessId(foreground, out foregroundPid);
            bool gameActive = game != IntPtr.Zero && foreground == game;
            bool overlayActive = foregroundPid == owner.Id;
            bool m = Down(0x4D), escape = Down(0x1B);
            if (gameActive && m && !oldM && !Down(0x11) && !Down(0x12)) Console.WriteLine("{\"event\":\"map\"}");
            if (gameActive && escape && !oldEscape) Console.WriteLine("{\"event\":\"escape\"}");
            oldM = m; oldEscape = escape;
            // Report each pad independently so two controllers cannot combine into one chord.
            for (uint i = 0; i < 4; i++) {
                PadState state;
                bool connected = XInputGetState(i, out state) == 0;
                Console.WriteLine("{\"event\":\"pad\",\"index\":" + i + ",\"connected\":" + B(connected) + ",\"buttons\":" + (connected ? state.Pad.Buttons : 0) + ",\"rx\":" + state.Pad.RX + ",\"ry\":" + state.Pad.RY + ",\"active\":" + B(gameActive || overlayActive) + "}");
            }
            if (tick % 8 == 0) {
                Rect r; Point p = new Point();
                bool found = game != IntPtr.Zero && !IsIconic(game) && GetClientRect(game, out r);
                r = new Rect();
                if (found) { GetClientRect(game, out r); ClientToScreen(game, ref p); }
                Console.WriteLine("{\"event\":\"status\",\"game\":" + B(found) + ",\"active\":" + B(gameActive) + ",\"overlayActive\":" + B(overlayActive) + ",\"bounds\":{\"x\":" + p.X + ",\"y\":" + p.Y + ",\"width\":" + (r.Right-r.Left) + ",\"height\":" + (r.Bottom-r.Top) + "}}");
            }
            Console.Out.Flush(); tick++; Thread.Sleep(33);
        }
    }
}
