<#
  Locket Gold - stop & remove the auto-start task and the firewall rule.
#>
#Requires -RunAsAdministrator
param(
  [string]$TaskName = "LocketGoldMITM",
  [int]$ListenPort = 443
)

Write-Host "[*] Stopping task $TaskName ..." -ForegroundColor Cyan
schtasks /End /TN $TaskName 2>$null | Out-Null
schtasks /Delete /TN $TaskName /F 2>$null | Out-Null

$rule = "LocketGold MITM $ListenPort"
if (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue) {
  Remove-NetFirewallRule -DisplayName $rule
  Write-Host "[+] Firewall rule removed" -ForegroundColor Green
}

Write-Host "[+] Done. Files in C:\locket-gold were NOT deleted." -ForegroundColor Green
Write-Host "    Delete the folder manually if you want a full cleanup."
