Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WindowFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
}
"@
$p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Vibecorder' } | Select-Object -First 1
if (-not $p) { throw 'Vibecorder window not found' }
[WindowFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
Start-Sleep -Milliseconds 150
[WindowFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 300
Write-Output "activated $($p.Id) hwnd=$($p.MainWindowHandle)"
