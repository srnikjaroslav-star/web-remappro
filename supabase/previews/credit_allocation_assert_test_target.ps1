# Shared target check. Does not connect and does not ask for a password.
# Dot-source this file, then call Assert-RemapproTestTarget or Assert-RemapproProductionReadTarget.

$script:RemapproTestRef = "dfeyurjwcwuvngmsfhym"
$script:RemapproProdRef = "huswisewblkfcozdgvrq"

function Get-RemapproTargetBlob {
  param(
    [string]$TargetHost,
    [string]$TargetUser,
    [string]$ProjectRef
  )
  return (@($TargetHost, $TargetUser, $ProjectRef) -join " ")
}

function Assert-RemapproTestTarget {
  param(
    [string]$TargetHost = $env:PGHOST,
    [string]$TargetUser = $env:PGUSER,
    [string]$ProjectRef = $env:TEST_PROJECT_REF
  )

  $blob = Get-RemapproTargetBlob -TargetHost $TargetHost -TargetUser $TargetUser -ProjectRef $ProjectRef

  if ($blob -match [regex]::Escape($script:RemapproProdRef)) {
    throw "REFUSED_PRODUCTION_PROJECT: writing scripts accept only $($script:RemapproTestRef)."
  }

  if ($blob -notmatch [regex]::Escape($script:RemapproTestRef)) {
    throw "REFUSED_NOT_TEST_PROJECT: host or user must contain $($script:RemapproTestRef)."
  }
}

function Assert-RemapproProductionReadTarget {
  param(
    [string]$TargetHost = $env:PGHOST,
    [string]$TargetUser = $env:PGUSER,
    [string]$ProjectRef = $env:PROD_PROJECT_REF
  )

  $blob = Get-RemapproTargetBlob -TargetHost $TargetHost -TargetUser $TargetUser -ProjectRef $ProjectRef

  if ($blob -match [regex]::Escape($script:RemapproTestRef)) {
    throw "REFUSED_TEST_PROJECT: production backup must not use $($script:RemapproTestRef)."
  }

  if ($blob -notmatch [regex]::Escape($script:RemapproProdRef)) {
    throw "REFUSED_NOT_PRODUCTION_PROJECT: backup host or user must contain $($script:RemapproProdRef)."
  }
}
