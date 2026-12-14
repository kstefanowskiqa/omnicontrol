param(
    [switch]$SkipPyInstaller
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
if ($env:Path -notlike "*\.cargo\bin*") { $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path" }

Write-Host "=== [1/3] Budowanie silnika Python (omnicontrol-backend.exe) ===" -ForegroundColor Cyan
Set-Location (Join-Path $Root "backend")
$engineArgs = @("build_engine.py")
if ($SkipPyInstaller) { $engineArgs += "--copy-only" }
& (Join-Path $Root "backend\.venv\Scripts\python.exe") @engineArgs
if ($LASTEXITCODE -ne 0) {
    throw "Etap [1/3] (build_engine.py) zakonczyl sie bledem (kod $LASTEXITCODE)."
}

$bundledExe = Join-Path $Root "desktop\src-tauri\resources\engine\omnicontrol-backend.exe"
if (-not (Test-Path -LiteralPath $bundledExe)) {
    throw "Brak spakowanego silnika w zasobach Tauri: $bundledExe"
}

Write-Host "=== [2/3] Budowanie aplikacji Tauri + instalatora Windows (NSIS) ===" -ForegroundColor Cyan
Set-Location (Join-Path $Root "desktop")
npm run tauri build
if ($LASTEXITCODE -ne 0) {
    throw "Etap [2/3] (npm run tauri build) zakonczyl sie bledem (kod $LASTEXITCODE)."
}

Write-Host "=== [3/3] Gotowe artefakty instalatora ===" -ForegroundColor Green
$bundleDir = Join-Path $Root "desktop\src-tauri\target\release\bundle\nsis"
Get-ChildItem $bundleDir -Filter "*.exe" | ForEach-Object {
    $sizeMb = [math]::Round($_.Length / 1MB, 1)
    if ($sizeMb -lt 50) {
        throw "Podejrzanie maly instalator ($sizeMb MB) - sprawdz katalog desktop\src-tauri\resources!"
    }
    $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash
    [PSCustomObject]@{
        File   = $_.Name
        SizeMB = $sizeMb
        SHA256 = $hash
        Path   = $_.FullName
    }
} | Format-List
