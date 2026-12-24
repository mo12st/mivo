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
# The one import Windows does not always provide. It ships beside the player.
$wantVkSize = 1657784
$wantVk = "9498883131ff5cf0519700bdcda52713c917b2355cc277af8fade5fd2fe45969"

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

# ---- 1b. the loader libmpv imports, and where it came from --------------
# His machine had libmpv-2.dll and Windows would not load it: vulkan-1.dll is
# a hard import, and a clean Windows has no Vulkan loader. The installer now
# carries it. This proves two things a hash cannot: that the DLL loads from
# the install directory, and that the vulkan-1.dll satisfying the import was
# OUR copy rather than a System32 one that happens to be on the runner.
$vk = Join-Path $installDir "vulkan-1.dll"
if (-not (Test-Path $vk)) {
  throw "vulkan-1.dll is NOT beside the app after installing: libmpv-2.dll cannot load without it"
}
$vkSize = (Get-Item $vk).Length
$vkHash = (Get-FileHash $vk -Algorithm SHA256).Hash.ToLower()
Log "installed vulkan-1.dll=$vk bytes=$vkSize sha256=$vkHash"
if ($vkSize -ne $wantVkSize) { throw "installed vulkan-1.dll size $vkSize != $wantVkSize" }
if ($vkHash -ne $wantVk) { throw "installed vulkan-1.dll sha256 $vkHash != $wantVk" }

Add-Type -Namespace Mivo -Name Loader -MemberDefinition @"
[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool SetDllDirectoryW(string path);
[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern IntPtr LoadLibraryExW(string path, IntPtr file, uint flags);
[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern IntPtr GetModuleHandleW(string name);
[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern uint GetModuleFileNameW(IntPtr module, System.Text.StringBuilder buffer, uint size);
"@

[void][Mivo.Loader]::SetDllDirectoryW($installDir)
# LOAD_WITH_ALTERED_SEARCH_PATH: the loaded DLL's own directory comes first for
# its dependencies, which is the search order the installed app gets.
$module = [Mivo.Loader]::LoadLibraryExW((Join-Path $installDir "libmpv-2.dll"), [IntPtr]::Zero, 0x8)
if ($module -eq [IntPtr]::Zero) {
  $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
  throw "libmpv-2.dll would not load from the install directory (win32 error $err)"
}
$vkModule = [Mivo.Loader]::GetModuleHandleW("vulkan-1.dll")
if ($vkModule -eq [IntPtr]::Zero) {
  throw "libmpv-2.dll loaded but vulkan-1.dll is not in the process: the import was not satisfied"
}
$buffer = New-Object System.Text.StringBuilder 1024
[void][Mivo.Loader]::GetModuleFileNameW($vkModule, $buffer, 1024)
$vkFrom = $buffer.ToString()
Log "vulkan-1.dll resolved from: $vkFrom"
if (-not $vkFrom.StartsWith($installDir, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "vulkan-1.dll was loaded from $vkFrom, not from the install directory: this run proves nothing about a machine without one"
}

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
  vulkan_dll = $vk
  vulkan_dll_sha256 = $vkHash
  vulkan_loaded_from = $vkFrom
  bar_proof_exit = $barCode
}
$result | ConvertTo-Json -Depth 4 | Out-File -FilePath $report -Encoding utf8
Log "report -> $report"

if ($barCode -ne 0) { throw "the installed DLL did not play with the bar over it (exit $barCode)" }
Log "PASS: the installer puts libmpv-2.dll beside Mivo.exe, and that copy plays with Mivo's bar"
