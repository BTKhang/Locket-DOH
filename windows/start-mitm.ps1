<#
  Locket Gold - run the mitm proxy in reverse mode (Windows).
  Everything arriving on TCP 443 is treated as api.revenuecat.com,
  so no iptables / no transparent redirection is needed.
  Keep this window open, or install it as a service (install-service.ps1).
#>
param(
  [string]$Root = "C:\locket-gold",
  [int]$ListenPort = 443,
  [switch]$NoRestart
)

$ErrorActionPreference = "Continue"
$logDir = "$Root\logs"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }

$log = Join-Path $logDir "mitm.log"
if ((Test-Path $log) -and ((Get-Item $log).Length -gt 50MB)) {
  Move-Item $log "$log.old" -Force
}

$mitmdump = "$Root\.venv\Scripts\mitmdump.exe"
$addon    = "$Root\mitm\addon.py"
$confdir  = "$Root\certs"

if (-not (Test-Path $mitmdump)) { Write-Host "mitmdump not found - run install-windows.ps1 first" -ForegroundColor Red; exit 1 }
if (-not (Test-Path $addon))    { Write-Host "addon.py not found at $addon" -ForegroundColor Red; exit 1 }

$mpArgs = @(
  "--mode", "reverse:https://api.revenuecat.com@$ListenPort",
  "--set", "confdir=$confdir",
  "--set", "connection_strategy=lazy",
  "--set", "stream_large_bodies=2m",
  "-s", $addon
)

Write-Host "Starting proxy on TCP $ListenPort -> api.revenuecat.com" -ForegroundColor Cyan
Write-Host "Log: $log"

while ($true) {
  $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  "[$stamp] ---- starting mitmdump ----" | Out-File -FilePath $log -Append -Encoding utf8
  & $mitmdump @mpArgs *>> $log
  $code = $LASTEXITCODE
  $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  "[$stamp] ---- mitmdump exited with code $code ----" | Out-File -FilePath $log -Append -Encoding utf8
  if ($NoRestart) { break }
  Start-Sleep -Seconds 5
}
