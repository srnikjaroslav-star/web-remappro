# Run one preview SQL file against REMAPPRO-TEST only.
# Usage:
#   .\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_00_preflight.sql
# Password is requested only after the target check passes.

param(
  [Parameter(Mandatory = $true)]
  [string]$File
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "credit_allocation_assert_test_target.ps1")

Assert-RemapproTestTarget

$psql = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
if (-not (Test-Path $psql)) {
  throw "psql.exe was not found at $psql"
}

$sqlPath = $File
if (-not [System.IO.Path]::IsPathRooted($sqlPath)) {
  $sqlPath = Join-Path $PSScriptRoot $File
}
if (-not (Test-Path $sqlPath)) {
  throw "SQL file was not found: $sqlPath"
}

$secure = Read-Host "Test database password" -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secure).Password
$env:PGPORT = "5432"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"

try {
  & $psql --set ON_ERROR_STOP=1 `
    --command "select set_config('remappro.project_ref', 'dfeyurjwcwuvngmsfhym', false);" `
    --file $sqlPath
  if ($LASTEXITCODE -ne 0) {
    throw "psql failed with exit code $LASTEXITCODE"
  }
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
