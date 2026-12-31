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
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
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
  # Capture the CLIENT area only: GetWindowRect includes the invisible
  # resize border, so frames carried a strip of whatever window sat
  # beside the app and the avatar looked clipped at the right edge.
  [void][W]::SetForegroundWindow($script:hwnd)
  Start-Sleep -Milliseconds 300
  $r = New-Object W+RECT
  [void][W]::GetClientRect($script:hwnd, [ref]$r)
  $pt = New-Object W+POINT; $pt.X = 0; $pt.Y = 0
  [void][W]::ClientToScreen($script:hwnd, [ref]$pt)
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  if ($w -le 0 -or $h -le 0) { Log "FAIL $name client rect empty"; return }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size $w, $h))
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


$script:stageFailures = @()
function FailStage($stage, $reason) {
  $script:stageFailures += "$stage`: $reason"
  Log "FAIL stage=$stage reason=$reason"
}
function ShotHash($name) {
  $p = "$out/$name.png"
  if (-not (Test-Path $p)) { return $null }
  return (Get-FileHash $p -Algorithm MD5).Hash
}
function ClickAt($x, $y, $what) {
  # A bare coordinate click is not evidence: the point must land
  # inside the app window and the frame must change afterwards,
  # otherwise the stage FAILS instead of passing on an empty click.
  $r = New-Object W+RECT
  [void][W]::GetWindowRect($script:hwnd, [ref]$r)
  if ($x -lt $r.Left -or $x -ge $r.Right -or $y -lt $r.Top -or $y -ge $r.Bottom) {
    FailStage $what "empty-coordinate-click ($x,$y) outside window $($r.Left),$($r.Top)-$($r.Right),$($r.Bottom)"
    return $false
  }
  Shot "pre-$what"
  $before = ShotHash "pre-$what"
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
  Start-Sleep -Milliseconds 300
  [W]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero)
  [W]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 900
  Shot "post-$what"
  $after = ShotHash "post-$what"
  if (-not $before -or -not $after -or $before -eq $after) {
    FailStage $what "empty-coordinate-click frame unchanged md5=$after"
    return $false
  }
  Log "clicked-at $what ($x,$y) frame-changed md5=$before->$after"
  return $true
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
Shot "welcome-1024x720"
# The guest button is the last control in the welcome card; the old
# (662,618) hit the card's empty margin, the frame never changed and
# the stage failed without ever dismissing the welcome.
ClickAt 512 531 "guest"
Start-Sleep -Seconds 3
Shot "home-1024x720"

Log "stage: control center"
ClickAt 935 44 "toggles"
Start-Sleep -Seconds 2
Shot "toggles-1024x720"
if ((ShotHash "toggles-1024x720") -eq (ShotHash "home-1024x720")) {
  FailStage "toggles" "md5 equals home md5=$(ShotHash 'toggles-1024x720')"
}
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
Start-Sleep -Seconds 2

Log "stage: details"
# No stage ever opened the details page: every details report so far was
# argued from CSS only. More Details sits beside Play in the hero.
ClickAt 315 438 "more-details"
Start-Sleep -Seconds 8
Shot "details-1024x720"
if ((ShotHash "details-1024x720") -eq (ShotHash "home-1024x720")) {
  FailStage "details" "details did not open (md5 equals home)"
}
ClickAt 170 64 "details-back"
Start-Sleep -Seconds 3

Log "stage: watch now"
ClickAt 147 438 "watch-now"
Start-Sleep -Seconds 18
Shot "player-1024x720"
if ((ShotHash "player-1024x720") -eq (ShotHash "details-1024x720")) {
  FailStage "player" "player shot identical to details (player never opened)"
}
$crash = Join-Path $env:APPDATA "Mivo/crash.log"
function CopyAppLog { if (Test-Path $crash) { Copy-Item $crash "$out/app-crash.log" -Force } }
$appLog = if (Test-Path $crash) { Get-Content $crash -Tail 400 | Out-String } else { "" }
if ($appLog -match "Could not play|diag-play[^\n]*result=fail") {
  FailStage "player" "Could not play in app log"
} elseif ($appLog -notmatch "diag-play[^\n]*result=first-frame") {
  FailStage "player" "no diag-play first-frame in app log"
}

Log "stage: back to home"
ClickAt 30 60 "back"
Start-Sleep -Seconds 3
Shot "home-after-player-1024x720"

Log "done alive=$(-not $p.HasExited) stageFailures=$($script:stageFailures.Count)"
foreach ($f in $script:stageFailures) { Log "STAGE-FAIL $f" }
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue

CopyAppLog
if ($script:stageFailures.Count -gt 0) { exit 1 }
