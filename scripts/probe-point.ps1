Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public struct POINT32 { public int X; public int Y; }
public class ProbeWin32 {
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT32 p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
}
"@
foreach ($pt in @(@(1320,228), @(600,300), @(1006,835))) {
  $p = New-Object POINT32
  $p.X = $pt[0]; $p.Y = $pt[1]
  $h = [ProbeWin32]::WindowFromPoint($p)
  $root = [ProbeWin32]::GetAncestor($h, 2)
  foreach($hwnd in @($h,$root)){
    $sb = New-Object System.Text.StringBuilder 512
    $cb = New-Object System.Text.StringBuilder 512
    [ProbeWin32]::GetWindowText($hwnd, $sb, 512) | Out-Null
    [ProbeWin32]::GetClassName($hwnd, $cb, 512) | Out-Null
    Write-Output "point=$($pt[0]),$($pt[1]) hwnd=$hwnd title=$($sb.ToString()) class=$($cb.ToString())"
  }
}
