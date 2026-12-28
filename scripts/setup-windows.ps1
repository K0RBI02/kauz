# Kauz – Einrichtung auf Windows 10/11.
# Start (PowerShell im Projektordner):
#   powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Say($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

if (-not (Has winget)) { throw 'winget fehlt – „App Installer“ aus dem Microsoft Store installieren.' }

Say 'Visual Studio Build Tools (C++) – dauert beim ersten Mal ein paar Minuten'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
function Has-Cpp {
  (Test-Path $vswhere) -and [bool](& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
}
if (-not (Has-Cpp)) {
  $existing = if (Test-Path $vswhere) { & $vswhere -products * -property installationPath | Select-Object -First 1 }
  if ($existing) {
    # Visual Studio / Build Tools sind da, aber ohne C++ – Workload nachrüsten.
    & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\setup.exe" modify --installPath "$existing" `
      --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --passive --wait --norestart | Out-Null
  } else {
    winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-source-agreements --accept-package-agreements `
      --override '--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
  }
  if (-not (Has-Cpp)) { throw 'C++ Build Tools fehlen noch – im „Visual Studio Installer“ den Workload „Desktopentwicklung mit C++“ anhaken.' }
} else { Write-Host 'schon installiert' }

Say 'LLVM (libclang für bindgen)'
if (-not (Test-Path "$env:ProgramFiles\LLVM\bin\libclang.dll")) {
  winget install -e --id LLVM.LLVM --accept-source-agreements --accept-package-agreements
}
[Environment]::SetEnvironmentVariable('LIBCLANG_PATH', "$env:ProgramFiles\LLVM\bin", 'User')
$env:LIBCLANG_PATH = "$env:ProgramFiles\LLVM\bin"

Say 'Rust'
if (-not (Has rustup)) {
  winget install -e --id Rustlang.Rustup --accept-source-agreements --accept-package-agreements
  Refresh-Path
}
rustup default stable-msvc | Out-Null
rustc --version

Say 'Node.js'
if (-not (Has node)) {
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  Refresh-Path
}
node -v
npm install

Say 'Konfiguration (.env)'
if (Test-Path .env) {
  Write-Host '.env existiert schon – bleibt unverändert.'
} else {
  $sb  = Read-Host 'Supabase Project URL'
  $key = Read-Host 'Supabase publishable key'
  $ps  = Read-Host 'PowerSync Instanz-URL'
  [IO.File]::WriteAllText("$PWD\.env", "VITE_SUPABASE_URL=$sb`nVITE_SUPABASE_ANON_KEY=$key`nVITE_POWERSYNC_URL=$ps`n")
  Write-Host '.env geschrieben.'
}

Say 'Fertig'
Write-Host '  Start:  npm run tauri dev'
Write-Host '  (Falls rustc/node „nicht gefunden“: neues Terminal öffnen.)'
