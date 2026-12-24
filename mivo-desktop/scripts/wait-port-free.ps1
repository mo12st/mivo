# Wait until a port is quiet before the next case uses it.
#
# Every gate in the CDP job launches the app, drives it, kills it, and then
# launches the next one on the same devtools port. Killing the process does
# not free the port at once: WebView2 children outlive their parent for a
# moment and keep listening. A fixed sleep of three seconds was there to
# cover that, and on run 51647371569 it did not: the third audio case
# measured the previous case's app ("the player is playing hls-ar-two, not
# the fixture"). Waiting on the thing the next case depends on is the same
# cure as everywhere else tonight.
#
# Usage: wait-port-free.ps1 -Port 9222 [-Seconds 45]
# Exit 0 when nothing is listening any more, 1 when the ceiling is hit.
param(
  [Parameter(Mandatory = $true)][int]$Port,
  [int]$Seconds = 45
)

$ErrorActionPreference = "Continue"
$until = (Get-Date).AddSeconds($Seconds)
$waited = 0
while ((Get-Date) -lt $until) {
  $listening = @()
  try {
    $listening = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  } catch {
    # Get-NetTCPConnection can be missing on a trimmed runner; netstat is
    # the fallback and needs no module.
    $listening = @(netstat -ano | Select-String "LISTENING" | Select-String ":$Port\s")
  }
  if ($listening.Count -eq 0) {
    Write-Host "port $Port quiet after ${waited}s"
    exit 0
  }
  Start-Sleep -Milliseconds 500
  $waited = [int]((Get-Date) - ($until.AddSeconds(-$Seconds))).TotalSeconds
}
Write-Host "port $Port never went quiet within ${Seconds}s: something is still listening"
exit 1
