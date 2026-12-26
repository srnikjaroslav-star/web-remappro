# Shared target check. Does not connect and does not ask for a password.
# The decision uses only PGHOST and PGUSER.
# PGHOSTADDR and PGSERVICE are refused because they can redirect the connection.

$script:RemapproTestRef = "dfeyurjwcwuvngmsfhym"
$script:RemapproProdRef = "huswisewblkfcozdgvrq"

function Assert-RemapproNoRedirect {
  if (-not [string]::IsNullOrWhiteSpace($env:PGHOSTADDR)) {
    throw "REFUSED_PGHOSTADDR: PGHOSTADDR must be empty."
  }
  if (-not [string]::IsNullOrWhiteSpace($env:PGSERVICE)) {
    throw "REFUSED_PGSERVICE: PGSERVICE must be empty."
  }
}

function Get-RemapproHostUserBlob {
  param(
    [string]$TargetHost = $env:PGHOST,
    [string]$TargetUser = $env:PGUSER
  )

  if ([string]::IsNullOrWhiteSpace($TargetHost) -or [string]::IsNullOrWhiteSpace($TargetUser)) {
    throw "REFUSED_MISSING_TARGET: PGHOST and PGUSER are required."
  }

  return (@($TargetHost, $TargetUser) -join " ")
}

function Assert-RemapproTestTarget {
  param(
    [string]$TargetHost = $env:PGHOST,
    [string]$TargetUser = $env:PGUSER
  )

  Assert-RemapproNoRedirect
  $blob = Get-RemapproHostUserBlob -TargetHost $TargetHost -TargetUser $TargetUser

  if ($blob -match [regex]::Escape($script:RemapproProdRef)) {
    throw "REFUSED_PRODUCTION_PROJECT: writing scripts accept only $($script:RemapproTestRef)."
  }

  if ($blob -notmatch [regex]::Escape($script:RemapproTestRef)) {
    throw "REFUSED_NOT_TEST_PROJECT: PGHOST or PGUSER must contain $($script:RemapproTestRef)."
  }
}

function Assert-RemapproProductionReadTarget {
  param(
    [string]$TargetHost = $env:PGHOST,
    [string]$TargetUser = $env:PGUSER
  )

  Assert-RemapproNoRedirect
  $blob = Get-RemapproHostUserBlob -TargetHost $TargetHost -TargetUser $TargetUser

  if ($blob -match [regex]::Escape($script:RemapproTestRef)) {
    throw "REFUSED_TEST_PROJECT: production backup must not use $($script:RemapproTestRef)."
  }

  if ($blob -notmatch [regex]::Escape($script:RemapproProdRef)) {
    throw "REFUSED_NOT_PRODUCTION_PROJECT: PGHOST or PGUSER must contain $($script:RemapproProdRef)."
  }
}

function Get-RemapproDbPassword {
  param(
    [Parameter(Mandatory = $true)]
    [string]$UserName
  )

  $credential = Get-Credential -UserName $UserName -Message "Zadaj heslo databazy"
  if ($null -eq $credential) {
    throw "Password prompt was cancelled."
  }

  return $credential.GetNetworkCredential().Password
}
