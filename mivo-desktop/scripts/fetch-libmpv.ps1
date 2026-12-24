# Fetch the two files the installer ships beside Mivo.exe, and prove they are
# the ones we mean.
#
# libmpv-2.dll is the player. vulkan-1.dll is not used for anything: mpv asks
# for vo=gpu-next with gpu-api=d3d11, so Vulkan is never selected at runtime.
# It is shipped because libmpv-2.dll imports it directly, and a hard import
# that cannot be resolved makes Windows refuse the DLL entirely - which is
# exactly what happened on his machine: "libmpv-2.dll is there but Windows
# would not load it". A machine with a Vulkan-capable driver has vulkan-1.dll
# in System32; a clean one does not, and the app directory is searched first,
# so shipping the loader is what makes the native player work everywhere.
#
# Both files are 123 MB and 1.6 MB and neither goes into git: this script
# downloads the pinned builds, checks every archive and every file against the
# hashes below, and copies them where `bundle.resources` in tauri.conf.json
# expects them. Nothing is bundled unless it matches.
#
# Usage: pwsh -File scripts/fetch-libmpv.ps1
# Needs 7-Zip (present on the windows-latest runner and on any dev machine
# with 7-Zip installed).

param(
  [string]$OutDir = (Join-Path $PSScriptRoot "..\src-tauri\resources"),
  [switch]$Force
)

$ErrorActionPreference = "Stop"

# mpv: the same pinned build the playback gates have always used.
$mpvUrl = "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-dev-x86_64-20261210-git-afd386480c.7z"
$mpvArchiveSize = 32156873
$mpvArchiveSha = "9f7cb0c52e4e1297aa5ab2e33fe59273b81646a8d93b9361042d8d4c875d3af5"
$mpvDllSize = 123267584
$mpvDllSha = "0cdea144d82472c0fa7b74e6184d30cbea123d2bcad9f4f8dec9bded4fccb62a"

# Vulkan runtime components: LunarG serves "latest", so the pins below are
# what makes this reproducible. If LunarG publishes a new runtime the hashes
# stop matching and this step fails loudly instead of silently shipping a
# different loader - bump the four values then, having read the import table
# gate's output for the new libmpv.
$vkUrl = "https://sdk.lunarg.com/sdk/download/latest/windows/vulkan-runtime-components.zip"
$vkArchiveSize = 18495760
$vkArchiveSha = "c6da9e9a9cd77302e93fa4d1c5e1bbe7587abad80108d5dbebebe0d9ee9dd82f"
$vkDllSize = 1657784
$vkDllSha = "9498883131ff5cf0519700bdcda52713c917b2355cc277af8fade5fd2fe45969"
$vkLicence = "VulkanRT-License.txt"

$OutDir = [System.IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

function Hash([string]$path) { (Get-FileHash $path -Algorithm SHA256).Hash.ToLower() }

function Verified([string]$path, [int]$wantSize, [string]$wantSha) {
  if (-not (Test-Path $path)) { return $false }
  $size = (Get-Item $path).Length
  $sha = Hash $path
  return ($size -eq $wantSize -and $sha -eq $wantSha)
}

$mpvTarget = Join-Path $OutDir "libmpv-2.dll"
$vkTarget = Join-Path $OutDir "vulkan-1.dll"
$licTarget = Join-Path $OutDir $vkLicence

if (-not $Force -and (Verified $mpvTarget $mpvDllSize $mpvDllSha) -and (Verified $vkTarget $vkDllSize $vkDllSha) -and (Test-Path $licTarget)) {
  Write-Host "libmpv and the Vulkan loader are already in place and verified: $OutDir"
  exit 0
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("mivo-native-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $work | Out-Null
try {
  # ---- libmpv ----------------------------------------------------------
  $mpvArchive = Join-Path $work "mpv-dev.7z"
  Write-Host "downloading $mpvUrl"
  Invoke-WebRequest -Uri $mpvUrl -OutFile $mpvArchive
  $size = (Get-Item $mpvArchive).Length
  $sha = Hash $mpvArchive
  Write-Host "mpv archive bytes=$size sha256=$sha"
  if ($size -ne $mpvArchiveSize) { throw "mpv archive size $size != $mpvArchiveSize" }
  if ($sha -ne $mpvArchiveSha) { throw "mpv archive sha256 $sha != $mpvArchiveSha" }
  $sevenZip = Get-Command 7z -ErrorAction SilentlyContinue
  if (-not $sevenZip) { throw "7z is not on PATH: install 7-Zip (or run this on the CI runner)" }
  & 7z x $mpvArchive "-o$work\mpv" -y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "7z failed on the mpv archive with $LASTEXITCODE" }
  $dll = Get-ChildItem -Recurse -Filter libmpv-2.dll (Join-Path $work "mpv") | Select-Object -First 1
  if (-not $dll) { throw "libmpv-2.dll not found in the mpv archive" }
  if (-not (Verified $dll.FullName $mpvDllSize $mpvDllSha)) {
    throw "the libmpv-2.dll in the archive is not the pinned build (bytes=$((Get-Item $dll.FullName).Length) sha256=$(Hash $dll.FullName))"
  }

  # ---- the Vulkan loader libmpv imports --------------------------------
  $vkArchive = Join-Path $work "vulkan-runtime.zip"
  Write-Host "downloading $vkUrl"
  Invoke-WebRequest -Uri $vkUrl -OutFile $vkArchive
  $size = (Get-Item $vkArchive).Length
  $sha = Hash $vkArchive
  Write-Host "vulkan runtime bytes=$size sha256=$sha"
  if ($size -ne $vkArchiveSize) { throw "vulkan runtime size $size != $vkArchiveSize (LunarG moved the build: read the import gate, then bump the pins)" }
  if ($sha -ne $vkArchiveSha) { throw "vulkan runtime sha256 $sha != $vkArchiveSha (LunarG moved the build: read the import gate, then bump the pins)" }
  & 7z x $vkArchive "-o$work\vk" -y "*/x64/vulkan-1.dll" "*/VulkanRT-License.txt" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "7z failed on the Vulkan runtime with $LASTEXITCODE" }
  $vk = Get-ChildItem -Recurse -Filter vulkan-1.dll (Join-Path $work "vk") |
    Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
  if (-not $vk) { throw "the x64 vulkan-1.dll is not in the Vulkan runtime archive" }
  if (-not (Verified $vk.FullName $vkDllSize $vkDllSha)) {
    throw "the vulkan-1.dll in the archive is not the pinned one (bytes=$((Get-Item $vk.FullName).Length) sha256=$(Hash $vk.FullName))"
  }
  $lic = Get-ChildItem -Recurse -Filter "VulkanRT-License.txt" (Join-Path $work "vk") | Select-Object -First 1
  if (-not $lic) { throw "the Vulkan runtime licence text is not in the archive" }

  Copy-Item $dll.FullName $mpvTarget -Force
  Copy-Item $vk.FullName $vkTarget -Force
  Copy-Item $lic.FullName $licTarget -Force

  foreach ($pair in @(@($mpvTarget, $mpvDllSize, $mpvDllSha), @($vkTarget, $vkDllSize, $vkDllSha))) {
    if (-not (Verified $pair[0] $pair[1] $pair[2])) { throw "the copy at $($pair[0]) does not match its pin" }
  }
  Write-Host "native player ready in ${OutDir}:"
  Write-Host "  libmpv-2.dll      $mpvDllSize bytes sha256 $mpvDllSha"
  Write-Host "  vulkan-1.dll      $vkDllSize bytes sha256 $vkDllSha"
  Write-Host "  $vkLicence        (MIT and Apache-2.0, ships with the loader)"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
