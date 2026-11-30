<#
  Locket Gold - quick health check.
#>
param(
  [string]$Root = "C:\locket-gold",
  [string]$TaskName = "LocketGoldMITM",
  [int]$ListenPort = 443
)

function Line($m, $c = "Gray") { Write-Host $m -ForegroundColor $c }

Line "==== Locket Gold - status ====" "Cyan"

# 1. scheduled task
$t = schtasks /Query /TN $TaskName /FO LIST 2>$null
if ($LASTEXITCODE -eq 0) {
  Line "Task  :"
  $t | ForEach-Object { if ($_ -match "\S") { Line "        $_" } }
} else {
  Line "Task  : not installed (running manually?)" "Yellow"
}

# 2. port
$listen = Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue
if ($listen) {
  $proc = Get-Process -Id $listen[0].OwningProcess -ErrorAction SilentlyContinue
  Line "Port  : TCP $ListenPort LISTENING (pid $($listen[0].OwningProcess) $($proc.ProcessName))" "Green"
} else {
  Line "Port  : NOT listening on TCP $ListenPort" "Red"
}

# 3. config sanity
$cfgPath = "$Root\mitm\config.json"
if (Test-Path $cfgPath) {
  try {
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    Line "api   : $($cfg.api_base)"
    if ($cfg.proxy_secret -like "CHANGE_ME*") { Line "secret: still the placeholder - set it!" "Red" }
    else { Line "secret: set" "Green" }
    Line "host  : accept_any_host=$($cfg.accept_any_host)  (must be true on Windows)"
  } catch { Line "config.json is not valid JSON" "Red" }
} else {
  Line "config.json missing" "Red"
}

# 4. CA
if (Test-Path "$Root\CA_BASE64.txt") {
  $len = (Get-Content "$Root\CA_BASE64.txt" -Raw).Length
  Line "CA    : CA_BASE64.txt present ($len chars)"
} else {
  Line "CA    : CA_BASE64.txt missing - run install-windows.ps1" "Red"
}

# 5. local TLS probe
Line "`n--- local probe https://127.0.0.1:$ListenPort/ ---"
try {
  $r = Invoke-WebRequest -Uri "https://127.0.0.1/" -Method Head -TimeoutSec 8 -UseBasicParsing -ErrorAction Stop
  Line "HTTP $($r.StatusCode) - proxy answered" "Green"
} catch {
  $msg = $_.Exception.Message
  if ($msg -match "SSL|certificate|trust") {
    Line "TLS handshake reached the proxy (self-signed cert rejected by Windows). Good sign." "Green"
  } else {
    Line "probe failed: $msg" "Yellow"
  }
}

# 6. log tail
Line "`n--- last 20 log lines ---"
$log = "$Root\logs\mitm.log"
if (Test-Path $log) { Get-Content $log -Tail 20 } else { Line "no log yet" "Yellow" }

Line "`n---- rewrite count in log ----"
if (Test-Path $log) {
  $n = (Select-String -Path $log -Pattern "REWRITE" -ErrorAction SilentlyContinue | Measure-Object).Count
  Line "REWRITE lines: $n"
}
