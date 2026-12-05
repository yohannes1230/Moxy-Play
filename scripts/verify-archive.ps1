param(
  [Parameter(Mandatory = $true)]
  [string]$ArchivePath
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $ArchivePath)) {
  Write-Error "ARCHIVE_NOT_FOUND: $ArchivePath"
  exit 1
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ArchivePath).Path)

$forbiddenExact = @(
  '.env',
  '.env.staging',
  '.env.production',
  '.env.local',
  '.env.development'
)

$allowedEnvTemplates = @(
  '.env.example',
  '.env.staging.example'
)

$violations = New-Object System.Collections.Generic.List[string]
$entryCount = 0

try {
  foreach ($entry in $zip.Entries) {
    $entryCount++
    $full = $entry.FullName.Replace('\', '/')
    $leaf = [System.IO.Path]::GetFileName($full)

    if ($full -match '(^|/)\.git(/|$)') {
      $violations.Add("FORBIDDEN_GIT_DIR: $full")
    }
    if ($full -match '(^|/)node_modules(/|$)') {
      $violations.Add("FORBIDDEN_NODE_MODULES: $full")
    }
    if ($full -match '(^|/)dist(/|$)' -or $full -match '(^|/)coverage(/|$)') {
      $violations.Add("FORBIDDEN_BUILD_OR_COVERAGE: $full")
    }
    if ($leaf -match '^\.env' -and ($allowedEnvTemplates -notcontains $leaf)) {
      $violations.Add("FORBIDDEN_ENV_FILE: $full")
    }
    if ($forbiddenExact -contains $leaf) {
      $violations.Add("FORBIDDEN_ENV_EXACT: $full")
    }
    if ($leaf -match '\.(pem|key|p12|pfx|jks|sqlite|db|dump|bak|log|zip)$') {
      $violations.Add("FORBIDDEN_EXTENSION: $full")
    }
    if ($leaf -match '(service[-_]?account|credentials).*\.json$') {
      $violations.Add("FORBIDDEN_CREDENTIAL_JSON: $full")
    }

    if ($allowedEnvTemplates -contains $leaf) {
      $reader = New-Object System.IO.StreamReader($entry.Open())
      try {
        $text = $reader.ReadToEnd()
        if ($text -match '\b[0-9]{8,10}:[a-zA-Z0-9_-]{35}\b') {
          $violations.Add("REAL_BOT_TOKEN_IN_TEMPLATE: $full")
        }
        if ($text -match '-----BEGIN (RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----') {
          $violations.Add("PRIVATE_KEY_IN_TEMPLATE: $full")
        }
      } finally {
        $reader.Dispose()
      }
    }
  }
} finally {
  $zip.Dispose()
}

if ($violations.Count -gt 0) {
  Write-Host "ARCHIVE VERIFICATION FAILED ($($violations.Count) violation(s)):" -ForegroundColor Red
  foreach ($v in $violations) {
    Write-Host " - $v" -ForegroundColor Red
  }
  exit 1
}

Write-Host "ARCHIVE VERIFIED CLEAN: $entryCount entries checked, 0 forbidden files." -ForegroundColor Green
exit 0
