# The native player against a real provider stream, on the installed app.
#
# The standard this script enforces, in the order it can fail:
#   1. mivo-stream.localhost does not resolve on this machine (stated fact,
#      measured here, not read off the code).
#   2. An installer installs, and the installed Mivo.exe launches.
#   3. It plays a title through its own hunt - no configured stream, so the
#      stream carries a referer, so the proxy is in the path - with the
#      native engine on, which is the default.
#   4. mpv's own log, now written into crash.log, says the load succeeded:
#      a Playing: line, a video track, and no "mpv stopped on error".
#   5. The proxy line says the request arrived on the loopback door.
#   6. The window is not flat and changes between two captures three seconds
#      apart: a decoded, presented, moving picture.
#   7. The same title with the native engine off reaches a video frame, so
#      the HTML5 path is measured rather than assumed.
#
# The gate is the mechanism (controlled stream through the proxy); the
# real-provider passes are reported in full and never substituted.
param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$ProbeExePath,
  [string]$OutDir = "mivo-desktop/ci-shots/native-live",
  [string]$TitleArg = "series:tt2560140:1:1",
  [int]$PlaySeconds = 75
)

$ErrorActionPreference = "Stop"
$outFull = (New-Item -ItemType Directory -Force -Path $OutDir).FullName
$proofFile = Join-Path $outFull "native-live-proof.txt"
function Log([string]$m) {
  $line = "$(Get-Date -Format 'HH:mm:ss') $m"
  Write-Host $line
  Add-Content -Path $proofFile -Value $line
}

function Capture-Window([IntPtr]$handle, [string]$path) {
  Add-Type -AssemblyName System.Drawing
  $r = New-Object NativeRect
  if (-not [NativeWin]::GetWindowRect($handle, [ref]$r)) { throw "GetWindowRect failed" }
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  if ($w -le 0 -or $h -le 0) { throw "window rect is ${w}x${h}" }
  # A rect this small is a failed identification, not a small player: a grab
  # of it would measure nothing and be reported as a picture (run
  # 51631898844 photographed a 16x16 window).
  if ($w -lt 100 -or $h -lt 100) {
    Log "capture refused: window rect ${w}x${h} is under 100 px"
    return @{ w = $w; h = $h; refused = $true }
  }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  return @{ w = $w; h = $h }
}

# Where mpv actually is, and what the screen shows there. The picture is its
# own window (a child of the app window, or a top-level owned window), so the
# app window can never contain it: the gate reads this rectangle, and the
# app-window grab stays a record.
#
# The wait is on the thing being measured. The gate needs a picture that is
# MOVING, so this polls the rectangle until two grabs a fraction of a second
# apart differ, then takes the pair it will judge. Waiting for "video output
# exists" was the same mistake as a fixed sleep: run 51638285740 waited for
# VO: and photographed the fixture after it had already reached its end, so
# the pair was identical and the gate blamed the compositor.
function Save-Rect([int]$x, [int]$y, [int]$w, [int]$h, [string]$path) {
  Add-Type -AssemblyName System.Drawing
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size $w, $h))
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

function Grab-NativePicture([IntPtr]$appHandle, [string]$tag, [int]$ceilingSeconds = 60) {
  $shape = ""
  $win = [WinFind]::FindNative($appHandle, [uint32]$script:AppPid, [ref]$shape)
  if ($win -eq [IntPtr]::Zero) {
    Log "$tag native-window: none found (no child of the app window, no top-level window of this process named MivoNativeVideo)"
    return @{ found = $false }
  }
  $vis = [NativeWin]::IsWindowVisible($win)
  $r = New-Object NativeRect
  if (-not [NativeWin]::GetWindowRect($win, [ref]$r)) {
    Log "$tag native-window shape=$shape hwnd=$win rect=unreadable"
    return @{ found = $false }
  }
  $cw = $r.Right - $r.Left; $ch = $r.Bottom - $r.Top
  $origin = New-Object NativeRect
  [void][NativeWin]::ClientToScreen($appHandle, [ref]$origin)
  Log "$tag native-window shape=$shape hwnd=$win visible=$vis screen=$($r.Left),$($r.Top) size=${cw}x${ch} client=$($r.Left - $origin.Left),$($r.Top - $origin.Top)"
  if ($cw -lt 100 -or $ch -lt 100) {
    # A handle that resolves to a degenerate rect is a failed find, not a
    # small player: grabbing it would measure nothing and call it a picture.
    Log "$tag native-window: rect ${cw}x${ch} is under 100 px, treating this as a failed find"
    return @{ found = $false }
  }
  $a = Join-Path $outFull "$tag-video.png"
  $b = Join-Path $outFull "$tag-video-b.png"
  $probeA = Join-Path $outFull "$tag-motion-a.png"
  $probeB = Join-Path $outFull "$tag-motion-b.png"
  $motionSeen = $false
  $moved = 0.0
  $deadline = (Get-Date).AddSeconds($ceilingSeconds)
  while ((Get-Date) -lt $deadline) {
    Save-Rect $r.Left $r.Top $cw $ch $probeA
    Start-Sleep -Milliseconds 400
    Save-Rect $r.Left $r.Top $cw $ch $probeB
    $moved = Compare-Frames $probeA $probeB
    if ($moved -ge 0.002) { $motionSeen = $true; break }
  }
  Log "$tag native-window motion=$motionSeen probe-changed=$moved shape=$shape"
  $pairMoved = 0.0
  if ($motionSeen) {
    Save-Rect $r.Left $r.Top $cw $ch $a
    Start-Sleep -Milliseconds 700
    Save-Rect $r.Left $r.Top $cw $ch $b
    $pairMoved = Compare-Frames $a $b
    Log "$tag native-window pair-changed=$pairMoved -> $(Split-Path -Leaf $a) and $(Split-Path -Leaf $b)"
  } else {
    # No motion: keep the still as the artifact so the report can show what
    # was on the screen, and let the caller name which failure this is.
    Save-Rect $r.Left $r.Top $cw $ch $a
    Copy-Item $a $b -Force
  }
  $shapeA = Read-Shape $a
  return @{ found = $true; shape = $shape; w = $cw; h = $ch; a = $a; b = $b
    motion = $motionSeen; moved = $pairMoved; colours = $shapeA.colours; luminance = $shapeA.luminance }
}

function Read-Shape([string]$path) {
  $bmp = [System.Drawing.Bitmap]::FromFile($path)
  try {
    $colours = @{}
    $lum = 0.0
    $n = 0
    for ($y = 0; $y -lt $bmp.Height; $y += 4) {
      for ($x = 0; $x -lt $bmp.Width; $x += 4) {
        $c = $bmp.GetPixel($x, $y)
        $colours[$c.ToArgb()] = $true
        $lum += (0.2126 * $c.R + 0.7152 * $c.G + 0.0722 * $c.B)
        $n++
      }
    }
    return @{ colours = $colours.Keys.Count; luminance = [math]::Round($lum / [math]::Max(1, $n), 1) }
  } finally { $bmp.Dispose() }
}

function Compare-Frames([string]$a, [string]$b) {
  $ba = [System.Drawing.Bitmap]::FromFile($a)
  $bb = [System.Drawing.Bitmap]::FromFile($b)
  try {
    if ($ba.Width -ne $bb.Width -or $ba.Height -ne $bb.Height) { return 1.0 }
    $diff = 0; $n = 0
    for ($y = 0; $y -lt $ba.Height; $y += 4) {
      for ($x = 0; $x -lt $ba.Width; $x += 4) {
        $ca = $ba.GetPixel($x, $y); $cb = $bb.GetPixel($x, $y)
        $dr = [math]::Abs($ca.R - $cb.R)
        $dg = [math]::Abs($ca.G - $cb.G)
        $db = [math]::Abs($ca.B - $cb.B)
        if ($dr -gt 8 -or $dg -gt 8 -or $db -gt 8) { $diff++ }
        $n++
      }
    }
    return [math]::Round($diff / [math]::Max(1, $n), 4)
  } finally { $ba.Dispose(); $bb.Dispose() }
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct NativeRect { public int Left, Top, Right, Bottom; }
public class NativeWin {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, ref NativeRect r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string win);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref NativeRect p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, IntPtr extra);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
}
"@

function Move-Cursor([int]$x, [int]$y) {
  $sw = [NativeWin]::GetSystemMetrics(0); $sh = [NativeWin]::GetSystemMetrics(1)
  if ($sw -le 1) { $sw = 1920 }; if ($sh -le 1) { $sh = 1080 }
  $nx = [uint32]([math]::Max(0, [math]::Min(65535, [math]::Round($x * 65535 / ($sw - 1)))))
  $ny = [uint32]([math]::Max(0, [math]::Min(65535, [math]::Round($y * 65535 / ($sh - 1)))))
  [NativeWin]::mouse_event(0x8001, $nx, $ny, 0, [IntPtr]::Zero)
}

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinFind {
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string win);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  // The native picture is a child of the app window today. Muse is changing
  // how it is hosted, so this looks for both shapes and says which it found:
  // a child of the app window first, then a top-level window owned by the
  // app's process that names itself as ours.
  public static IntPtr FindNative(IntPtr appHwnd, uint pid, out string shape) {
    shape = "";
    IntPtr child = FindWindowEx(appHwnd, IntPtr.Zero, "MivoNativeVideo", null);
    if (child != IntPtr.Zero) { shape = "child-of-app"; return child; }
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr p) {
      uint wpid; GetWindowThreadProcessId(h, out wpid);
      if (wpid != pid) return true;
      var cls = new StringBuilder(256); GetClassName(h, cls, 256);
      var title = new StringBuilder(256); GetWindowText(h, title, 256);
      bool ours = cls.ToString() == "MivoNativeVideo" || title.ToString().IndexOf("Mivo Native", StringComparison.OrdinalIgnoreCase) >= 0;
      if (!ours) return true;
      found = h; return false;
    }, IntPtr.Zero);
    if (found != IntPtr.Zero) {
      shape = GetWindow(found, 4) != IntPtr.Zero ? "owned-top-level" : "top-level";
      return found;
    }
    return IntPtr.Zero;
  }
}
"@

function Start-App([string]$exe, [string]$exeArgs, [string]$tag, [string]$cdpPort) {
  $stdout = Join-Path $outFull "$tag.stdout.log"
  $stderr = Join-Path $outFull "$tag.stderr.log"
  if ($cdpPort) { $env:MIVO_CDP_PORT = $cdpPort } else { Remove-Item Env:MIVO_CDP_PORT -ErrorAction SilentlyContinue }
  $p = Start-Process -FilePath $exe -ArgumentList $exeArgs -PassThru `
    -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $script:AppPid = [uint32]$p.Id
  $until = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $until) {
    $p.Refresh()
    if ($p.HasExited) {
      Log "$tag exited early code=$($p.ExitCode)"
      if (Test-Path $stderr) { Get-Content $stderr -Tail 40 | ForEach-Object { Log "$tag stderr: $_" } }
      throw "${tag}: the app exited before the proof could run"
    }
    if ($p.MainWindowHandle -ne 0) { return $p }
    Start-Sleep -Milliseconds 500
  }
  throw "${tag}: the app never opened a window"
}

function Stop-App($p, [string]$tag) {
  Log "$tag stopping"
  try { & taskkill /PID $p.Id /T /F 2>&1 | ForEach-Object { Log "$tag taskkill: $_" } } catch { }
  $until = (Get-Date).AddSeconds(20)
  while (-not $p.HasExited -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 250; $p.Refresh() }
  Log "$tag exited=$($p.HasExited)"
}

$failed = @()
$reported = @()

# ---- 1. the mechanism, as a measured fact ------------------------------
$dns = $null
try { $dns = Resolve-DnsName -Name "mivo-stream.localhost" -ErrorAction Stop } catch { $dns = $null }
if ($dns) {
  Log "mivo-stream.localhost RESOLVED on this runner: $(($dns | ForEach-Object { $_.IPAddress }) -join ',')"
  $failed += "mivo-stream.localhost resolved, so this run does not reproduce his case"
} else {
  Log "mivo-stream.localhost does not resolve on this runner (Resolve-DnsName: no record)"
}
$nslookup = (& nslookup mivo-stream.localhost 2>&1 | Out-String)
Log "nslookup: $(($nslookup -split "`n" | Where-Object { $_ -match 'can.t find|NXDOMAIN|Non-existent' } | Select-Object -First 1))"

# ---- 2. install, and find what the installer delivered -----------------
if (-not (Test-Path $InstallerPath)) { throw "installer not found: $InstallerPath" }
Log "installer $((Get-Item $InstallerPath).Name) bytes=$((Get-Item $InstallerPath).Length)"
$install = Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait -PassThru
Log "silent install exit=$($install.ExitCode)"

$roots = @(
  (Join-Path $env:LOCALAPPDATA "Mivo"),
  (Join-Path $env:LOCALAPPDATA "Programs\Mivo"),
  (Join-Path $env:ProgramFiles "Mivo"),
  (Join-Path ${env:ProgramFiles(x86)} "Mivo")
) | Where-Object { $_ }
$installed = $null
$until = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $until -and -not $installed) {
  foreach ($root in $roots) {
    if (-not (Test-Path $root)) { continue }
    $found = Get-ChildItem -Path $root -Filter "mivo*.exe" -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notmatch 'uninstall|setup' } | Select-Object -First 1
    if ($found) { $installed = $found; break }
  }
  if (-not $installed) { Start-Sleep -Seconds 3 }
}
if (-not $installed) { throw "no mivo*.exe appeared under: $($roots -join ' | ')" }
$installDir = Split-Path -Parent $installed.FullName
Log "installed exe=$($installed.FullName) bytes=$($installed.Length)"
$dll = Join-Path $installDir "libmpv-2.dll"
Log "libmpv beside the exe: $(Test-Path $dll)"
if (-not (Test-Path $dll)) { $failed += "the installer did not put libmpv-2.dll beside Mivo.exe" }

$crashLog = Join-Path $env:APPDATA "Mivo\crash.log"
Remove-Item $crashLog -ErrorAction SilentlyContinue


# ---- 2b. the mechanism pass: controlled stream, through the proxy -----
# A real provider refusing a datacenter IP proves nothing about the app,
# and a provider accepting one proves it only by luck. So the gate is the
# mechanism: a stream under our control that 403s without its Referer,
# played by the installed app through the proxy and the loopback door.
# The real-provider passes below still run and still gate: the
# mechanism pass is additional evidence, never a substitute.
$proofReferer = "https://proof.invalid/watch"
$portFile = Join-Path $outFull "proof-stream.port"
Remove-Item $portFile -ErrorAction SilentlyContinue
$serverOut = Join-Path $outFull "proof-stream-server.log"
$server = Start-Process -FilePath "node" -PassThru -RedirectStandardOutput $serverOut -ArgumentList @(
  "mivo-desktop/scripts/proof-stream-server.mjs",
  "mivo-desktop/tests/media/hls-ar-two",
  $portFile,
  $proofReferer,
  "6")
$until = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $until -and -not (Test-Path $portFile)) { Start-Sleep -Milliseconds 250 }
if (-not (Test-Path $portFile)) { throw "proof stream server never wrote its port" }
$streamPort = (Get-Content $portFile -Raw).Trim()
# The proxy's SSRF guard rightly refuses loopback/private upstreams, so a
# controlled stream on 127.0.0.1 can never pass through it (run
# 51621569339: bad stream url, 502 by design). A public-looking name
# bound to this machine in hosts passes the guard's text check, resolves
# locally only here, and the server still 403s without the Referer, so
# the request is still forced through the proxy.
$hostsFile = Join-Path $env:SystemRoot "System32\drivers\etc\hosts"
if (-not (Select-String -Path $hostsFile -Pattern "proof\.mivo\.test" -Quiet)) {
  Add-Content -Path $hostsFile -Value "127.0.0.1 proof.mivo.test"
}
Log "mechanism: hosts entry proof.mivo.test -> 127.0.0.1"
$proofStream = "http://proof.mivo.test:$streamPort/master.m3u8"
Log "mechanism: controlled stream $proofStream (403 without referer)"
try {
  Invoke-WebRequest -Uri $proofStream -UseBasicParsing -TimeoutSec 5 | Out-Null
  $failed += "mechanism: controlled stream answered without a referer, so it does not prove the proxy path"
} catch {
  Log "mechanism: direct fetch without referer refused as designed ($($_.Exception.Message))"
}
# NOT asking for mpv's own screenshot here on purpose. The bar's proof hook
# sets keep-open, seeks to the middle and PAUSES the file (mivo_bar.lua
# arm_proof), so a pass that asks for a shot can never show a moving
# picture. This pass gates on motion, so it does not ask; the geometry pass
# does, because it only needs an artifact.
$mech = Start-App -exe $installed.FullName -exeArgs "--proof-stream=$proofStream --proof-referer=$proofReferer" -tag "mechanism"
[void][NativeWin]::SetForegroundWindow($mech.MainWindowHandle)
Log "mechanism: window $($mech.MainWindowHandle), waiting for mpv to initialise video output"
# Not a sleep: the pass depends on mpv reaching video output, so it waits for
# the line that says so. The app took 21.6 s to the first request in one run
# and 25.1 s in the next, so any fixed wait either straddles it or wastes the
# run. A ceiling of 60 s turns a stall into a named failure.
$mechStart = Get-Date
$mechVoSeen = $false
$mechCeiling = $mechStart.AddSeconds(60)
while ((Get-Date) -lt $mechCeiling) {
  if ((Test-Path $crashLog) -and (Select-String -Path $crashLog -Pattern 'VO: \[' -Quiet -ErrorAction SilentlyContinue)) {
    $mechVoSeen = $true; break
  }
  Start-Sleep -Milliseconds 500
}
if ($mechVoSeen) {
  Log "mechanism: video output initialised $([int]((Get-Date) - $mechStart).TotalSeconds)s after the window appeared"
} else {
  Log "mechanism: no VO: line within 60 s of the window appearing"
  $failed += "mechanism: the controlled stream never reached video output within 60 s of launch (no VO: line in crash.log)"
}
Start-Sleep -Seconds 1
$ma = Join-Path $outFull "mechanism-frame-a.png"
$mb = Join-Path $outFull "mechanism-frame-b.png"
# Record only, not the proof: the picture is its own window, so this grab
# cannot contain it once the app hosts it as a top-level window.
$msize = Capture-Window $mech.MainWindowHandle $ma
Log "mechanism: app window capture (record only, not the proof) $($msize.w)x$($msize.h) -> mechanism-frame-a.png"
$mechPic = Grab-NativePicture $mech.MainWindowHandle "mechanism"
[void](Capture-Window $mech.MainWindowHandle $mb)
$mechMpv = Join-Path $outFull "mechanism-mpv.png"
if (Test-Path $mechMpv) { Log "mechanism: mpv's own screenshot $((Get-Item $mechMpv).Length) bytes -> mechanism-mpv.png" }
else { Log "mechanism: no mpv screenshot, not requested: the proof hook pauses playback and this pass gates on motion" }
Stop-App $mech "mechanism"
# The gate: the video window's own rectangle, as the desktop shows it. A
# correct grab has a moving 640x360 picture in it. Red here is meaningful:
# it means the picture is drawn somewhere the screen does not show.
if (-not $mechPic.found) {
  $failed += "mechanism: no native player window was found, so there was nothing on the screen to photograph"
} elseif (-not $mechPic.motion) {
  # Two different failures, two different lines: a rect with no picture in
  # it, and a rect whose picture had already stopped when it was sampled.
  if ($mechPic.colours -lt 8 -or $mechPic.luminance -lt 8) {
    $failed += "mechanism: the video rect holds no picture (colours=$($mechPic.colours) luminance=$($mechPic.luminance)): it is not on the screen"
  } else {
    $failed += "mechanism: the clip ended before it could be sampled: the video rect shows a still picture (colours=$($mechPic.colours) luminance=$($mechPic.luminance)) and no motion in the wait"
  }
} else {
  Log "mechanism: video-rect grab shape=$($mechPic.shape) $($mechPic.w)x$($mechPic.h) colours=$($mechPic.colours) luminance=$($mechPic.luminance) changed=$($mechPic.moved)"
  if ($mechPic.colours -lt 8) { $failed += "mechanism: the video rect is flat ($($mechPic.colours) colours), so the picture is not on the screen" }
  if ($mechPic.luminance -lt 8) { $failed += "mechanism: the video rect is black (mean luminance $($mechPic.luminance)), so the picture is drawn but not composited" }
  if ($mechPic.moved -lt 0.002) { $failed += "mechanism: the picture stopped between the two grabs (changed=$($mechPic.moved))" }
  # The bar: mpv draws Mivo's bar inside the picture and its own report says
  # where. Without a bar inside the picture, the only controls left are the
  # app's HTML ones, which sit inside this same rect and cannot be on screen.
  $mechReport = "$mechMpv.json"
  if (Test-Path $mechReport) {
    try {
      $rep = Get-Content $mechReport -Raw | ConvertFrom-Json
      Log "mechanism: mpv bar bar_top=$($rep.bar_top) bar_height=$($rep.bar_height) tier=$($rep.tier) time=$($rep.time_pos)/$($rep.duration)"
      if (-not ($rep.bar_height -gt 0)) { $failed += "mechanism: mpv reports no bar inside the picture (bar_height=$($rep.bar_height))" }
    } catch { Log "mechanism: mpv report unreadable, so the bar was not measured" }
  } else {
    Log "mechanism: no mpv report beside its screenshot, so the bar was not measured"
  }
}
if (Test-Path $crashLog) {
  Copy-Item $crashLog (Join-Path $outFull "crash.log.mechanism") -Force
  $mlog = Get-Content $crashLog
  $mplaying = @($mlog | Where-Object { $_ -match 'mpv:' -and $_ -match 'Playing:' })
  # mpv's own load proof. This build does not print a Playing: banner at
  # all (run 51626132110 has 30 mpv lines and none of them is one), and it
  # names the track as "Video  --vid=1 (h264 ... 640x360 25 fps)" rather
  # than the older "(+) Video". Both patterns stay ASCII on purpose:
  # Windows PowerShell reads this file without a BOM, so a literal bullet
  # cannot be relied on here.
  $mvideo = @($mlog | Where-Object { $_ -match 'mpv:' -and $_ -match 'Video\s+--vid=' })
  $mvo = @($mlog | Where-Object { $_ -match 'VO: \[' })
  $merrored = @($mlog | Where-Object { $_ -match 'mpv stopped on error' })
  $mdoor = @($mlog | Where-Object { $_ -match 'loopback\] in kind=stream' })
  $mbound = @($mlog | Where-Object { $_ -match 'loopback\] listening port=' })
  Log "mechanism: mpv Playing: lines=$($mplaying.Count) video-track lines=$($mvideo.Count) vo lines=$($mvo.Count) mpv-errors=$($merrored.Count) loopback-stream-requests=$($mdoor.Count) listener-bound=$($mbound.Count)"
  $mplaying | Select-Object -Last 2 | ForEach-Object { Log "mechanism log: $_" }
  $mvideo | Select-Object -First 2 | ForEach-Object { Log "mechanism track: $_" }
  $mvo | Select-Object -First 1 | ForEach-Object { Log "mechanism vo: $_" }
  $mdoor | Select-Object -First 3 | ForEach-Object { Log "mechanism log: $_" }
  if (-not $mbound.Count) { $failed += "mechanism: the loopback listener never bound" }
  if (-not $mvideo.Count) { $failed += "mechanism: mpv never named a video track, so it never opened the controlled stream" }
  if ($merrored.Count) { $failed += "mechanism: mpv stopped on an error ($($merrored[0]))" }
  if ($mdoor.Count -lt 2) { $failed += "mechanism: playlist children did not come back through the loopback door (requests=$($mdoor.Count))" }
} else {
  $failed += "mechanism: no crash.log was written at $crashLog"
}
Remove-Item $crashLog -ErrorAction SilentlyContinue

# ---- 3. the native pass, real provider --------------------------------
# Same reason as the mechanism pass: the proof hook pauses, and this pass
# gates on motion.
$app = Start-App -exe $installed.FullName -exeArgs "--proof=$TitleArg" -tag "native"
[void][NativeWin]::SetForegroundWindow($app.MainWindowHandle)
Log "native: window $($app.MainWindowHandle), playing $TitleArg, waiting for mpv to name a video track (ceiling $PlaySeconds s)"
# Same shape as the mechanism pass: wait for the event the pass depends on,
# with the play window as the ceiling, and say so when it is not reached.
$nativeStart = Get-Date
$nativeTrackSeen = $false
$nativeCeiling = $nativeStart.AddSeconds($PlaySeconds)
while ((Get-Date) -lt $nativeCeiling) {
  if ((Test-Path $crashLog) -and (Select-String -Path $crashLog -Pattern 'Video\s+--vid=' -Quiet -ErrorAction SilentlyContinue)) {
    $nativeTrackSeen = $true; break
  }
  Start-Sleep -Milliseconds 500
}
if ($nativeTrackSeen) {
  Log "native: mpv named a video track $([int]((Get-Date) - $nativeStart).TotalSeconds)s after the window appeared"
} else {
  Log "native: mpv named no video track within $PlaySeconds s"
  $failed += "native: mpv named no video track within $PlaySeconds s of launch, so there was nothing to photograph"
}
Start-Sleep -Seconds 1
$a = Join-Path $outFull "native-frame-a.png"
$b = Join-Path $outFull "native-frame-b.png"
$size = Capture-Window $app.MainWindowHandle $a
Log "native: app window capture (record only, not the proof) $($size.w)x$($size.h) -> native-frame-a.png"
$natPic = Grab-NativePicture $app.MainWindowHandle "native"
[void](Capture-Window $app.MainWindowHandle $b)
$natMpv = Join-Path $outFull "native-mpv.png"
if (Test-Path $natMpv) { Log "native: mpv's own screenshot $((Get-Item $natMpv).Length) bytes -> native-mpv.png" }
else { Log "native: no mpv screenshot, not requested: the proof hook pauses playback and this pass gates on motion" }
Stop-App $app "native"

if (-not $natPic.found) {
  $failed += "native: no native player window was found, so there was nothing on the screen to photograph"
} elseif (-not $natPic.motion) {
  if ($natPic.colours -lt 8 -or $natPic.luminance -lt 8) {
    $failed += "native: the video rect holds no picture (colours=$($natPic.colours) luminance=$($natPic.luminance)): it is not on the screen"
  } else {
    $failed += "native: the clip ended before it could be sampled: the video rect shows a still picture (colours=$($natPic.colours) luminance=$($natPic.luminance)) and no motion in the wait"
  }
} else {
  Log "native: video-rect grab shape=$($natPic.shape) $($natPic.w)x$($natPic.h) colours=$($natPic.colours) luminance=$($natPic.luminance) changed=$($natPic.moved)"
  if ($natPic.colours -lt 8) { $failed += "native: the video rect is flat ($($natPic.colours) colours), so the picture is not on the screen" }
  if ($natPic.luminance -lt 8) { $failed += "native: the video rect is black (mean luminance $($natPic.luminance)), so the picture is drawn but not composited" }
  if ($natPic.moved -lt 0.002) { $failed += "native: the picture stopped between the two grabs (changed=$($natPic.moved))" }
}

if (Test-Path $crashLog) {
  Copy-Item $crashLog (Join-Path $outFull "crash.log.native") -Force
  $log = Get-Content $crashLog
  $playing = @($log | Where-Object { $_ -match 'mpv:' -and $_ -match 'Playing:' })
  # Same two lines the mechanism pass gates on; see the note there.
  $video = @($log | Where-Object { $_ -match 'mpv:' -and $_ -match 'Video\s+--vid=' })
  $vo = @($log | Where-Object { $_ -match 'VO: \[' })
  $errored = @($log | Where-Object { $_ -match 'mpv stopped on error' })
  $door = @($log | Where-Object { $_ -match 'loopback\] in kind=stream' })
  $bound = @($log | Where-Object { $_ -match 'loopback\] listening port=' })
  Log "native: mpv Playing: lines=$($playing.Count) video-track lines=$($video.Count) vo lines=$($vo.Count) mpv-errors=$($errored.Count) loopback-stream-requests=$($door.Count) listener-bound=$($bound.Count)"
  $playing | Select-Object -Last 2 | ForEach-Object { Log "native log: $_" }
  $video | Select-Object -First 2 | ForEach-Object { Log "native track: $_" }
  $vo | Select-Object -First 1 | ForEach-Object { Log "native vo: $_" }
  $door | Select-Object -First 3 | ForEach-Object { Log "native log: $_" }
  $errored | ForEach-Object { Log "native error: $_" }
  if (-not $bound.Count) { $failed += "native: the loopback listener never bound (no 'loopback\] listening port=' line)" }
  if (-not $vo.Count) { $failed += "native: mpv never initialised video output (no VO: line)" }
  if ($errored.Count) { $failed += "native: mpv stopped on an error ($($errored[0]))" }
  if (-not $door.Count) { $failed += "native: no stream request reached the loopback door, so the proxy was not in the path" }
  $refused = @($log | Where-Object { $_ -match 'proxy-fail|extract-fail|403' })
  if ($refused.Count) {
    $refused | Select-Object -First 5 | ForEach-Object { Log "native refusal: $_" }
    $failed += "native: the provider or CDN refused this runner ($($refused.Count) lines); the proof stops here rather than substituting a fixture"
  }
} else {
  $failed += "native: no crash.log was written at $crashLog"
}

# ---- 4. the HTML5 pass, same title, engine off -------------------------
# Each pass gets its own log. Without this the native pass's loopback lines
# were still in crash.log when the mechanism-html5 pass copied it, so its
# door count included two requests that pass never made (run 51626132110).
Remove-Item $crashLog -ErrorAction SilentlyContinue
$probe = $ProbeExePath
if (-not (Test-Path $probe)) { throw "probe exe not found: $probe" }
# Run the debug-port build from the installed directory so it sits beside the
# installer's own libmpv-2.dll and resources. The installer's exe is the same
# code without the devtools port; this pass needs the port to change a setting.
$probeLocal = Join-Path $installDir "mivo-desktop-probe.exe"
Copy-Item $probe $probeLocal -Force

# ---- 3b. where the picture is: measured, never gated --------------------
# The route and #player's rect can only be read over CDP, and the installer
# build has no port, so this pass runs the devtools-port build from the
# installed directory: same source, native engine on, same controlled
# stream. It answers one question and asserts nothing: is the picture drawn
# somewhere the screen grab cannot see it, or is there no picture at all?
Remove-Item $crashLog -ErrorAction SilentlyContinue
# No bar-proof shot in this pass: that hook pauses playback, which made
# the click assertion below measure a paused player and call it dead.
# The runner display is shorter than the default window: the control row
# sat below the screen (play at screen y=810) and OS clicks landed
# nowhere. Size the proof window to fit the display it is clicked on.
$env:MIVO_WINDOW_SIZE = "960x640"
# State the fixture's real length in this pass's own log and refuse to
# start a measurement it can outlast. A fixture ending mid-pass produces
# a red line that looks like the app's fault; that has already cost a run.
# Invoke-WebRequest hands back byte[] for content types it does not
# recognise as text (HLS among them); a regex over that matches the string
# "System.Byte[]" and measures a 144 s fixture as 0 s (run 51688654977).
# Decode first, assert it is a playlist, and only then count durations.
# A measurement that cannot be read is its own named failure and the
# click/fail-card passes still run: one reading bug must not suppress
# the evidence this pass exists to produce.
$clickBudgetSeconds = 90
$fixtureSeconds = $null
try {
  $fixtureRaw = (Invoke-WebRequest -Uri ($proofStream -replace "master\.m3u8$", "stream_video.m3u8") `
    -Headers @{ Referer = $proofReferer } -UseBasicParsing -TimeoutSec 5).Content
  if ($fixtureRaw -is [byte[]]) {
    $fixtureText = [System.Text.Encoding]::UTF8.GetString($fixtureRaw)
  } elseif ($fixtureRaw -is [string]) {
    $fixtureText = $fixtureRaw
  } else {
    $fixtureType = if ($null -eq $fixtureRaw) { "null" } else { $fixtureRaw.GetType().FullName }
    throw "playlist reader returned $fixtureType, not text"
  }
  if (-not $fixtureText.StartsWith("#EXTM3U")) {
    throw "playlist body does not start with #EXTM3U"
  }
  $fixtureSeconds = 0.0
  foreach ($m in [regex]::Matches($fixtureText, "(?m)^#EXTINF:([0-9.]+),")) {
    $fixtureSeconds += [double]$m.Groups[1].Value
  }
  if ($fixtureSeconds -le 0) {
    throw "playlist parsed as text but carries no #EXTINF durations"
  }
} catch {
  $fixtureSeconds = $null
  $failed += "geometry: fixture duration could not be measured ($($_.Exception.Message)); click and fail-card passes still run, but this run cannot prove the fixture outlasts them"
  Log "geometry: fixture duration=unmeasured click-pass-budget=${clickBudgetSeconds}s ($($_.Exception.Message))"
}
if ($null -ne $fixtureSeconds) {
  Log "geometry: fixture duration=$([math]::Round($fixtureSeconds, 1))s click-pass-budget=${clickBudgetSeconds}s"
  if ($fixtureSeconds -lt $clickBudgetSeconds) {
    throw "geometry: fixture lasts $([math]::Round($fixtureSeconds, 1))s, shorter than the ${clickBudgetSeconds}s click-pass budget; refusing to start a measurement it can outlast"
  }
}
$geo = Start-App -exe $probeLocal -exeArgs "--proof-stream=$proofStream --proof-referer=$proofReferer" -tag "geometry" -cdpPort "9222"
[void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
Log "geometry: window $($geo.MainWindowHandle), waiting for mpv to draw a picture"
# Waits for the two things this pass measures: mpv's own window and mpv's own
# screenshot. mpv writes that screenshot when it has a picture, so its
# existence is the signal; the ceiling makes a stall a named line.
$geoStart = Get-Date
$geoCeiling = $geoStart.AddSeconds(60)
$geoShot = Join-Path $outFull "geometry-mpv.png"
while ((Get-Date) -lt $geoCeiling) {
  $shapeNow = ""
  $win = [WinFind]::FindNative($geo.MainWindowHandle, [uint32]$script:AppPid, [ref]$shapeNow)
  $voSeen = (Test-Path $crashLog) -and (Select-String -Path $crashLog -Pattern 'VO: \[' -Quiet -ErrorAction SilentlyContinue)
  if ($win -ne [IntPtr]::Zero -and $voSeen) { break }
  Start-Sleep -Milliseconds 500
}
Log "geometry: waited $([int]((Get-Date) - $geoStart).TotalSeconds)s for the native window and video output"
try {
  & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "geometry harness: $_" }
} catch { Log "geometry harness threw: $($_.Exception.Message)" }
# The click assertion every earlier gate lacked: 1.8.189 proved pixels
# and reached his machine with a picture no click could touch. A real
# OS click on the play button (not CDP input, which bypasses window
# hit-testing) must pause the clock the app row paints.
try {
  $geoJson = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
  if (-not $geoJson.play) { $failed += "click: no play button rect in geometry.json" }
  elseif ($geoJson.ctlDisplay -eq "none") { $failed += "click: the control row is display:none on the native path" }
  else {
    $origin = New-Object NativeRect
    [void][NativeWin]::ClientToScreen($geo.MainWindowHandle, [ref]$origin)
    $cx = $origin.Left + [int](($geoJson.play.x + $geoJson.play.w / 2) * $geoJson.dpr)
    $cy = $origin.Top + [int](($geoJson.play.y + $geoJson.play.h / 2) * $geoJson.dpr)
    # Control case first: a real click outside the picture rect (the
    # empty right end of the header strip) must change nothing - the
    # clock keeps moving. Without it a stopped clock could be a dead
    # player, and a pass would prove only that some click happened.
    $ctlX = $origin.Left + [int](($geoJson.inner.w - 24) * $geoJson.dpr)
    $ctlY = $origin.Top + [int](24 * $geoJson.dpr)
    Log "click-control: OS click outside picture at screen $ctlX,$ctlY time-before=$($geoJson.timeText)"
    [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
    [void][NativeWin]::SetCursorPos($ctlX, $ctlY)
    Start-Sleep -Milliseconds 300
    [NativeWin]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 80
    [NativeWin]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Seconds 2
    & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click-control harness: $_" }
    $ctlAfter = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
    Log "click-control: time after=$ctlAfter"
    if (-not $ctlAfter -or $ctlAfter -eq $geoJson.timeText) {
      $failed += "click-control: the clock stopped after a click outside the picture ($($geoJson.timeText) -> $ctlAfter), so the harness is not clicking where it thinks"
    }
    # The control case and its geometry reads outlast the idle timer, so
    # the row can be opacity:0 / pointer-events:none by now. A real cursor
    # sweep across the row is the user action that wakes it; wait until
    # geometry says the row accepts pointers before the OS click, instead
    # of clicking a faded row and calling the button dead.
    $wakeGeo = $null
    $wakeCeiling = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $wakeCeiling) {
      [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
      foreach ($dx in @(140, 70, 0, 70, 0)) {
        [void][NativeWin]::SetCursorPos(($cx + $dx), $cy)
        Move-Cursor ($cx + $dx) $cy
        Start-Sleep -Milliseconds 80
      }
      & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click-wake harness: $_" }
      $wakeGeo = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
      Log "click-wake: idle=$($wakeGeo.idle) atPlay=$($wakeGeo.atPlay | ConvertTo-Json -Compress) time=$($wakeGeo.timeText)"
      if (-not $wakeGeo.idle -and $wakeGeo.atPlay -and
          [double]$wakeGeo.atPlay.ctlOpacity -gt 0.9 -and
          $wakeGeo.atPlay.ctlPointer -ne "none") { break }
    }
    if (-not $wakeGeo -or $wakeGeo.idle -or -not $wakeGeo.atPlay -or
        [double]$wakeGeo.atPlay.ctlOpacity -le 0.9 -or
        $wakeGeo.atPlay.ctlPointer -eq "none") {
      $failed += "click-wake: the control row never became pointer-accepting after a real cursor sweep (idle=$($wakeGeo.idle) atPlay=$($wakeGeo.atPlay | ConvertTo-Json -Compress))"
    }
    $ctlAfter = $wakeGeo.timeText
    Log "click: OS click on play at screen $cx,$cy time-before=$ctlAfter"
    $diag = "play=$($geoJson.play | ConvertTo-Json -Compress) inner=$($geoJson.inner | ConvertTo-Json -Compress) dpr=$($geoJson.dpr) origin=$($origin.Left),$($origin.Top) class=$($geoJson.playerClass) atPlay=$($wakeGeo.atPlay | ConvertTo-Json -Compress)"
    Write-Host "::warning title=click-diag::$($diag -replace '%', '%25')"
    [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
    [void][NativeWin]::SetCursorPos($cx, $cy)
    Move-Cursor $cx $cy
    Start-Sleep -Milliseconds 300
    [NativeWin]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 80
    [NativeWin]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Seconds 2
    & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
    $after1 = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
    Start-Sleep -Seconds 2
    & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
    $after2 = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
    Log "click: time after click=$after1 two-seconds-later=$after2"
    if (-not $after1 -or $after1 -ne $after2) {
      $failed += "click: the clock kept moving after an OS click on play ($after1 -> $after2), so the button is covered or dead"
    }
    $pauseLines = @()
    if (Test-Path $crashLog) {
      $pauseLines = @(Get-Content $crashLog | Where-Object { $_ -match 'native-pause state=paused' })
    }
    Log "click: native-pause paused lines=$($pauseLines.Count)"
    if (-not $pauseLines.Count) {
      $failed += "click: no 'native-pause state=paused' line in crash.log, so paused cannot be told from dead"
    }
    function Click-At([int]$x, [int]$y) {
      [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
      # Arrive like a hand, not a teleport: the idle row and the forwarded
      # picture pointer both wake on movement, and SetCursorPos alone was
      # not reliably delivered as mousemove on the runner.
      foreach ($dx in @(90, 45, 0)) {
        [void][NativeWin]::SetCursorPos(($x + $dx), $y)
        Move-Cursor ($x + $dx) $y
        Start-Sleep -Milliseconds 80
      }
      Start-Sleep -Milliseconds 300
      [NativeWin]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 80
      [NativeWin]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
      Start-Sleep -Seconds 2
      & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
      return (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
    }
    # Resume from the same button: pause alone could be a dead player.
    $resumed1 = Click-At $cx $cy
    Start-Sleep -Seconds 2
    & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
    $resumed2 = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
    Log "click-resume: time=$resumed1 two-seconds-later=$resumed2"
    if (-not $resumed2 -or $resumed1 -eq $resumed2) {
      $failed += "click-resume: the clock did not move after a second OS click on play ($resumed1 -> $resumed2)"
    }
    # The picture itself: click-through must reach the app surface and
    # toggle pause, then resume. This is the click he makes on a film.
    $shapePic = ""
    $picWin = [WinFind]::FindNative($geo.MainWindowHandle, [uint32]$script:AppPid, [ref]$shapePic)
    if ($picWin -eq [IntPtr]::Zero) {
      $failed += "click-picture: native window vanished before the picture click"
    } else {
      $pr = New-Object NativeRect
      [void][NativeWin]::GetWindowRect($picWin, [ref]$pr)
      $px = [int](($pr.Left + $pr.Right) / 2); $py = [int](($pr.Top + $pr.Bottom) / 2)
      Log "click-picture: OS click at picture centre $px,$py shape=$shapePic"
      $picPaused1 = Click-At $px $py
      Start-Sleep -Seconds 2
      & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
      $picPaused2 = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
      Log "click-picture: time=$picPaused1 two-seconds-later=$picPaused2"
      if (-not $picPaused1 -or $picPaused1 -ne $picPaused2) {
        $failed += "click-picture: clicking the picture did not pause ($picPaused1 -> $picPaused2), so hit-testing still stops at the native window"
      }
      $picResumed1 = Click-At $px $py
      Start-Sleep -Seconds 2
      & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "click harness: $_" }
      $picResumed2 = (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json).timeText
      Log "click-picture-resume: time=$picResumed1 two-seconds-later=$picResumed2"
      if (-not $picResumed2 -or $picResumed1 -eq $picResumed2) {
        $failed += "click-picture-resume: clicking the picture again did not resume ($picResumed1 -> $picResumed2)"
      }
      # Hover over the picture must wake the HTML row (forwarded move).
      # First prove the row actually went idle; waking an awake row would
      # pass without any forwarded pointer reaching the app.
      $idleGeo = $null
      $idleCeiling = (Get-Date).AddSeconds(10)
      while ((Get-Date) -lt $idleCeiling) {
        Start-Sleep -Seconds 1
        & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "hover-idle harness: $_" }
        $idleGeo = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
        if ($idleGeo.idle) { break }
      }
      Log "hover-idle: idle=$($idleGeo.idle) class=$($idleGeo.playerClass)"
      if (-not $idleGeo.idle) { $failed += "hover: controls never went idle, so hover wake was not measured" }
      # Sweep across the picture with real move events; a teleport to the
      # centre proved nothing about forwarded hover on the runner.
      [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
      foreach ($dx in @(-160, -80, 0, 80, 0)) {
        [void][NativeWin]::SetCursorPos(($px + $dx), $py)
        Move-Cursor ($px + $dx) $py
        Start-Sleep -Milliseconds 120
      }
      Start-Sleep -Milliseconds 600
      & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "hover harness: $_" }
      $hoverJson = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
      Log "hover: idle=$($hoverJson.idle) class=$($hoverJson.playerClass)"
      if ($hoverJson.idle) { $failed += "hover: picture hover did not wake controls" }
      # Double-click centre toggles fullscreen, second exits.
      function DblClick-At([int]$x, [int]$y) {
        [void][NativeWin]::SetForegroundWindow($geo.MainWindowHandle)
        foreach ($dx in @(80, 40, 0)) {
          [void][NativeWin]::SetCursorPos(($x + $dx), $y)
          Move-Cursor ($x + $dx) $y
          Start-Sleep -Milliseconds 80
        }
        Start-Sleep -Milliseconds 200
        foreach ($i in 1..2) {
          [NativeWin]::mouse_event(0x0002,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 60
          [NativeWin]::mouse_event(0x0004,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 120
        }
        Start-Sleep -Seconds 1
        & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "dblclick harness: $_" }
        return (Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json)
      }
      $fsJson = DblClick-At $px $py
      $fsOn = $fsJson.fullscreen -or $fsJson.windowFullscreen
      Log "dblclick: fullscreen=$($fsJson.fullscreen) windowFullscreen=$($fsJson.windowFullscreen)"
      if (-not $fsOn) { $failed += "dblclick: centre double-click did not enter fullscreen" }
      $fsCx = [int](($fsJson.inner.w * $fsJson.dpr) / 2)
      $fsCy = [int](($fsJson.inner.h * $fsJson.dpr) / 2)
      $fsJson2 = DblClick-At $fsCx $fsCy
      $fsOff = -not ($fsJson2.fullscreen -or $fsJson2.windowFullscreen)
      Log "dblclick-exit: fullscreen=$($fsJson2.fullscreen) windowFullscreen=$($fsJson2.windowFullscreen)"
      if (-not $fsOff) { $failed += "dblclick: second centre double-click did not exit fullscreen" }
      # Audio/subs panel opens above the picture (picture hidden), closes back.
      $panelJson = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
      if ($panelJson.audiosubs) {
        $ax = $origin.Left + [int](($panelJson.audiosubs.x + $panelJson.audiosubs.w/2) * $panelJson.dpr)
        $ay = $origin.Top + [int](($panelJson.audiosubs.y + $panelJson.audiosubs.h/2) * $panelJson.dpr)
        [void](Click-At $ax $ay)
        $openJson = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
        Log "panel: aspanel-hidden=$($openJson.panels.'#p-aspanel') nativeRows=$($openJson.nativeRows)"
        if ($openJson.panels.'#p-aspanel') { $failed += "panel: audio/subs panel did not open" }
        [void](Click-At $ax $ay)
      }
    }
  }
} catch { $failed += "click: assertion threw: $($_.Exception.Message)" }
[void](Grab-NativePicture $geo.MainWindowHandle "geometry")
[void](Capture-Window $geo.MainWindowHandle (Join-Path $outFull "geometry-app.png"))
Log "geometry: app window grabbed -> geometry-app.png"
$geoMpv = Join-Path $outFull "geometry-mpv.png"
if (Test-Path $geoMpv) { Log "geometry: mpv's own screenshot $((Get-Item $geoMpv).Length) bytes -> geometry-mpv.png" }
else { Log "geometry: mpv wrote no screenshot at $geoMpv" }
if (Test-Path $crashLog) { Copy-Item $crashLog (Join-Path $outFull "crash.log.geometry") -Force }
Stop-App $geo "geometry"
Remove-Item $crashLog -ErrorAction SilentlyContinue

# Failure-card pass: the controlled stream with a wrong referer 403s, mpv
# dies, and the app must paint a visible failure card - not a black window
# with a toast. This is the paintPlayerFail path that threw in 1.8.190.
Remove-Item $crashLog -ErrorAction SilentlyContinue
$failApp = Start-App -exe $probeLocal -exeArgs "--proof-stream=$proofStream --proof-referer=https://wrong.invalid/watch" -tag "failure-card" -cdpPort "9222"
[void][NativeWin]::SetForegroundWindow($failApp.MainWindowHandle)
$env:MIVO_GEOMETRY_EXPECT = "fail"
try {
  & node mivo-desktop/scripts/native-geometry.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "failure-card harness: $_" }
} catch { Log "failure-card harness threw: $($_.Exception.Message)" }
Remove-Item Env:MIVO_GEOMETRY_EXPECT -ErrorAction SilentlyContinue
try {
  $failJson = Get-Content (Join-Path $outFull "geometry.json") -Raw | ConvertFrom-Json
  Log "failure-card: fail=$($failJson.fail | ConvertTo-Json -Compress)"
  if (-not $failJson.fail -or -not $failJson.fail.text -or $failJson.fail.w -lt 50 -or $failJson.fail.h -lt 20) {
    $failed += "failure-card: no visible #pl-fail with text after the stream died (fail=$($failJson.fail | ConvertTo-Json -Compress))"
  }
  $shapeFail = ""
  $failWin = [WinFind]::FindNative($failApp.MainWindowHandle, [uint32]$script:AppPid, [ref]$shapeFail)
  $failVisible = $false
  if ($failWin -ne [IntPtr]::Zero) {
    $fr = New-Object NativeRect
    [void][NativeWin]::GetWindowRect($failWin, [ref]$fr)
    $failVisible = [NativeWin]::IsWindowVisible($failWin) -and ($fr.Right - $fr.Left) -gt 100 -and ($fr.Bottom - $fr.Top) -gt 100
  }
  Log "failure-card: native window still covering=$failVisible shape=$shapeFail"
  if ($failVisible) { $failed += "failure-card: the dead native window still covers the failure card" }
} catch { $failed += "failure-card: assertion threw: $($_.Exception.Message)" }
[void](Capture-Window $failApp.MainWindowHandle (Join-Path $outFull "failure-card-app.png"))
if (Test-Path $crashLog) { Copy-Item $crashLog (Join-Path $outFull "crash.log.failure-card") -Force }
Stop-App $failApp "failure-card"
Remove-Item $crashLog -ErrorAction SilentlyContinue

# HTML5 mechanism pass first: same controlled stream, engine off. This is
# the gate for the HTML5 door; the real title below still gates too.
$mechHtml = Start-App -exe $probeLocal -exeArgs "--proof-stream=$proofStream --proof-referer=$proofReferer" -tag "mechanism-html5" -cdpPort "9222"
Log "mechanism-html5: window $($mechHtml.MainWindowHandle), driving the setting over CDP"
$mcode = 1
try {
  & node mivo-desktop/scripts/native-live-proof.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "mechanism-html5 harness: $_" }
  $mcode = $LASTEXITCODE
} finally {
  Stop-App $mechHtml "mechanism-html5"
}
Log "mechanism-html5: harness exit=$mcode"
if ($mcode -ne 0) { $failed += "mechanism-html5: no video clock moved through the loopback door" }
if (Test-Path $crashLog) {
  Copy-Item $crashLog (Join-Path $outFull "crash.log.mechanism-html5") -Force
  $mhlog = Get-Content $crashLog
  $mhdoor = @($mhlog | Where-Object { $_ -match 'loopback\] in kind=stream' })
  Log "mechanism-html5: loopback-stream-requests=$($mhdoor.Count)"
  $mhdoor | Select-Object -First 3 | ForEach-Object { Log "mechanism-html5 log: $_" }
  if ($mhdoor.Count -lt 2) { $failed += "mechanism-html5: playlist children did not come back through the loopback door (requests=$($mhdoor.Count))" }
} else {
  $failed += "mechanism-html5: no crash.log was written at $crashLog"
}
try { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue } catch { }
Remove-Item $crashLog -ErrorAction SilentlyContinue

$html = Start-App -exe $probeLocal -exeArgs "--proof=$TitleArg" -tag "html5" -cdpPort "9222"
Log "html5: window $($html.MainWindowHandle), driving the setting over CDP"
$code = 1
try {
  & node mivo-desktop/scripts/native-live-proof.mjs 9222 $outFull 2>&1 | ForEach-Object { Log "html5 harness: $_" }
  $code = $LASTEXITCODE
} finally {
  Stop-App $html "html5"
}
Log "html5: harness exit=$code"
$shot = Join-Path $outFull "player-html5.png"
if (Test-Path $shot) {
  $shape = Read-Shape $shot
  Log "html5: player capture colours=$($shape.colours) luminance=$($shape.luminance)"
  if ($shape.colours -lt 8 -or $shape.luminance -lt 8) {
    $failed += "html5: the player frame is flat ($($shape.colours) colours, luminance $($shape.luminance))"
  }
} else {
  $failed += "html5: no player screenshot was written"
}
if ($code -ne 0) { $failed += "html5: no video clock moved within the wait, so HTML5 did not play this title" }

if (Test-Path $crashLog) { Copy-Item $crashLog (Join-Path $outFull "crash.log.final") -Force }

# ---- 5. the verdict ----------------------------------------------------
Log "---- what this run cannot prove ----"
@(
  "one title, one provider: a second provider could behave differently",
  "the HTML5 pass runs the devtools-port build from the installed directory, not the installer's exe",
  "a datacenter IP: a CDN may answer this runner differently from his line",
  "one machine: no display scaling, no old GPU, no codec he might hit",
  "the picture is captured from the desktop, so it proves what was drawn, not what a speaker played"
) | ForEach-Object { Log "limit: $_" }

if ($reported.Count) {
  Log "real-provider reality on this runner:"
  $reported | ForEach-Object { Log "reality: $_" }
}
if ($failed.Count) {
  Log "NATIVE LIVE PROOF FAILED"
  $failed | ForEach-Object {
    Log "fail: $_"
    $msg = ($_ -replace '%', '%25') -replace "`r", '%0D' -replace "`n", '%0A'
    Write-Host "::error title=native-live-proof::$msg"
  }
  exit 1
}
Log "NATIVE LIVE PROOF PASSED: installed app, controlled stream through the proxy and loopback door, moving picture, mpv's own load line, HTML5 clock through loopback, and the real provider stream played"
exit 0
