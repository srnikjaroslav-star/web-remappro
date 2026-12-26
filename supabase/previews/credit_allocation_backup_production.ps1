# Read-only production backup. Does not write to the database.
# Usage:
#   .\credit_allocation_backup_production.ps1

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "credit_allocation_assert_test_target.ps1")

Assert-RemapproProductionReadTarget

$pgDump = "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe"
if (-not (Test-Path $pgDump)) {
  throw "pg_dump.exe was not found at $pgDump"
}

$backupDir = "C:\Users\Dell\Desktop\REMAPPRO-BACKUPS"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

$secure = Read-Host "Production database password" -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secure).Password
$env:PGPORT = "5432"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"

try {
  & $pgDump --format=custom --verbose --no-owner --file="$backupDir\remappro-prod-full-$stamp.dump"
  if ($LASTEXITCODE -ne 0) { throw "full dump failed" }

  & $pgDump --format=custom --verbose --no-owner --schema=public --file="$backupDir\remappro-prod-public-$stamp.dump"
  if ($LASTEXITCODE -ne 0) { throw "public dump failed" }

  & $pgDump --format=plain --verbose --no-owner --schema=public --schema-only --file="$backupDir\remappro-prod-public-schema-$stamp.sql"
  if ($LASTEXITCODE -ne 0) { throw "schema dump failed" }

  Get-ChildItem $backupDir -Filter "remappro-prod-*$stamp*" | Select-Object Name, Length
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
