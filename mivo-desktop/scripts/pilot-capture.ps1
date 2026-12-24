# Capture the pilot's embed window on the Windows runner.
#
# This lives in a .ps1 and not inline in the workflow because a
# PowerShell here-string closes with "@ at column 1, and a YAML block
# scalar cannot express that - the workflow file stops parsing at that
# line. Everything here is the same logic that used to be inline.
#
# The result is a record, not a gate: on a hosted runner the window has
# no compositor behind it, so a black capture says the runner has no
# desktop rather than that libmpv cannot draw.

param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [Parameter(Mandatory = $true)][string]$Media,
    [string]$OutDir = ".",
    [int]$Seconds = 30,
    [int]$SettleSeconds = 8
)

$ErrorActionPreference = "Continue"
New-Item -ItemType Directory -Force $OutDir | Out-Null

$env:MIVO_LIBMPV = Join-Path (Resolve-Path ".") "libmpv-2.dll"
$env:PILOT_OUT = (Resolve-Path $OutDir).Path

$p = Start-Process -FilePath $Exe `
    -ArgumentList @("--embed", $Media, "--seconds", "$Seconds") -PassThru `
    -RedirectStandardOutput (Join-Path $OutDir "embed.stdout.log") `
    -RedirectStandardError (Join-Path $OutDir "embed.stderr.log")

$deadline = (Get-Date).AddSeconds($Seconds + 10)
while ((Get-Date) -lt $deadline -and $p.MainWindowHandle -eq 0 -and -not $p.HasExited) {
    Start-Sleep -Milliseconds 250
    $p.Refresh()
}
if ($p.HasExited) {
    Write-Host "the pilot exited before a window appeared; embed is a record, not a gate"
    return
}
Start-Sleep -Seconds $SettleSeconds

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PilotWin {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
}
"@

$r = New-Object PilotWin+RECT
[void][PilotWin]::GetWindowRect($p.MainWindowHandle, [ref]$r)
$w = $r.Right - $r.Left
$h = $r.Bottom - $r.Top
if ($w -le 0 -or $h -le 0) {
    Write-Host "window rect empty ($w x $h); embed is a record, not a gate"
} else {
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
    $bmp.Save((Join-Path $OutDir "frame-embed.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $seen = @{}
    for ($x = 4; $x -lt $w - 4; $x += [Math]::Max(1, [int]($w / 12))) {
        for ($y = 4; $y -lt $h - 4; $y += [Math]::Max(1, [int]($h / 12))) {
            $seen[$bmp.GetPixel($x, $y).ToArgb()] = $true
        }
    }
    Write-Host "embed capture ${w}x${h} distinct_sampled_colours=$($seen.Keys.Count)"
    $g.Dispose()
    $bmp.Dispose()
}

if (-not $p.HasExited) { $p.WaitForExit(20000) | Out-Null }
if (-not $p.HasExited) { $p.Kill() }
Write-Host "embed exit code $($p.ExitCode)"
