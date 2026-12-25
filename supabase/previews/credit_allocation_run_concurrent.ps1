# Test project only. Do not point this at production.
# Requires psql and two free connections.
# Set TEST_PGHOST, TEST_PGUSER, TEST_CLIENT_ID before running.
# Enter the password when asked. The password is not written to disk.
# The first test client must already have balance 25.

$ErrorActionPreference = "Stop"

if (-not $env:TEST_PGHOST -or -not $env:TEST_PGUSER -or -not $env:TEST_CLIENT_ID) {
  throw "Set TEST_PGHOST, TEST_PGUSER and TEST_CLIENT_ID first."
}

$psql = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
if (-not (Test-Path $psql)) {
  throw "psql.exe was not found. Install PostgreSQL 17 client tools."
}

$secure = Read-Host "Test database password" -AsSecureString
$password = [System.Net.NetworkCredential]::new("", $secure).Password

$orderSql = Get-Content -Raw -Path (Join-Path $PSScriptRoot "credit_allocation_test_07_one_order.sql")
$setup = @"
select set_config('test.client_id', '$($env:TEST_CLIENT_ID)', false);
select set_config('test.amount', '15', false);
$orderSql
"@

$jobScript = {
  param($psql, $setup, $password, $pgHost, $pgUser)
  $env:PGPASSWORD = $password
  $env:PGHOST = $pgHost
  $env:PGPORT = "5432"
  $env:PGUSER = $pgUser
  $env:PGDATABASE = "postgres"
  $env:PGSSLMODE = "require"
  $setup | & $psql --set ON_ERROR_STOP=0
}

$job1 = Start-Job -ScriptBlock $jobScript -ArgumentList $psql, $setup, $password, $env:TEST_PGHOST, $env:TEST_PGUSER
$job2 = Start-Job -ScriptBlock $jobScript -ArgumentList $psql, $setup, $password, $env:TEST_PGHOST, $env:TEST_PGUSER

Wait-Job $job1, $job2 | Out-Null
Receive-Job $job1
Receive-Job $job2
Remove-Job $job1, $job2
$password = $null
