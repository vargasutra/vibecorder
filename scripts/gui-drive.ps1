Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NativeMouse {
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
function Move-Absolute($x, $y) {
  $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $nx = [int]((($x - $v.Left) * 65535) / [Math]::Max(1, $v.Width - 1))
  $ny = [int]((($y - $v.Top) * 65535) / [Math]::Max(1, $v.Height - 1))
  [NativeMouse]::mouse_event(0x0001 -bor 0x8000 -bor 0x4000, $nx, $ny, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 60
}
function Click($x, $y) {
  Move-Absolute $x $y
  [NativeMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [NativeMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 120
}
function Drag($x1, $y1, $x2, $y2) {
  Move-Absolute $x1 $y1
  [NativeMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  for ($i = 1; $i -le 24; $i++) {
    $x = $x1 + (($x2 - $x1) * $i / 24)
    $y = $y1 + (($y2 - $y1) * $i / 24)
    Move-Absolute ([int]$x) ([int]$y)
  }
  Start-Sleep -Milliseconds 120
  [NativeMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
}
$action = $args[0]
switch ($action) {
  'click-start' {
    Click 1320 228
  }
  'start-select' {
    Click 1320 228
    Start-Sleep -Milliseconds 1000
    Drag 600 300 1500 800
  }
  'pause' { Click 1006 835 }
  'resume' { Click 1006 835 }
  'stop' { Click 1110 835 }
  default { throw "Unknown action $action" }
}
