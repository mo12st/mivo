# Fetch the one libmpv this build ships, and prove it is the one we mean.
#
# The installer carries libmpv-2.dll, so a fresh machine has the native
# player without placing anything by hand. The DLL is 123 MB and never goes
# into git: this script downloads the pinned mpv build, checks the archive
# and the DLL against the same two hashes the playback gates already use,
# and copies the DLL where `bundle.resources` in tauri.conf.json expects it.
#
# Usage: pwsh -File scripts/fetch-libmpv.ps1
# Needs 7-Zip (present on the windows-latest runner and on any dev machine
# with 7-Zip installed).

param(
  [string]$OutFile = (Join-Path $PSScriptRoot "..\src-tauri\resources\libmpv-2.dll"),
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$url = "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-dev-x86_64-20261210-git-afd386480c.7z"
$wantArchiveSize = 32156873
$wantArchive = "9f7cb0c52e4e1297aa5ab2e33fe59273b81646a8d93b9361042d8d4c875d3af5"
$wantDllSize = 123267584
$wantDll = "0cdea144d82472c0fa7b74e6184d30cbea123d2bcad9f4f8dec9bded4fccb62a"

$OutFile = [System.IO.Path]::GetFullPath($OutFile)

# A DLL already in place is only reused when it is byte-for-byte the pinned
# one: a stale or truncated copy must not be bundled just because it exists.
if ((Test-Path $OutFile) -and -not $Force) {
  $have = (Get-FileHash $OutFile -Algorithm SHA256).Hash.ToLower()
  $size = (Get-Item $OutFile).Length
  if ($have -eq $wantDll -and $size -eq $wantDllSize) {
    Write-Host "libmpv already in place and verified: $OutFile ($size bytes, sha256 $have)"
    exit 0
  }
  Write-Host "libmpv in place does not match the pinned build (size=$size sha256=$have); refetching"
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("mivo-libmpv-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $work | Out-Null
$archive = Join-Path $work "mpv-dev.7z"
try {
  Write-Host "downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $archive
  $gotSize = (Get-Item $archive).Length
  $gotArchive = (Get-FileHash $archive -Algorithm SHA256).Hash.ToLower()
  Write-Host "archive bytes=$gotSize sha256=$gotArchive"
  if ($gotSize -ne $wantArchiveSize) { throw "archive size $gotSize != $wantArchiveSize" }
  if ($gotArchive -ne $wantArchive) { throw "archive sha256 $gotArchive != $wantArchive" }

  $sevenZip = Get-Command 7z -ErrorAction SilentlyContinue
  if (-not $sevenZip) { throw "7z is not on PATH: install 7-Zip (or run this on the CI runner)" }
  & 7z x $archive "-o$work\libmpv" -y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "7z failed with $LASTEXITCODE" }

  $dll = Get-ChildItem -Recurse -Filter libmpv-2.dll (Join-Path $work "libmpv") | Select-Object -First 1
  if (-not $dll) { throw "libmpv-2.dll not found in the archive" }
  $gotDll = (Get-FileHash $dll.FullName -Algorithm SHA256).Hash.ToLower()
  $gotDllSize = (Get-Item $dll.FullName).Length
  Write-Host "dll bytes=$gotDllSize sha256=$gotDll"
  if ($gotDllSize -ne $wantDllSize) { throw "dll size $gotDllSize != $wantDllSize" }
  if ($gotDll -ne $wantDll) { throw "dll sha256 $gotDll != $wantDll" }

  $dir = Split-Path -Parent $OutFile
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Copy-Item $dll.FullName $OutFile -Force
  $final = (Get-FileHash $OutFile -Algorithm SHA256).Hash.ToLower()
  if ($final -ne $wantDll) { throw "copy at $OutFile hashes to $final" }
  Write-Host "libmpv ready: $OutFile ($wantDllSize bytes, sha256 $final)"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
