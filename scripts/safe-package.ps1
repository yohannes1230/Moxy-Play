param(
  [string]$OutputPath = '..\MoxyPlay_PreHosting_Clean.zip',
  [string]$SourceRef = 'HEAD'
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

$resolvedOut = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $OutputPath))
if (Test-Path -LiteralPath $resolvedOut) {
  Remove-Item -LiteralPath $resolvedOut -Force
}

Write-Host "Creating clean archive from Git ref '$SourceRef' -> $resolvedOut"
git archive --format=zip --output=$resolvedOut $SourceRef
if ($LASTEXITCODE -ne 0) {
  Write-Error "git archive failed with exit code $LASTEXITCODE"
  exit $LASTEXITCODE
}

$verifyScript = Join-Path $PSScriptRoot 'verify-archive.ps1'
& $verifyScript -ArchivePath $resolvedOut
if ($LASTEXITCODE -ne 0) {
  Write-Host "Fail-closed cleanup: removing rejected archive $resolvedOut" -ForegroundColor Red
  Remove-Item -LiteralPath $resolvedOut -Force -ErrorAction SilentlyContinue
  exit $LASTEXITCODE
}

$hash = (Get-FileHash -LiteralPath $resolvedOut -Algorithm SHA256).Hash
Write-Host "Safe archive ready: $resolvedOut"
Write-Host "SHA256: $hash"
