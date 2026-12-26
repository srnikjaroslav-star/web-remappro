# Test project only. Do not point this at production.
# Session 1 holds the account lock with pg_sleep.
# Session 2 must wait for that lock. The printed timestamps prove the wait.
# Set PGHOST, PGUSER and TEST_CLIENT_ID before running.

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "credit_allocation_assert_test_target.ps1")

Assert-RemapproTestTarget

if (-not $env:TEST_CLIENT_ID) {
  throw "Set TEST_CLIENT_ID first."
}

$psql = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
if (-not (Test-Path $psql)) {
  throw "psql.exe was not found. Install PostgreSQL 17 client tools."
}

$password = Get-RemapproDbPassword -UserName $env:PGUSER
$holdSql = Get-Content -Raw -Path (Join-Path $PSScriptRoot "credit_allocation_test_07_hold_lock.sql")
$waitSql = Get-Content -Raw -Path (Join-Path $PSScriptRoot "credit_allocation_test_07_wait_lock.sql")

$holdSetup = @"
select set_config('remappro.project_ref', 'dfeyurjwcwuvngmsfhym', false);
select set_config('test.client_id', '$($env:TEST_CLIENT_ID)', false);
$holdSql
"@

$waitSetup = @"
select set_config('remappro.project_ref', 'dfeyurjwcwuvngmsfhym', false);
select set_config('test.client_id', '$($env:TEST_CLIENT_ID)', false);
$waitSql
"@

$jobScript = {
  param($psql, $setup, $password, $pgHost, $pgUser)
  $env:PGPASSWORD = $password
  $env:PGHOST = $pgHost
  $env:PGPORT = "5432"
  $env:PGUSER = $pgUser
  $env:PGDATABASE = "postgres"
  $env:PGSSLMODE = "require"
  $setup | & $psql --set ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) {
    throw "psql failed with exit code $LASTEXITCODE"
  }
}

$holder = Start-Job -ScriptBlock $jobScript -ArgumentList $psql, $holdSetup, $password, $env:PGHOST, $env:PGUSER
Start-Sleep -Seconds 2
$waiter = Start-Job -ScriptBlock $jobScript -ArgumentList $psql, $waitSetup, $password, $env:PGHOST, $env:PGUSER

Wait-Job $holder, $waiter | Out-Null

Write-Output "===== SESSION 1 HOLD ====="
$holdOut = Receive-Job $holder
$holdOut

Write-Output "===== SESSION 2 WAIT ====="
$waitOut = Receive-Job $waiter
$waitOut

if ($holder.State -ne "Completed" -or $waiter.State -ne "Completed") {
  throw "Concurrent lock test failed."
}

$waitText = ($waitOut | Out-String)
if ($waitText -notmatch "LOCK_WAIT_OK") {
  throw "Second session did not prove a lock wait."
}

Remove-Job $holder, $waiter
$password = $null
