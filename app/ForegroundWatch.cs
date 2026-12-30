using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// Read-only foreground identity. No hooks, input synthesis, or game memory access.
public static class ForegroundWatch {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    public static int Main(string[] args) {
        int ownerPid;
        if (args.Length != 1 || !Int32.TryParse(args[0], out ownerPid) || ownerPid <= 0) return 2;
        try {
            using (Process owner = Process.GetProcessById(ownerPid)) {
                uint previous = uint.MaxValue;
                int heartbeat = 0;
                while (!owner.HasExited) {
                    uint pid = 0;
                    GetWindowThreadProcessId(GetForegroundWindow(), out pid);
                    if (pid != previous || heartbeat++ >= 10) {
                        bool game = false;
                        try {
                            using (Process process = Process.GetProcessById((int)pid)) {
                                string name = process.ProcessName;
                                game = String.Equals(name, "GenshinImpact", StringComparison.OrdinalIgnoreCase)
                                    || String.Equals(name, "YuanShen", StringComparison.OrdinalIgnoreCase);
                            }
                        } catch (ArgumentException) {} catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
                        Console.WriteLine("{\"pid\":" + pid + ",\"game\":" + (game ? "true" : "false") + "}");
                        Console.Out.Flush();
                        previous = pid;
                        heartbeat = 0;
                    }
                    Thread.Sleep(80);
                }
            }
        } catch (System.IO.IOException) { return 0; }
          catch (ArgumentException) { return 0; }
          catch (InvalidOperationException) { return 0; }
        return 0;
    }
}
