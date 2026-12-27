# Restore a schema-only dump into REMAPPRO-TEST only.
# The original dump is not modified. Problematic lines are removed
# only in a temporary copy. Restore uses --single-transaction.
# Usage:
#   .\credit_allocation_restore_test_schema.ps1 -DumpFile C:\Users\Dell\Desktop\REMAPPRO-BACKUPS\schema.sql

param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFile
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "credit_allocation_assert_test_target.ps1")

Assert-RemapproTestTarget

if (-not (Test-Path $DumpFile)) {
  throw "Dump file was not found: $DumpFile"
}

$psql = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
if (-not (Test-Path $psql)) {
  throw "psql.exe was not found at $psql"
}

$filtered = Join-Path $env:TEMP ("remappro-test-schema-filtered-" + [guid]::NewGuid().ToString() + ".sql")
$kept = New-Object System.Collections.Generic.List[string]
$removed = 0

foreach ($line in [System.IO.File]::ReadAllLines($DumpFile)) {
  if ($line -match '^\s*CREATE SCHEMA public\s*;') {
    $removed++
    continue
  }
  if ($line -match '^\s*ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin ') {
    $removed++
    continue
  }
  $kept.Add($line)
}

[System.IO.File]::WriteAllLines($filtered, $kept)
Write-Output "FILTERED_COPY=$filtered"
Write-Output "REMOVED_LINES=$removed"

$password = Get-RemapproDbPassword -UserName $env:PGUSER
$env:PGPASSWORD = $password
$env:PGPORT = "5432"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"

try {
  & $psql --single-transaction --set ON_ERROR_STOP=1 --file $filtered
  if ($LASTEXITCODE -ne 0) {
    throw "psql failed with exit code $LASTEXITCODE"
  }
}
finally {
  $password = $null
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
