# Does the installer actually deliver the native player?
#
# Two claims, both checked on disk and one of them with pixels:
#   1. a silent install puts libmpv-2.dll next to Mivo.exe, byte for byte the
#      pinned build - so nobody has to place a file by hand;
#   2. that installed DLL, in the installed directory, really plays a film
#      with Mivo's bar over it - so "the installer carries it" is not a claim
#      about a file nobody loaded.
#
# The second claim reuses the bar proof: the probe exe (the build that carries
# the devtools port) is copied into the install directory, so the DLL it loads
# is the one the installer placed, not the copy this job downloaded.

param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$ProbeExePath,
  [string]$OutDir = "mivo-desktop/ci-shots/native-install",
  [string]$MediaDir = "mivo-desktop/tests/media"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$outFull = (Resolve-Path $OutDir).Path
$log = Join-Path $outFull "native-install-proof.log"
$report = Join-Path $outFull "native-install-proof.json"

function Log([string]$m) {
  $line = "$([DateTime]::UtcNow.ToString('o')) $m"
  Write-Host $line
  Add-Content -Path $log -Value $line
}

$wantDllSize = 123267584
$wantDll = "0cdea144d82472c0fa7b74e6184d30cbea123d2bcad9f4f8dec9bded4fccb62a"

if (-not (Test-Path $InstallerPath)) { throw "installer missing: $InstallerPath" }
if (-not (Test-Path $ProbeExePath)) { throw "probe exe missing: $ProbeExePath" }

$installer = (Resolve-Path $InstallerPath).Path
Log "installer=$installer bytes=$((Get-Item $installer).Length)"
Log "installer sha256=$((Get-FileHash $installer -Algorithm SHA256).Hash.ToLower())"

# ---- 1. a silent install, the way the app is installed by a person --------
$installerProcess = Start-Process -FilePath $installer -ArgumentList "/S" -PassThru -Wait
Log "installer exit=$($installerProcess.ExitCode)"
if ($installerProcess.ExitCode -ne 0) { throw "the installer exited $($installerProcess.ExitCode)" }

# The NSIS bundle installs per-user. Look where it goes instead of assuming,
# and keep looking for a while: a silent install can hand back before the
# files are all on disk. The app's binary is mivo-desktop.exe (the Cargo
# package name), not the product name, so the search is by prefix.
$rootCandidates = @(
  (Join-Path $env:LOCALAPPDATA "Mivo"),
  (Join-Path $env:LOCALAPPDATA "Programs\Mivo"),
  (Join-Path $env:ProgramFiles "Mivo"),
  (Join-Path ${env:ProgramFiles(x86)} "Mivo")
) | Where-Object { $_ }

function Find-InstalledExe {
  foreach ($root in $rootCandidates) {
    if (-not (Test-Path $root)) { continue }
    $found = Get-ChildItem -Path $root -Filter "mivo*.exe" -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notmatch 'uninstall|setup' } |
      Select-Object -First 1
    if ($found) { return $found }
  }
  return $null
}

$exe = $null
$until = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $until) {
  $exe = Find-InstalledExe
  if ($exe) { break }
  Start-Sleep -Seconds 3
}
if (-not $exe) {
  foreach ($root in $rootCandidates) {
    if (-not (Test-Path $root)) { Log "no such directory: $root"; continue }
    $listing = Get-ChildItem -Path $root -Recurse -ErrorAction SilentlyContinue |
      Select-Object -First 40 | ForEach-Object { $_.FullName }
    Log "under $root : $($listing -join ', ')"
  }
  throw "no mivo*.exe appeared under: $($rootCandidates -join ' | ')"
}
$installDir = Split-Path -Parent $exe.FullName
Log "installed exe=$($exe.FullName) bytes=$($exe.Length)"

$dll = Join-Path $installDir "libmpv-2.dll"
if (-not (Test-Path $dll)) {
  $listing = Get-ChildItem -Path $installDir -Recurse | Select-Object -First 40 |
    ForEach-Object { $_.FullName.Substring($installDir.Length) }
  Log "install dir contents: $($listing -join ', ')"
  throw "libmpv-2.dll is NOT next to Mivo.exe after installing: the native player would have nothing to load"
}
$dllSize = (Get-Item $dll).Length
$dllHash = (Get-FileHash $dll -Algorithm SHA256).Hash.ToLower()
Log "installed dll=$dll bytes=$dllSize sha256=$dllHash"
if ($dllSize -ne $wantDllSize) { throw "installed dll size $dllSize != $wantDllSize" }
if ($dllHash -ne $wantDll) { throw "installed dll sha256 $dllHash != $wantDll" }

# ---- 2. the installed DLL plays, with the bar over the picture -----------
# The probe exe is the only build that can be driven over CDP; it is copied
# in beside the installed DLL so nothing here depends on the CI-side copy.
$probe = Join-Path $installDir "mivo-native-probe.exe"
Copy-Item (Resolve-Path $ProbeExePath).Path $probe -Force
Log "probe copied to $probe"

$server = Start-Process node -ArgumentList "mivo-desktop/scripts/serve-media.mjs", "8731", $MediaDir `
  -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3
$barCode = 1
try {
  & mivo-desktop/scripts/native-bar-proof.ps1 `
    -ExePath $probe `
    -MediaUrl "http://127.0.0.1:8731/odyssey-pilot.mkv" `
    -OutDir (Join-Path $outFull "native-bar")
  $barCode = $LASTEXITCODE
} finally {
  if (-not $server.HasExited) { $server.Kill() }
}
Log "native bar proof against the installed DLL exit=$barCode"

$result = [ordered]@{
  installer = $installer
  installer_sha256 = (Get-FileHash $installer -Algorithm SHA256).Hash.ToLower()
  install_dir = $installDir
  exe = $exe.FullName
  dll = $dll
  dll_bytes = $dllSize
  dll_sha256 = $dllHash
  dll_is_pinned_build = ($dllHash -eq $wantDll)
  bar_proof_exit = $barCode
}
$result | ConvertTo-Json -Depth 4 | Out-File -FilePath $report -Encoding utf8
Log "report -> $report"

if ($barCode -ne 0) { throw "the installed DLL did not play with the bar over it (exit $barCode)" }
Log "PASS: the installer puts libmpv-2.dll beside Mivo.exe, and that copy plays with Mivo's bar"
