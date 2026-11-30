#Requires -RunAsAdministrator
<#
  Locket Gold - Windows VPS installer
  ------------------------------------
  - copies the project to C:\locket-gold
  - installs Python venv + mitmproxy
  - generates the Root CA (certs\mitmproxy-ca-cert.pem)
  - prints CA_BASE64 for the Cloudflare Worker
  - opens TCP 443 in Windows Firewall
  Run:  powershell -ExecutionPolicy Bypass -File install-windows.ps1
#>
param(
  [string]$Root = "C:\locket-gold",
  [int]$ListenPort = 443,
  [int]$TestPort = 18080
)

$ErrorActionPreference = "Stop"

function Info($m) { Write-Host "[*] $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "[+] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "[!] $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "[x] $m" -ForegroundColor Red; exit 1 }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Die "Run this script as Administrator (right click PowerShell -> Run as administrator)." }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src  = Split-Path -Parent $here
Info "Source: $src"
Info "Target: $Root"

# ---------------------------------------------------------------- 1. copy
if (-not (Test-Path $Root)) { New-Item -ItemType Directory -Force -Path $Root | Out-Null }
if ((Resolve-Path $src).Path -ne (Resolve-Path $Root).Path) {
  Info "Copying project files to $Root ..."
  Copy-Item -Path (Join-Path $src "*") -Destination $Root -Recurse -Force
  Ok "Files copied"
} else {
  Ok "Project already in place"
}
foreach ($d in @("$Root\logs", "$Root\certs")) {
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
}

# -------------------------------------------------------------- 2. python
$pyExe = $null
$pyArgs = @()
if (Get-Command py -ErrorAction SilentlyContinue) { $pyExe = "py"; $pyArgs = @("-3") }
elseif (Get-Command python -ErrorAction SilentlyContinue) { $pyExe = "python" }

if (-not $pyExe) {
  Warn "Python not found, trying winget ..."
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements --silent
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
    if (Get-Command py -ErrorAction SilentlyContinue) { $pyExe = "py"; $pyArgs = @("-3") }
    elseif (Get-Command python -ErrorAction SilentlyContinue) { $pyExe = "python" }
  }
}
if (-not $pyExe) {
  Die "Python 3.11+ is required. Install it from https://www.python.org/downloads/windows/ (check 'Add python.exe to PATH'), then run this script again."
}

$verText = (& $pyExe @pyArgs -c "import sys;print('%d.%d'%sys.version_info[:2])") 2>$null
Info "Python $verText detected"
if ([version]$verText -lt [version]"3.11") {
  Die "Python 3.11+ is required (mitmproxy needs it). Install Python 3.12 from python.org and run again."
}

# --------------------------------------------------------------- 3. venv
$venvPy = "$Root\.venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) {
  Info "Creating virtualenv ..."
  & $pyExe @pyArgs -m venv "$Root\.venv"
  if (-not (Test-Path $venvPy)) { Die "Could not create venv in $Root\.venv" }
}
Ok "venv ready: $venvPy"

Info "Installing mitmproxy + requests (2-5 minutes) ..."
& $venvPy -m pip install --upgrade pip --quiet
& $venvPy -m pip install "mitmproxy>=10.0.0" "requests>=2.31.0" --quiet
if ($LASTEXITCODE -ne 0) { Die "pip install failed. Check your internet connection." }
$mitmdump = "$Root\.venv\Scripts\mitmdump.exe"
if (-not (Test-Path $mitmdump)) { Die "mitmdump.exe not found after install." }
Ok "mitmproxy installed"

# ----------------------------------------------------------------- 4. CA
$caPem = "$Root\certs\mitmproxy-ca-cert.pem"
if (-not (Test-Path $caPem)) {
  Info "Generating Root CA (about 10 seconds) ..."
  $proc = Start-Process -FilePath $mitmdump `
    -ArgumentList @("--set", "confdir=$Root\certs", "--listen-port", "$TestPort", "-q") `
    -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 10
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
  Start-Sleep -Seconds 2
}
if (-not (Test-Path $caPem)) { Die "CA was not created at $caPem" }
Ok "Root CA: $caPem"

Info "Exporting base64 DER ..."
$pem = Get-Content $caPem -Raw
$b64 = ($pem -split "`r?`n" | Where-Object { $_ -notmatch "-----" }) -join ""
$b64 = ($b64 -replace "\s", "")
if ($b64.Length -lt 500) { Die "Unexpected CA content, aborting." }

Set-Content -Path "$Root\CA_BASE64.txt" -Value $b64 -NoNewline -Encoding ASCII
[IO.File]::WriteAllBytes("$Root\rootCA.cer", [Convert]::FromBase64String($b64))
Ok "CA_BASE64.txt and rootCA.cer written"

# ---------------------------------------------------------------- 5. config
$cfg = "$Root\mitm\config.json"
if (-not (Test-Path $cfg)) {
  Copy-Item "$Root\windows\config.windows.json" $cfg -Force
  Warn "config.json created from template - edit api_base + proxy_secret!"
} else {
  # Windows needs accept_any_host=true; patch it without touching user edits
  try {
    $j = Get-Content $cfg -Raw | ConvertFrom-Json
    if ($j.accept_any_host -ne $true) {
      $j | Add-Member -NotePropertyName accept_any_host -NotePropertyValue $true -Force
      ($j | ConvertTo-Json -Depth 10) | Set-Content $cfg -Encoding UTF8
      Ok "accept_any_host set to true (required on Windows)"
    } else {
      Ok "config.json already correct (accept_any_host=true)"
    }
  } catch {
    Warn "Could not patch config.json automatically - set accept_any_host=true by hand"
  }
}

# -------------------------------------------------------------- 6. firewall
$rule = "LocketGold MITM $ListenPort"
if (-not (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP `
    -LocalPort $ListenPort -Action Allow -Profile Any | Out-Null
  Ok "Firewall rule added for TCP $ListenPort"
} else {
  Ok "Firewall rule already present"
}

# ----------------------------------------------------------------- 7. port
$busy = Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  $owner = (Get-Process -Id $busy[0].OwningProcess -ErrorAction SilentlyContinue).ProcessName
  Warn "TCP $ListenPort is already in use by: $owner"
  Warn "Stop that service (often IIS / 'World Wide Web Publishing Service') or the proxy will not start."
} else {
  Ok "TCP $ListenPort is free"
}

Write-Host ""
Write-Host "================ DONE ================" -ForegroundColor Green
Write-Host "1) Edit C:\locket-gold\mitm\config.json"
Write-Host "     api_base     = https://doh.<your-domain>"
Write-Host "     proxy_secret = <same long random string as the Worker secret>"
Write-Host ""
Write-Host "2) Copy the whole CA_BASE64.txt content into the Worker variable CA_BASE64"
Write-Host "   (file: $Root\CA_BASE64.txt)"
Write-Host ""
Write-Host "3) Start the proxy:"
Write-Host "     powershell -ExecutionPolicy Bypass -File $Root\windows\start-mitm.ps1"
Write-Host "   or install it as a boot service:"
Write-Host "     powershell -ExecutionPolicy Bypass -File $Root\windows\install-service.ps1"
Write-Host ""
Write-Host "4) Check status:"
Write-Host "     powershell -ExecutionPolicy Bypass -File $Root\windows\check-status.ps1"
Write-Host "======================================"
