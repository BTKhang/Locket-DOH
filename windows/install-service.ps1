<#
  Locket Gold - install the proxy as an auto-start Windows service (Scheduled Task, SYSTEM).
  Run as Administrator.  Stop/remove with uninstall-service.ps1.
#>
#Requires -RunAsAdministrator
param(
  [string]$Root = "C:\locket-gold",
  [string]$TaskName = "LocketGoldMITM"
)

$ErrorActionPreference = "Stop"
function Ok($m) { Write-Host "[+] $m" -ForegroundColor Green }
function Info($m) { Write-Host "[*] $m" -ForegroundColor Cyan }

$script = "$Root\windows\start-mitm.ps1"
if (-not (Test-Path $script)) { Write-Host "[x] $script not found" -ForegroundColor Red; exit 1 }

$action = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`" -Root `"$Root`""

Info "Registering scheduled task $TaskName ..."
schtasks /Create /TN $TaskName /TR $action /SC ONSTART /RU SYSTEM /RL HIGHEST /F | Out-Null
schtasks /Run /TN $TaskName | Out-Null
Start-Sleep -Seconds 5

$state = (schtasks /Query /TN $TaskName /FO LIST | Select-String "Status|Trang thai").ToString()
Ok "Task created and started ($state)"

$listen = Get-NetTCPConnection -LocalPort 443 -State Listen -ErrorAction SilentlyContinue
if ($listen) {
  Ok "TCP 443 is listening - proxy is up"
} else {
  Write-Host "[!] Nothing is listening on 443 yet. Check $Root\logs\mitm.log" -ForegroundColor Yellow
}
