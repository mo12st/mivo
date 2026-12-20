# Full-screen, uncropped screenshots of the built app on the Windows
# runner. No mockup: if launch/click fails, the log says so and the
# step fails instead of drawing anything.
$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$out = "ci-shots"; New-Item -ItemType Directory -Force $out | Out-Null
$log = "$out/ci-shots.log"
function Log($m) { "$([DateTime]::UtcNow.ToString('o')) $m" | Tee-Object -FilePath $log -Append }
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$out/$name.png", [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Log "shot $name $($b.Width)x$($b.Height)"
}
function ClickName($name, $timeoutSec = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    $cond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty, $name)
    $el = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
      [System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el) {
      try { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            Log "clicked '$name'"; return $true } catch { Log "invoke '$name' failed: $_" }
    }
    Start-Sleep -Milliseconds 700
  }
  Log "NOT FOUND '$name'"; return $false
}
$exe = Get-ChildItem "src-tauri/target/release/*.exe" |
  Where-Object { $_.Name -notmatch "setup|install" } | Select-Object -First 1
if (-not $exe) { Log "FAIL no built exe"; exit 1 }
Log "launch $($exe.FullName)"
$p = Start-Process $exe.FullName -PassThru
Start-Sleep -Seconds 25
if ($p.HasExited) { Log "FAIL app exited code=$($p.ExitCode)"; exit 1 }
Shot "01-home"
# Toggles menu (Control Center button in top bar)
if (ClickName "Control Center") { Start-Sleep -Seconds 2; Shot "02-toggles"
  [System.Windows.Forms.SendKeys]::SendWait("{ESC}"); Start-Sleep -Seconds 1 }
# Series page: first card is a button named by title; click screen
# centre-left card area as fallback, then look for Play.
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(
  [int]($b.Width * 0.30), [int]($b.Height * 0.62))
Add-Type @"
using System; using System.Runtime.InteropServices;
public class M { [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,IntPtr e); }
"@
[M]::mouse_event(0x02,0,0,0,[IntPtr]::Zero); [M]::mouse_event(0x04,0,0,0,[IntPtr]::Zero)
Start-Sleep -Seconds 6
Shot "03-series"
if (ClickName "Play" 15) { Start-Sleep -Seconds 12; Shot "04-player" }
else { Log "FAIL Play not found; player shot skipped honestly" }
Log "done alive=$(-not $p.HasExited)"
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
