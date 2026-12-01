$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Join-Path $env:LOCALAPPDATA 'GBGrafica\PrintAgent'
New-Item -ItemType Directory -Force -Path $root | Out-Null
# Station token and journals are available only to the Windows user and SYSTEM.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $root /inheritance:r /grant:r "${identity}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível proteger a pasta do agente.' }
Copy-Item (Join-Path $PSScriptRoot 'agent.mjs') (Join-Path $root 'agent.mjs') -Force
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
$locations = @((Join-Path $env:LOCALAPPDATA 'SumatraPDF\SumatraPDF.exe'), (Join-Path $env:ProgramFiles 'SumatraPDF\SumatraPDF.exe'))
if (${env:ProgramFiles(x86)}) { $locations += (Join-Path ${env:ProgramFiles(x86)} 'SumatraPDF\SumatraPDF.exe') }
if (!($locations | Where-Object { Test-Path $_ })) {
  if (!(Get-Command winget.exe -ErrorAction SilentlyContinue)) { throw 'Instale SumatraPDF em https://www.sumatrapdfreader.org/download-free-pdf-viewer e execute Instalar.cmd novamente.' }
  & winget.exe install --id SumatraPDF.SumatraPDF --exact --silent --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível instalar SumatraPDF. Instale pelo site oficial e tente novamente.' }
}
& $node (Join-Path $root 'agent.mjs') --setup
if ($LASTEXITCODE -ne 0) { throw 'Pareamento não concluído. Execute Instalar.cmd novamente.' }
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
