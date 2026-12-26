# Restore a schema-only dump into REMAPPRO-TEST only.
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

$secure = Read-Host "Test database password" -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secure).Password
$env:PGPORT = "5432"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"

try {
  & $psql --set ON_ERROR_STOP=1 --file $DumpFile
  if ($LASTEXITCODE -ne 0) {
    throw "psql failed with exit code $LASTEXITCODE"
  }
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
