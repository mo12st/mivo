# Play proof on the Windows runner: does a real series and a real film
# actually play in the built app?
#
# Why UI Automation and keys rather than the DevTools protocol: a debug
# port cannot exist here. wry always sets the WebView2
# AdditionalBrowserArguments option, which overrides
# WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, and WebView2 Runtime 150+
# ignores a debug port supplied by command line or environment on an
# elevated host (wry#1805, webdriverio/desktop-mobile#542). So the app is
# driven the way a person drives it: Ctrl+K, type the title, Enter,
# arrows, Enter, click.
#
# What makes this evidence rather than a screenshot: the app writes its
# own diag-play / extract-fail / proxy lines to %APPDATA%\Mivo\crash.log.
# This script waits on those lines for the verdict, keeps the log from the
# press onward beside the frames, and reports the failure code when a
# title does not play. Nothing is drawn or faked.

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W2 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
}
"@

$out = "ci-play"
New-Item -ItemType Directory -Force $out | Out-Null
$log = "$out/ci-play.log"
function Log($m) { "$([DateTime]::UtcNow.ToString('o')) $m" | Tee-Object -FilePath $log -Append }
$script:crash = Join-Path $env:APPDATA "Mivo/crash.log"

function Shot($name) {
  $r = New-Object W2+RECT
  [void][W2]::GetWindowRect($script:hwnd, [ref]$r)
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  if ($w -le 0 -or $h -le 0) { Log "FAIL shot $name window rect empty"; return }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
  $bmp.Save("$out/$name.png", [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Log "shot $name ${w}x${h}"
}

function ClickAt($x, $y, $what) {
  $r = New-Object W2+RECT
  [void][W2]::GetWindowRect($script:hwnd, [ref]$r)
  if ($x -lt $r.Left -or $x -ge $r.Right -or $y -lt $r.Top -or $y -ge $r.Bottom) {
    Log "FAIL click $what ($x,$y) outside window"; return $false
  }
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
  Start-Sleep -Milliseconds 250
  [W2]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero)
  [W2]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)
  Log "clicked $what ($x,$y)"
  return $true
}

# The app's own log, from a byte offset, so a verdict is attributed to the
# press being measured and not to an earlier stage.
function LogFrom($offset) {
  if (-not (Test-Path $script:crash)) { return "" }
  try {
    $fs = [System.IO.File]::Open($script:crash, 'Open', 'Read', 'ReadWrite')
    if ($offset -ge $fs.Length) { $fs.Close(); return "" }
    [void]$fs.Seek($offset, 'Begin')
    $sr = New-Object System.IO.StreamReader($fs)
    $text = $sr.ReadToEnd(); $sr.Close()
    return $text
  } catch { return "" }
}
function LogSize {
  if (-not (Test-Path $script:crash)) { return 0 }
  try { return (Get-Item $script:crash).Length } catch { return 0 }
}

# A fresh profile every run: onboarding state lives in the webview profile,
# so without this the welcome screen is sometimes there and sometimes not,
# and the first click lands on the hero instead of "Continue as guest".
Get-Process mivo-desktop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$webview = Join-Path $env:LOCALAPPDATA "com.mivo.desktop"
if (Test-Path $webview) { Remove-Item $webview -Recurse -Force -ErrorAction SilentlyContinue }
$mivoDir = Join-Path $env:APPDATA "Mivo"
if (Test-Path $mivoDir) { Remove-Item $mivoDir -Recurse -Force -ErrorAction SilentlyContinue }
Log "profile cleared"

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
[void][W2]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1024, 720, 0x0040)
[void][W2]::SetForegroundWindow($script:hwnd)
Start-Sleep -Seconds 14
Shot "01-boot"

# Continue as guest (the welcome button, coordinates from the existing
# screenshot script on this exact window size).
[void](ClickAt 662 618 "guest")
Start-Sleep -Seconds 3
Shot "02-home"

function PlayTarget($label, $title, $isSeries) {
  Log "=== target $label title=$title series=$isSeries"
  # The search input sits at about (785,68) on the 1024x720 window, read
  # off the frame this script captured (shot 03 in the first run showed a
  # click at 640,36 landing on the nav row and the query never being
  # typed). Ctrl+K is the app's own shortcut and focuses the same input,
  # so it is sent first and the click is the fallback.
  [System.Windows.Forms.SendKeys]::SendWait("^k")
  Start-Sleep -Milliseconds 500
  [void](ClickAt 785 68 "search-input")
  Start-Sleep -Milliseconds 500
  [System.Windows.Forms.SendKeys]::SendWait("^a")
  [System.Windows.Forms.SendKeys]::SendWait($title)
  Start-Sleep -Milliseconds 900
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Log "typed $title"
  Start-Sleep -Seconds 10
  Shot "$label-03-results"

  # First result: arrows move focus between cards, Enter activates the
  # focused one (the app's own keyboard layer does the click).
  [System.Windows.Forms.SendKeys]::SendWait("{DOWN}")
  Start-Sleep -Milliseconds 600
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Start-Sleep -Seconds 7
  Shot "$label-04-detail"
  # The detail page opens on its hero; Play and the episode list sit below
  # the fold, so the page is scrolled before anything is clicked.
  [System.Windows.Forms.SendKeys]::SendWait("{PGDN}")
  Start-Sleep -Seconds 2
  Shot "$label-04b-detail-scrolled"

  $before = LogSize
  $verdict = $null
  $attempts = @(
    @{ name = "click" },
    @{ name = "keys-down" },
    @{ name = "keys-tab" }
  )
  foreach ($a in $attempts) {
    if ($a.name -eq "click") {
      if ($isSeries) { [void](ClickAt 300 560 "$label-episode-row") }
      else { [void](ClickAt 150 430 "$label-watch") }
    } elseif ($a.name -eq "keys-down") {
      [System.Windows.Forms.SendKeys]::SendWait("{DOWN}")
      Start-Sleep -Milliseconds 500
      [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
    } else {
      [System.Windows.Forms.SendKeys]::SendWait("{TAB}")
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait("{TAB}")
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
    }
    Log "attempt $label/$($a.name)"
    $deadline = (Get-Date).AddSeconds(18)
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 2
      $tail = LogFrom $before
      if ($tail -match "diag-play[^\n]*result=first-frame") { $verdict = "first-frame"; break }
      if ($tail -match "diag-play[^\n]*result=fail") { $verdict = "fail"; break }
    }
    Shot "$label-05-$($a.name)"
    if ($verdict) { break }
  }
  $tail = LogFrom $before
  $tail | Out-File -Encoding utf8 "$out/$label.applog.txt"
  if ($verdict -eq "first-frame") {
    $ttff = ([regex]::Match($tail, "clickToFrameMs=(\d+)")).Groups[1].Value
    Log "RESULT $label PLAYING ttffMs=$ttff"
    Start-Sleep -Seconds 60
    Shot "$label-07-at-60s"
    $later = LogFrom $before
    $later | Out-File -Encoding utf8 "$out/$label.applog-after60.txt"
    Log "RESULT $label rebuffer-lines=$(([regex]::Matches($later, 'rebuffer')).Count)"
  } else {
    $code = ([regex]::Match($tail, "code=([a-z-]+)")).Groups[1].Value
    $reason = ([regex]::Match($tail, "reason=([^\s]+)")).Groups[1].Value
    Log "RESULT $label NOT-PLAYING verdict=$verdict code=$code reason=$reason"
  }
}

PlayTarget "series" "Solo Leveling" $true
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
Start-Sleep -Seconds 2
PlayTarget "film" "Your Name" $false
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
Start-Sleep -Seconds 2
PlayTarget "negative" "Dune Part Two" $false

if (Test-Path $script:crash) {
  Copy-Item $script:crash "$out/app-crash.log" -Force
  Log "copied app log"
}
Log "done"
try { $p | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
