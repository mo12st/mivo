# Mivo bar over the native mpv picture: one real run, one real screenshot.
#
# The app launches with libmpv beside it, the harness invokes the app's own
# native play command through CDP, and the bar script inside mpv saves the
# window (picture + bar) itself. This script then reads that PNG back and
# checks the pixels: Mivo's red must be in the bar, the picture must not be
# flat, and the bar's bed must be dark. Nothing is drawn or faked: if a
# check fails the step fails.

param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [Parameter(Mandatory = $true)][string]$MediaUrl,
  [string]$OutDir = "mivo-desktop/ci-shots/native-bar",
  [int]$TimeoutSeconds = 240,
  # Tier C is a window width, not a mode the app can switch mid-run: the tier
  # is picked at launch from the window size, so proving it means a second run
  # at a narrow window rather than another frame from the wide one.
  [switch]$TierC
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class BarProofWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$outFull = (Resolve-Path $OutDir).Path
$shot = Join-Path $outFull "mivo-bar.png"
$log = Join-Path $outFull "native-bar-proof.log"

function Log([string]$m) {
  $line = "$([DateTime]::UtcNow.ToString('o')) $m"
  Write-Host $line
  Add-Content -Path $log -Value $line
}

if (-not (Test-Path $ExePath)) { throw "app executable missing: $ExePath" }
$exeDir = Split-Path -Parent $ExePath
$dll = Join-Path $exeDir "libmpv-2.dll"
if (-not (Test-Path $dll)) { throw "libmpv-2.dll is not beside the app: the native player cannot start" }
Log "app=$ExePath libmpv=$dll media=$MediaUrl"

# The design's widest tier needs a wider screen than the image ships with.
& (Join-Path $PSScriptRoot "set-display.ps1") -Width 1920 -Height 1080 | ForEach-Object { Log $_ }
Start-Sleep -Seconds 2

$env:MIVO_CDP_PORT = "9222"
# Ask for a tier A window; the app ignores this in normal use.
$env:MIVO_WINDOW_SIZE = "1600x900"
$env:MIVO_BAR_PROOF_SHOT = $shot
$env:MIVO_BAR_PROOF_DELAY = "8"
# One capture per panel, then the bar shot; the harness waits for the bar's
# report, which the script writes last, so every panel file is on disk by then.
# The last two are the text-fitting pass: a label long enough to truncate, the
# panel's reserved meta cell, a ranged slider and a chip group past two lines,
# each in both directions. That panel exists only for this proof.
# `stats` is in the list for one row: the output size comes from mpv's own
# osd-width and osd-height, so the frame is the only place that can show the
# readout really carries it.
$env:MIVO_BAR_PROOF_PANELS = "subs,audio,quality,more,upnext,stats,typing,typing-ar,typing2,typing3"
# The quality list belongs to the app; the proof feeds the design's own
# reference rows so the panel can be judged before the app is wired.
$env:MIVO_BAR_PROOF_QUALITIES = '{"current":"1080p","items":[{"id":"auto","label":"Auto","meta":"recommended"},{"id":"2160p","label":"2160p HDR","meta":"18.4 GB"},{"id":"1080p","label":"1080p","meta":"6.2 GB"},{"id":"720p","label":"720p","meta":"2.1 GB"}]}'
# The card's copy comes from the app in normal use; the proof feeds the design's
# own reference card so it can be judged before that wiring lands.
$env:MIVO_BAR_PROOF_UPNEXT = '{"open":true,"eyebrow":"UP NEXT","title":"The Vanishing of Will Byers","meta":"S1 E2 - 48 min","button":"Play next","countdown":"12s","progress":0.62}'
# The caption inset: four frames from the subtitles panel, with a number and
# with nothing in each direction. The pair with nothing is the control.
$env:MIVO_BAR_PROOF_CAPTION = "1"
# Keep the exact overlay text beside every frame: a frame that does not draw is
# a string that did not draw, and reading it beats guessing at it.
$env:MIVO_BAR_PROOF_DUMP = "1"
# The pill is not a panel: it gets its own frame.
$env:MIVO_BAR_PROOF_BUFFERING = "1"
# The episode pair: two neighbours to name, and a hover frame for each side.
# The still is raw RGBA, because overlay-add takes pixels; the harness writes
# it, so the card can be judged with a picture in it and not a black plate.
$env:MIVO_BAR_PROOF_STILL = (Join-Path $outFull "still.rgba")
$env:MIVO_BAR_PROOF_EPISODES = '{"prev":{"title":"The Weirdo on Maple Street","meta":"S1 E1 - 47 min"},"next":{"title":"Holly, Jolly","meta":"S1 E3 - 51 min"}}'
$env:MIVO_BAR_PROOF_HOVER = "next"
# Arabic frames for the same card and the same pill: a composite is the only
# place that can show whether the overlay shapes Arabic.
$env:MIVO_BAR_PROOF_ARABIC = "1"
# The Load from file row, from the app's side of the wire: the proof sends the
# message the app sends when a picked file comes back, so the list has to grow.
$env:MIVO_BAR_PROOF_SUBFILE = $MediaUrl -replace "\.mkv$", ".srt" -replace "odyssey-pilot", "picked"
# The error card is a state, not a panel: the proof puts it up for one frame.
$env:MIVO_BAR_PROOF_ERROR = "1"
# The picture proof needs a picture, not sound. This only reaches the app
# through the devtools-port build; the installer does not carry it.
$env:MIVO_PROOF_NULL_AUDIO = "1"
$env:MIVO_MPV_LOG = "1"
$env:MIVO_TEST_MEDIA_URL = $MediaUrl

if ($TierC) {
  # 900 is under the 960 tier boundary, so this run draws the narrow cluster
  # and the 78px bar. Only the frames that are about tiers are kept: the
  # caption, Arabic, error and buffering frames already have their proof at
  # tier A and re-shooting them here would only add time.
  $env:MIVO_WINDOW_SIZE = "900x600"
  $env:MIVO_BAR_PROOF_PANELS = "more,upnext"
  $env:MIVO_BAR_PROOF_TIER = "C"
  foreach ($drop in @("MIVO_BAR_PROOF_CAPTION", "MIVO_BAR_PROOF_ARABIC",
                      "MIVO_BAR_PROOF_ERROR", "MIVO_BAR_PROOF_BUFFERING")) {
    Remove-Item "Env:$drop" -ErrorAction SilentlyContinue
  }
  # The app restores its last window geometry from %APPDATA%\Mivo\window.json,
  # and the tier A pass earlier in this job wrote 1600x900 there. Without this
  # the restore beats MIVO_WINDOW_SIZE and a run that asked for tier C draws
  # tier A, which is exactly what the tier check caught on the first attempt.
  $geom = Join-Path $env:APPDATA "Mivo/window.json"
  if (Test-Path $geom) {
    Remove-Item $geom -Force
    Log "tier C: removed the last pass's geometry at $geom"
  } else {
    Log "tier C: no saved geometry at $geom"
  }
  Log "tier C pass: window $env:MIVO_WINDOW_SIZE panels $env:MIVO_BAR_PROOF_PANELS"
}

$stdout = Join-Path $outFull "app.stdout.log"
$stderr = Join-Path $outFull "app.stderr.log"
$process = Start-Process -FilePath $ExePath -PassThru `
  -RedirectStandardOutput $stdout -RedirectStandardError $stderr
$failed = $false
try {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $process.Refresh()
    if ($process.HasExited) {
      Log "app exited early with code $($process.ExitCode)"
      if (Test-Path $stderr) { Get-Content $stderr -Tail 80 | ForEach-Object { Log "stderr: $_" } }
      throw "the app exited before the proof could run"
    }
    if ($process.MainWindowHandle -ne 0) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($process.MainWindowHandle -eq 0) { throw "the app never opened a window" }
  Log "window handle $($process.MainWindowHandle)"

  # Drive the app's own native play command and wait for the bar's artifacts.
  Log "harness start"
  node mivo-desktop/scripts/native-bar-proof.mjs 9222 $OutDir $MediaUrl | ForEach-Object { Log $_ }
  $harnessCode = $LASTEXITCODE
  Log "harness exit=$harnessCode"

  # The app window as the desktop sees it, while the app is still up: a
  # record, not the proof.
  try {
    [void][BarProofWin]::SetForegroundWindow($process.MainWindowHandle)
    Start-Sleep -Seconds 2
    $r = New-Object BarProofWin+RECT
    if ([BarProofWin]::GetWindowRect($process.MainWindowHandle, [ref]$r)) {
      $ww = $r.Right - $r.Left; $wh = $r.Bottom - $r.Top
      if ($ww -gt 0 -and $wh -gt 0) {
        $screen = New-Object System.Drawing.Bitmap $ww, $wh
        $g = [System.Drawing.Graphics]::FromImage($screen)
        $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $ww, $wh))
        $screen.Save((Join-Path $outFull "app-window.png"), [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose(); $screen.Dispose()
        Log "app window capture ${ww}x${wh} -> app-window.png (record only)"
      }
    }
  } catch {
    Log "app window capture skipped: $($_.Exception.Message)"
  }

  # Close the app and everything it started before touching its files: a
  # leftover WebView2 child keeps the step alive and a live process can hold
  # the screenshot open.
  Log "stopping the app"
  try { & taskkill /PID $process.Id /T /F 2>&1 | ForEach-Object { Log "taskkill: $_" } } catch { }
  $stopUntil = (Get-Date).AddSeconds(20)
  while (-not $process.HasExited -and (Get-Date) -lt $stopUntil) { Start-Sleep -Milliseconds 250; $process.Refresh() }
  Log "app exited=$($process.HasExited)"

  if ($harnessCode -ne 0) { throw "the bar proof harness failed with $harnessCode" }
  if (-not (Test-Path $shot)) { throw "no screenshot at $shot" }

  # ---- pixels, read from the real capture -----------------------------
  $copy = Join-Path $outFull "mivo-bar-readback.png"
  Copy-Item $shot $copy -Force
  Log "reading $copy"
  $bmp = [System.Drawing.Bitmap]::FromFile($copy)
  try {
    $w = $bmp.Width; $h = $bmp.Height
    Log "capture ${w}x${h}"
    # A video-only screenshot is the fixture's own 640x360. The window shot
    # is the OSD area, so a small capture means the OSD was not in it.
    if ($w -lt 800 -or $h -lt 500) {
      throw "capture is ${w}x${h}: that is the picture, not the window with the bar"
    }
    $report = Get-Content "$shot.json" -Raw | ConvertFrom-Json
    $barTop = [int]$report.bar_top
    $barHeight = [int]$report.bar_height
    Log "bar top=$barTop height=$barHeight"

    # 1. Mivo red in the bar: the play disc and the played part of the track.
    $red = 0
    $stepX = [Math]::Max(1, [int]($w / 400))
    $stepY = [Math]::Max(1, [int]($barHeight / 60))
    for ($x = 0; $x -lt $w; $x += $stepX) {
      for ($y = [Math]::Max(0, $barTop); $y -lt $h; $y += $stepY) {
        $c = $bmp.GetPixel($x, $y)
        if ($c.R -ge 205 -and $c.R -le 255 -and $c.G -ge 40 -and $c.G -le 105 -and $c.B -ge 50 -and $c.B -le 120) {
          $red++
        }
      }
    }
    Log "mivo-red samples in the bar=$red"

    # 2. The picture above the bar must be a picture, not a flat fill.
    $colours = @{}
    $picBottom = [Math]::Max(1, $barTop - [int]($barHeight * 0.6))
    for ($x = 0; $x -lt $w; $x += [Math]::Max(1, [int]($w / 40))) {
      for ($y = 0; $y -lt $picBottom; $y += [Math]::Max(1, [int]($picBottom / 24))) {
        $colours[$bmp.GetPixel($x, $y).ToArgb()] = $true
      }
    }
    Log "distinct colours in the picture area=$($colours.Keys.Count)"

    # 3. The bar's bed is dark, so the controls have contrast.
    $sum = 0; $n = 0
    for ($x = 4; $x -lt $w; $x += [Math]::Max(1, [int]($w / 60))) {
      for ($y = [Math]::Max(0, $h - [int]($barHeight * 0.35)); $y -lt $h; $y += 2) {
        $c = $bmp.GetPixel($x, $y)
        $sum += ($c.R + $c.G + $c.B) / 3
        $n++
      }
    }
    $mean = if ($n -gt 0) { [Math]::Round($sum / $n, 1) } else { 255 }
    Log "bar bed mean luminance=$mean"

    $problems = @()
    if ($red -lt 40) { $problems += "no Mivo red in the bar ($red samples)" }
    if ($colours.Keys.Count -lt 12) { $problems += "the picture area is flat ($($colours.Keys.Count) colours)" }
    if ($mean -gt 110) { $problems += "the bar bed is too bright (mean $mean)" }
    if ($problems.Count -gt 0) {
      throw "pixel checks failed: $($problems -join '; ')"
    }
    Log "PASS: Mivo red in the bar ($red samples), $($colours.Keys.Count) colours in the picture, bar bed mean $mean"
  } finally {
    $bmp.Dispose()
  }

} catch {
  $failed = $true
  Log "FAIL: $($_.Exception.Message)"
  if (Test-Path $stdout) { Get-Content $stdout -Tail 120 | ForEach-Object { Log "app: $_" } }
  if (Test-Path $stderr) { Get-Content $stderr -Tail 120 | ForEach-Object { Log "app-err: $_" } }
} finally {
  if ($process -and -not $process.HasExited) {
    try { & taskkill /PID $process.Id /T /F | Out-Null } catch { }
  }
}
if ($failed) { exit 1 }
Log "native bar proof complete"
