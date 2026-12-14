$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
if ($env:Path -notlike "*\.cargo\bin*") { $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path" }

$enginePort = 17420
$wdaBasePort = 8100
$mjpegBasePort = 9100
$configPath = Join-Path $Root "config.json"

if (Test-Path -LiteralPath $configPath) {
    try {
        $cfg = Get-Content -Raw -Encoding UTF8 -LiteralPath $configPath | ConvertFrom-Json
        if ($cfg.ios_engine) {
            if ($cfg.ios_engine.engine_port) { $enginePort = [int]$cfg.ios_engine.engine_port }
            if ($cfg.ios_engine.wda_base_port) { $wdaBasePort = [int]$cfg.ios_engine.wda_base_port }
            if ($cfg.ios_engine.mjpeg_base_port) { $mjpegBasePort = [int]$cfg.ios_engine.mjpeg_base_port }
        }
    } catch {
        Write-Host "Uwaga: nie udalo sie odczytac portow z config.json, uzyto domyslnych." -ForegroundColor Yellow
    }
}

$portsToFree = @($enginePort, $wdaBasePort, $mjpegBasePort)
foreach ($port in $portsToFree) {
    $stale = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    if ($stale) {
        $stale | ForEach-Object { taskkill /PID $_ /T /F 2>$null | Out-Null }
    }
}
Start-Sleep -Milliseconds 300

$backendDir = Join-Path $Root "backend"
Write-Host "Start silnika OmniControl (Python, port $enginePort)..." -ForegroundColor Cyan
$procArgs = @{
    FilePath               = (Join-Path $backendDir ".venv\Scripts\python.exe")
    ArgumentList           = "main.py"
    WorkingDirectory       = $backendDir
    RedirectStandardOutput = (Join-Path $backendDir "backend_out.log")
    RedirectStandardError  = (Join-Path $backendDir "backend_err.log")
    WindowStyle            = "Hidden"
    PassThru               = $true
}
$backend = Start-Process @procArgs

try {
    Start-Sleep -Seconds 2
    if ($backend.HasExited) {
        Write-Host "Silnik Python zakonczyl dzialanie z bledem:" -ForegroundColor Red
        $errLog = Join-Path $backendDir "backend_err.log"
        if (Test-Path -LiteralPath $errLog) {
            Get-Content -LiteralPath $errLog
        }
        exit 1
    }

    Write-Host "Start okna OmniControl..." -ForegroundColor Cyan
    $env:VITE_API_BASE = "http://127.0.0.1:$enginePort"
    Set-Location (Join-Path $Root "desktop")
    npm run tauri dev
}
finally {
    Write-Host "Zamykanie silnika OmniControl i tuneli..." -ForegroundColor DarkGray
    try {
        Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$enginePort/api/system/shutdown" -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null
    } catch {}
    Start-Sleep -Milliseconds 300
    if ($backend -and -not $backend.HasExited) {
        taskkill /PID $backend.Id /T /F 2>$null | Out-Null
    }
}
