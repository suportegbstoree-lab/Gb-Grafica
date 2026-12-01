$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Join-Path $env:LOCALAPPDATA 'GBGrafica\PrintAgent'
New-Item -ItemType Directory -Force -Path $root | Out-Null
# Station token and journals are available only to the Windows user and SYSTEM.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $root /inheritance:r /grant:r "${identity}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível proteger a pasta do agente.' }
# Updating an installed station preserves its token and journal. Never replace a running agent.
$lockFile = Join-Path $root 'agent.lock'
if (Test-Path $lockFile) {
  $agentProcessId = 0
  if (![int]::TryParse((Get-Content -Raw $lockFile).Trim(), [ref]$agentProcessId)) { throw 'Trava do agente inválida. Confira a instalação antes de atualizar.' }
  if (Get-Process -Id $agentProcessId -ErrorAction SilentlyContinue) { throw 'Feche a janela do Agente GB antes de atualizar.' }
}
$journalFile = Join-Path $root 'journal.json'
if (Test-Path $journalFile) {
  $pending = Get-Content -Raw $journalFile | ConvertFrom-Json
  if ($pending.id -and $pending.phase -ne 'acked') { throw 'Há uma impressão pendente. Resolva no site e deixe o agente confirmar antes de atualizar.' }
}
$configFile = Join-Path $root 'config.json'
$existingConfig = if (Test-Path $configFile) { Get-Content -Raw $configFile | ConvertFrom-Json } else { $null }
function Find-Ghostscript {
  $candidates = @()
  if ($existingConfig -and $existingConfig.ghostscript) { $candidates += $existingConfig.ghostscript }
  foreach ($folder in (@($env:ProgramFiles, $env:ProgramW6432, ${env:ProgramFiles(x86)}) | Where-Object { $_ } | Select-Object -Unique)) {
    $base = Join-Path $folder 'gs'
    if (Test-Path $base) {
      $candidates += Get-ChildItem -Directory $base | Where-Object { $_.Name -match '^gs[0-9]+(?:\.[0-9]+)+$' } | Sort-Object { [version]($_.Name.Substring(2)) } -Descending | ForEach-Object { Join-Path $_.FullName 'bin\gswin64c.exe' }
    }
  }
  foreach ($candidate in $candidates) {
    if (!(Test-Path $candidate)) { continue }
    $versionText = (& $candidate --version | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and $versionText -match '^([0-9]+)\.([0-9]+)(?:\.([0-9]+))?$' -and ([int]$Matches[1] -gt 10 -or ([int]$Matches[1] -eq 10 -and [int]$Matches[2] -ge 8))) { return $candidate }
  }
  return $null
}
if (![Environment]::Is64BitOperatingSystem) { throw 'Este agente requer Windows de 64 bits.' }
$architecture = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$dist = 'https://nodejs.org/dist/latest-v22.x/'
$checksumPath = Join-Path $root 'SHASUMS256.txt'
Invoke-WebRequest -UseBasicParsing ($dist + 'SHASUMS256.txt') -OutFile $checksumPath
$lines = Get-Content -Encoding ASCII $checksumPath
$pattern = '^([a-f0-9]{64})\s+(node-v22\.\d+\.\d+-win-' + $architecture + '\.zip)\s*$'
$match = $lines | ForEach-Object { if ($_ -match $pattern) { [PSCustomObject]@{ Hash = $Matches[1]; File = $Matches[2] } } } | Select-Object -First 1
if (!$match) { throw 'Não foi possível localizar a versão oficial do Node 22.' }
$archive = Join-Path $root 'node.zip'
Invoke-WebRequest -UseBasicParsing ($dist + $match.File) -OutFile $archive
if ((Get-FileHash $archive -Algorithm SHA256).Hash.ToLower() -ne $match.Hash) { Remove-Item $archive; throw 'Falha na verificação do Node. Instalação interrompida.' }
Expand-Archive $archive -DestinationPath $root -Force
$node = Join-Path (Join-Path $root ($match.File -replace '\.zip$', '')) 'node.exe'
Remove-Item $archive
# Ghostscript is installed separately from the official publisher; no binary is redistributed.
$ghostscript = Find-Ghostscript
if (!$ghostscript) {
  Write-Host 'Para a saída térmica de 1 bit, instale GPL Ghostscript x64 10.08 ou superior pelo site oficial que será aberto.'
  Start-Process 'https://ghostscript.com/releases/gsdnld.html'
  Read-Host 'Conclua a instalação do GPL Ghostscript e pressione Enter para continuar'
  $ghostscript = Find-Ghostscript
  if (!$ghostscript) { throw 'Ghostscript x64 atual não encontrado. Instale a versão atual e execute Instalar.cmd novamente.' }
}
Copy-Item (Join-Path $PSScriptRoot 'agent.mjs') (Join-Path $root 'agent.mjs') -Force
if (!$existingConfig) {
  & $node (Join-Path $root 'agent.mjs') --setup
  if ($LASTEXITCODE -ne 0) { throw 'Pareamento não concluído. Execute Instalar.cmd novamente.' }
} else {
  Write-Host 'Atualização concluída. Pareamento e diário existentes foram preservados.'
}
$launcher = Join-Path $root 'Iniciar.cmd'
@('@echo off', ('"%LOCALAPPDATA%\GBGrafica\PrintAgent\' + ($match.File -replace '\.zip$', '') + '\node.exe" "%LOCALAPPDATA%\GBGrafica\PrintAgent\agent.mjs"'), 'pause') | Set-Content -Encoding Default $launcher
Copy-Item $launcher (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Iniciar Agente GB.cmd') -Force
$answer = Read-Host 'Iniciar o agente ao entrar no Windows? [S/n]'
if ($answer -notmatch '^[Nn]') {
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Agente GB.lnk'))
  $shortcut.TargetPath = $node
  $shortcut.Arguments = '"' + (Join-Path $root 'agent.mjs') + '"'
  $shortcut.WorkingDirectory = $root
  $shortcut.WindowStyle = 7
  $shortcut.Save()
}
Write-Host 'Instalado. Abra Iniciar Agente GB na área de trabalho e selecione a impressora no site.'
