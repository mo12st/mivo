param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [string]$OutputPath = "mivo-desktop/ci-shots/native-overlay-proof.png"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class OverlayProofWin32 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT {
    public int Left, Top, Right, Bottom;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string className, string windowName);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr h);
}
"@

$logPath = [System.IO.Path]::ChangeExtension($OutputPath, ".log")
New-Item -ItemType Directory -Force -Path ([System.IO.Path]::GetDirectoryName($OutputPath)) | Out-Null
function Log([string]$message) {
  $line = "$(Get-Date -Format o) $message"
  Write-Host $line
  Add-Content -Path $logPath -Value $line
}
Log "starting proof executable=$ExePath"

if (-not (Test-Path $ExePath)) { throw "probe executable missing: $ExePath" }
$env:MIVO_NATIVE_OVERLAY_PROOF = "1"
$process = Start-Process -FilePath $ExePath -PassThru
try {
  $deadline = (Get-Date).AddSeconds(60)
  $overlayHwnd = [IntPtr]::Zero
  while ((Get-Date) -lt $deadline) {
    $process.Refresh()
    if ($process.HasExited) {
      $crashLog = Join-Path $env:APPDATA "Mivo/crash.log"
      if (Test-Path $crashLog) {
        Add-Content -Path $logPath -Value "--- app crash.log tail ---"
        Get-Content -Path $crashLog -Tail 180 | Add-Content -Path $logPath
      }
      Log "Mivo exited before the overlay proof (code $($process.ExitCode))"
      throw "Mivo exited before the overlay proof (code $($process.ExitCode))"
    }
    $overlayHwnd = [OverlayProofWin32]::FindWindow($null, "Mivo Native Overlay Proof")
    if ($overlayHwnd -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($overlayHwnd -eq [IntPtr]::Zero) { throw "owned overlay window did not appear" }
  [void][OverlayProofWin32]::SetForegroundWindow($process.MainWindowHandle)
  Start-Sleep -Seconds 3

  $rect = New-Object OverlayProofWin32+RECT
  if (-not [OverlayProofWin32]::GetWindowRect($overlayHwnd, [ref]$rect)) { throw "could not read overlay window bounds" }
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -lt 500 -or $height -lt 300) { throw "overlay bounds are too small: ${width}x${height}" }

  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bitmap = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($screen.Left, $screen.Top, 0, 0, $screen.Size)
  $bitmap.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)

  $marker = $bitmap.GetPixel($rect.Left + 128 - $screen.Left, $rect.Top + 128 - $screen.Top)
  $native = $bitmap.GetPixel($rect.Left + 400 - $screen.Left, $rect.Top + 350 - $screen.Top)
  $graphics.Dispose()
  $bitmap.Dispose()
  Log "captured ${width}x${height} overlay at $($rect.Left),$($rect.Top); marker=$($marker.R),$($marker.G),$($marker.B) native-underlay=$($native.R),$($native.G),$($native.B)"

  $markerOk = $marker.R -ge 220 -and $marker.G -ge 45 -and $marker.G -le 100 -and $marker.B -ge 55 -and $marker.B -le 115
  $nativeOk = $native.R -ge 235 -and $native.G -ge 235 -and $native.B -ge 235
  if (-not $markerOk -or -not $nativeOk) {
    Log "FAIL: transparent overlay marker or native child underlay did not appear at the expected pixels"
    exit 1
  }
  Log "PASS: transparent owned WebView marker and native child underlay are visible in the same physical screen capture"
} finally {
  if ($process -and -not $process.HasExited) { $process.Kill() }
}
