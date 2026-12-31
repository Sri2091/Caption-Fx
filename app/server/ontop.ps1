# Keeps the Caption Studio window above all others. server.js runs it each time the Studio is opened or switched to.
#   -ProfileDir  the Studio's own Edge profile: only windows of that Edge are touched
#   -Seconds     how long to wait for the window to appear
param([Parameter(Mandatory = $true)][string]$ProfileDir, [int]$Seconds = 30)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class StudioWindow {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
  public static int Pin(uint[] pids) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      var cls = new StringBuilder(64); GetClassName(h, cls, 64);
      // Edge's menus and tooltips are windows too: they have no title
      if (Array.IndexOf(pids, pid) >= 0 && IsWindowVisible(h) && GetWindowTextLength(h) > 0 && cls.ToString().StartsWith("Chrome_WidgetWin")) found.Add(h);
      return true;
    }, IntPtr.Zero);
    int done = 0;
    foreach (var h in found) {
      if (IsIconic(h)) ShowWindow(h, 9);                                   // SW_RESTORE
      if (SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13)) done++;       // HWND_TOPMOST; keep its size, place and focus
    }
    return done;
  }
}
'@
$end = (Get-Date).AddSeconds($Seconds)
do {
  # the Edge that owns the windows: the one with our profile that is not a helper process
  $edge = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($ProfileDir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -notmatch '--type=' })
  if ($edge.Count) {
    $n = [StudioWindow]::Pin([uint32[]]@($edge | ForEach-Object { $_.ProcessId }))
    if ($n) { "pinned $n window(s)"; exit 0 }
  }
  Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $end)
'no Studio window found'
