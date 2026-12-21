# Play proof on the Windows runner: the app measures the six rules itself
# and writes the block to its own log.
#
# Why launch arguments and not clicks: the app cannot be driven over the
# DevTools protocol here (wry overrides the WebView2 browser arguments, and
# Runtime 150+ ignores a debug port on an elevated host), and driving it by
# coordinates cost three runs of guessing where the search box and the Play
# button are. A proof run now names its title: --proof=series:<id>:<s>:<e>
# or --proof=movie:<id>. The app resolves the title, plays it for 65s,
# measures the six rules and writes the block.
#
# This script only launches, waits for the block in %APPDATA%\Mivo\crash.log,
# keeps the log and a screenshot, and reports what the block says.

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W3 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@

$out = "ci-play"
New-Item -ItemType Directory -Force $out | Out-Null
$log = "$out/ci-play.log"
function Log($m) { "$([DateTime]::UtcNow.ToString('o')) $m" | Tee-Object -FilePath $log -Append }
$script:crash = Join-Path $env:APPDATA "Mivo/crash.log"

function Shot($name) {
  $r = New-Object W3+RECT
  [void][W3]::GetWindowRect($script:hwnd, [ref]$r)
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  if ($w -le 0 -or $h -le 0) { Log "FAIL shot $name window rect empty"; return }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
  $bmp.Save("$out/$name.png", [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Log "shot $name ${w}x${h}"
}

$exe = Get-ChildItem "src-tauri/target/release/*.exe" |
  Where-Object { $_.Name -notmatch "setup|install" } | Select-Object -First 1
if (-not $exe) { Log "FAIL no built exe"; exit 1 }

# One title per launch: the proof measures one playback. Solo Leveling S1E2
# for the series lane, Your Name for the film lane, Dune Part Two for the
# live-action film lane (its providers refuse a datacenter IP, and that is
# recorded as the negative case rather than reported as a pass).
$targets = @(
  @{ label = "series"; arg = "--proof=series:tt21209804:1:2" },
  @{ label = "film"; arg = "--proof=movie:tt5311514" },
  @{ label = "negative"; arg = "--proof=movie:tt15239678" }
)

foreach ($t in $targets) {
  Get-Process mivo-desktop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  $webview = Join-Path $env:LOCALAPPDATA "com.mivo.desktop"
  if (Test-Path $webview) { Remove-Item $webview -Recurse -Force -ErrorAction SilentlyContinue }
  $mivoDir = Join-Path $env:APPDATA "Mivo"
  if (Test-Path $mivoDir) { Remove-Item $mivoDir -Recurse -Force -ErrorAction SilentlyContinue }
  Log "=== $($t.label) $($t.arg)"
  $p = Start-Process $exe.FullName -ArgumentList $t.arg -PassThru
  $script:hwnd = [IntPtr]::Zero
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    $p.Refresh()
    if ($p.HasExited) { Log "FAIL app exited code=$($p.ExitCode)"; break }
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $script:hwnd = $p.MainWindowHandle; break }
  }
  if ($script:hwnd -ne [IntPtr]::Zero) {
    [void][W3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1024, 720, 0x0040)
    [void][W3]::SetForegroundWindow($script:hwnd)
  }
  # The proof runs 65s after boot; the block follows immediately.
  $deadline = (Get-Date).AddSeconds(180)
  $block = $null
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    if (-not (Test-Path $script:crash)) { continue }
    $text = Get-Content $script:crash -Raw
    $m = [regex]::Match($text, "MIVO PLAYER PROOF[^\r\n]*")
    if ($m.Success) { $block = $m.Value; break }
    if ($text -match "proof-args reason=no-details") { $block = "NO DETAILS for $($t.arg)"; break }
  }
  if ($script:hwnd -ne [IntPtr]::Zero) { Shot "$($t.label)-frame" }
  if (Test-Path $script:crash) {
    Get-Content $script:crash -Tail 1500 | Out-File -Encoding utf8 "$out/$($t.label).applog.txt"
  }
  if ($block) {
    Log "RESULT $($t.label) BLOCK $block"
  } else {
    Log "RESULT $($t.label) NO-BLOCK within 180s"
  }
  Get-Process mivo-desktop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}

if (Test-Path $script:crash) { Copy-Item $script:crash "$out/app-crash.log" -Force }
Log "done"
