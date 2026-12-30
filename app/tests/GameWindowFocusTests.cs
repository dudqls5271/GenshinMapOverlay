using System;
public static class GameWindowFocusTests {
    static GameWindowFocus.Rect R(int x, int y, int width, int height) {
        return new GameWindowFocus.Rect { Left=x, Top=y, Right=x+width, Bottom=y+height };
    }
    static void Check(string name, bool actual, bool expected) {
        if (actual != expected) throw new Exception(name);
        Console.WriteLine("PASS " + name);
    }
    public static int Main() {
        var primary = R(0,0,3840,2160);
        Check("fullscreen client",GameWindowFocus.CoversMonitor(primary,primary),true);
        Check("maximized work area keeps taskbar",GameWindowFocus.CoversMonitor(R(0,0,3840,2100),primary),false);
        Check("small window keeps taskbar",GameWindowFocus.CoversMonitor(R(400,250,1280,720),primary),false);
        Check("secondary negative origin",GameWindowFocus.CoversMonitor(R(-2560,0,2560,1440),R(-2560,0,2560,1440)),true);
        Check("wrong monitor",GameWindowFocus.CoversMonitor(primary,R(-2560,0,2560,1440)),false);
        Check("scaled physical screen",GameWindowFocus.CoversMonitor(R(0,0,2560,1440),R(0,0,2560,1440)),true);
        Check("mixed coordinate spaces rejected",GameWindowFocus.CoversMonitor(R(0,0,2560,1440),primary),false);
        Check("invalid monitor",GameWindowFocus.CoversMonitor(primary,R(0,0,0,0)),false);
        Check("transparent owned overlay is parked",GameWindowFocus.CanPark(42,42,true,true,2,0),true);
        Check("visible minimap is preserved",GameWindowFocus.CanPark(42,42,true,true,2,255),false);
        Check("reopened overlay is preserved",GameWindowFocus.CanPark(42,42,true,true,2,255),false);
        Check("other apps and taskbar are untouched",GameWindowFocus.CanPark(43,42,true,true,2,0),false);
        Check("per-pixel transparency is not global invisibility",GameWindowFocus.CanPark(42,42,true,true,1,0),false);
        Check("unreadable opacity is not considered hidden",GameWindowFocus.CanPark(42,42,true,false,2,0),false);
        Check("hidden native windows are left alone",GameWindowFocus.CanPark(42,42,false,true,2,0),false);
        return 0;
    }
}
