# Full-window screenshots of the built desktop app on the Windows runner.
#
# v2: the window is moved to 0,0 and resized to a known size, every
# capture is cropped to the app window instead of the whole desktop, and
# clicks are done by locating the control through UIAutomation and
# clicking its bounding rectangle with the mouse (UIAutomation cannot
# Invoke WebView2 controls, but it can still report where they are).
#
# Nothing is drawn or faked: if a stage cannot find its target the log
# says so and the stage is skipped.

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
}
"@

$out = "ci-shots"
New-Item -ItemType Directory -Force $out | Out-Null
$log = "$out/ci-shots.log"
function Log($m) { "$([DateTime]::UtcNow.ToString('o')) $m" | Tee-Object -FilePath $log -Append }

function Shot($name) {
  $r = New-Object W+RECT
  [void][W]::GetWindowRect($script:hwnd, [ref]$r)
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  if ($w -le 0 -or $h -le 0) { Log "FAIL $name window rect empty"; return }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
  $bmp.Save("$out/$name.png", [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Log "shot $name ${w}x${h}"
}

function FindEl($match, $timeoutSec = 15) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $root = $script:root
      if (-not $root) { $root = [System.Windows.Automation.AutomationElement]::RootElement }
      $all = $root.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition)
      foreach ($el in $all) {
        try {
          $n = $el.Current.Name
          if ($n -and $match.IsMatch($n)) { return $el }
        } catch { }
      }
    } catch {
      Log "uia lookup error: $($_.Exception.Message)"
    }
    Start-Sleep -Milliseconds 600
  }
  return $null
}

function ClickEl($el) {
  $rc = $el.Current.BoundingRectangle
  if ($rc.Width -le 0 -or $rc.Height -le 0) { return $false }
  $x = [int]($rc.X + $rc.Width / 2); $y = [int]($rc.Y + $rc.Height / 2)
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
  Start-Sleep -Milliseconds 250
  [W]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero)
  [W]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)
  return $true
}

function ClickName($pattern, $timeoutSec = 15) {
  $el = FindEl $pattern $timeoutSec
  if (-not $el) { Log "NOT FOUND $pattern"; return $false }
  if (ClickEl $el) { Log "clicked $pattern"; return $true }
  Log "FAIL click $pattern (no bounds)"; return $false
}

function Resize($w, $h) {
  [void][W]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $h, 0x0040)
  [void][W]::SetForegroundWindow($script:hwnd)
  Start-Sleep -Seconds 3
  Log "resize ${w}x${h}"
}

$exe = Get-ChildItem "src-tauri/target/release/*.exe" |
  Where-Object { $_.Name -notmatch "setup|install" } | Select-Object -First 1
if (-not $exe) { Log "FAIL no built exe"; exit 1 }
Log "launch $($exe.FullName)"
$p = Start-Process $exe.FullName -PassThru

$script:hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  $p.Refresh()
  if ($p.HasExited) { Log "FAIL app exited code=$($p.ExitCode)"; exit 1 }
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $script:hwnd = $p.MainWindowHandle; break }
}
if ($script:hwnd -eq [IntPtr]::Zero) { Log "FAIL no main window after 60s"; exit 1 }
Log "window handle $($script:hwnd)"
try { $script:root = [System.Windows.Automation.AutomationElement]::FromHandle($script:hwnd); Log "uia root bound" }
catch { Log "uia root error: $($_.Exception.Message)" }
Start-Sleep -Seconds 12

Log "stage: guest"
Resize 1280 720
if (ClickName ([regex]::new("Continue as guest", "i"))) { Start-Sleep -Seconds 2 }
Shot "home-1280x720"

Log "stage: control center"
if (ClickName ([regex]::new("Control Center", "i"))) {
  Start-Sleep -Seconds 2
  Shot "toggles-1280x720"
  [System.Windows.Forms.SendKeys]::SendWait("{ESC}")
  Start-Sleep -Seconds 1
}

Log "stage: watch now"
if (ClickName ([regex]::new("^\s*(Watch Now|Play)\s*$", "i"))) {
  Start-Sleep -Seconds 15
  Shot "player-1280x720"
  $err = FindEl ([regex]::new("could not play|something went wrong|failed", "i")) 5
  if ($err) { Log "player shows: $($err.Current.Name)" } else { Log "player: no error text found" }
} else {
  Log "FAIL no Watch Now or Play control; player shot skipped honestly"
}

Resize 1024 720
Shot "home-1024x720"
Resize 1366 768
Shot "home-1366x768"

Log "done alive=$(-not $p.HasExited)"
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
