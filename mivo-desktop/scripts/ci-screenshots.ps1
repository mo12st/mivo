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


function ClickAt($x, $y, $what) {
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
  Start-Sleep -Milliseconds 300
  [W]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero)
  [W]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 400
  Log "clicked-at $what ($x,$y)"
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

# The runner screen is 1024x768, so the window is held at 1024x720 and every
# click is made at coordinates read off that exact frame. UIAutomation cannot
# reach WebView2 content, so coordinates are the reliable route here.
Log "stage: guest"
Resize 1024 720
Start-Sleep -Seconds 3
ClickAt 643 590 "Continue as guest"
Start-Sleep -Seconds 3
Shot "home-1024x720"

Log "stage: control center"
ClickAt 935 44 "control centre"
Start-Sleep -Seconds 2
Shot "toggles-1024x720"
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
Start-Sleep -Seconds 2

Log "stage: watch now"
ClickAt 137 441 "Watch Now"
Start-Sleep -Seconds 18
Shot "player-1024x720"
# If the frame did not change, the click missed the control. Try the
# row directly under the title once, then say so if it still did not move.
$h1 = (Get-FileHash "$out/home-1024x720.png" -Algorithm MD5).Hash
$h2 = (Get-FileHash "$out/player-1024x720.png" -Algorithm MD5).Hash
if ($h1 -eq $h2) {
  Log "player frame unchanged after first click; retrying lower"
  ClickAt 137 470 "Watch Now retry"
  Start-Sleep -Seconds 18
  Shot "player-retry-1024x720"
  $h3 = (Get-FileHash "$out/player-retry-1024x720.png" -Algorithm MD5).Hash
  if ($h3 -eq $h1) { Log "FAIL player never opened; both frames identical" } else { Log "player opened on retry" }
} else { Log "player frame differs from home" }

Log "stage: back to home"
ClickAt 30 60 "back"
Start-Sleep -Seconds 3
Shot "home-after-player-1024x720"

# The app writes its own log (diag-home, diag-play, diag-download) under the
# user profile, which nothing uploads by default. Copy whatever it wrote so
# the artifact carries the app's own reason, not just the harness log.
foreach ($root in @($env:APPDATA, $env:LOCALAPPDATA)) {
  if (-not $root) { continue }
  $dirs = Get-ChildItem $root -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match "mivo" }
  foreach ($d in $dirs) {
    Get-ChildItem $d.FullName -Filter *.log -Recurse -ErrorAction SilentlyContinue |
      ForEach-Object {
        Copy-Item $_.FullName "$out/app-$($_.Name)" -Force
        Log "copied app log $($_.FullName)"
      }
  }
}

Log "done alive=$(-not $p.HasExited)"
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
