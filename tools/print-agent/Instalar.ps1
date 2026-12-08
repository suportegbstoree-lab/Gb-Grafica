$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Join-Path $env:LOCALAPPDATA 'GBGrafica\PrintAgent'
New-Item -ItemType Directory -Force -Path $root | Out-Null
# Station token and journals are available only to the Windows user and SYSTEM.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $root /inheritance:r /grant:r "${identity}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível proteger a pasta do agente.' }
$trayMutex = $null
try { $trayMutex = [Threading.Mutex]::OpenExisting(('Local\GBGrafica.PrintAgent.Tray-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) }
catch [Threading.WaitHandleCannotBeOpenedException] { }
if ($trayMutex) { $trayMutex.Dispose(); throw 'Use Sair no icone do Agente GB na bandeja antes de atualizar. Minimizar ou fechar o diagnostico nao encerra o agente.' }
# Updating an installed station preserves its token and journal. Never replace a running agent.
$lockFile = Join-Path $root 'agent.lock'
if (Test-Path $lockFile) {
  $agentProcessId = 0
  if (![int]::TryParse((Get-Content -Raw $lockFile).Trim(), [ref]$agentProcessId)) { throw 'Trava do agente inválida. Confira a instalação antes de atualizar.' }
  if (Get-Process -Id $agentProcessId -ErrorAction SilentlyContinue) { throw 'Encerre o Agente GB antes de atualizar: use Sair na bandeja ou Ctrl+C no terminal antigo.' }
}
$journalFile = Join-Path $root 'journal.json'
$localLock = Join-Path $root 'local.lock'
if (Test-Path $localLock) {
  $localWorkerId = 0
  if (![int]::TryParse((Get-Content -Raw $localLock).Trim(), [ref]$localWorkerId)) { throw 'Trava local invalida. Confira a instalacao antes de atualizar.' }
  if (Get-Process -Id $localWorkerId -ErrorAction SilentlyContinue) { throw 'Aguarde a impressao local encerrar antes de atualizar o agente.' }
}
if (Test-Path $journalFile) {
  $pending = Get-Content -Raw $journalFile | ConvertFrom-Json
  if ($pending.id -and $pending.phase -ne 'acked') { Write-Host 'Impressao pendente preservada. O agente atualizado recuperara o recibo sem repetir a impressao automaticamente.' }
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
  foreach ($registryRoot in @('HKCU:\SOFTWARE\GPL Ghostscript', 'HKLM:\SOFTWARE\GPL Ghostscript', 'HKLM:\SOFTWARE\WOW6432Node\GPL Ghostscript')) {
    if (!(Test-Path $registryRoot)) { continue }
    foreach ($entry in (Get-ChildItem $registryRoot | Where-Object { $_.PSChildName -match '^[0-9]+(?:\.[0-9]+)+$' } | Sort-Object { [version]$_.PSChildName } -Descending)) {
      $dll = (Get-ItemProperty -LiteralPath $entry.PSPath -ErrorAction SilentlyContinue).GS_DLL
      if ($dll) { $candidates += Join-Path (Split-Path $dll -Parent) 'gswin64c.exe' }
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
# Use the original printing engine, installed privately with an exact official hash.
$sumatra = Join-Path $root 'SumatraPDF.exe'
$sumatraZip = Join-Path $root 'sumatra-download.zip'
$sumatraPartial = $sumatraZip + '.partial'
try {
  Write-Host 'Baixando SumatraPDF oficial 3.6.1 x64 (aproximadamente 10 MB)...'
  Invoke-WebRequest -UseBasicParsing 'https://www.sumatrapdfreader.org/dl/rel/3.6.1/SumatraPDF-3.6.1-64.zip' -OutFile $sumatraPartial
  if ((Get-FileHash $sumatraPartial -Algorithm SHA256).Hash.ToLower() -ne '98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544') { throw 'Falha na verificacao SHA-256 do SumatraPDF. Nenhum executavel foi iniciado.' }
  Move-Item -LiteralPath $sumatraPartial -Destination $sumatraZip -Force
  $sumatraFolder = Join-Path $root 'sumatra-extract'
  Expand-Archive -LiteralPath $sumatraZip -DestinationPath $sumatraFolder -Force
  Copy-Item -LiteralPath (Join-Path $sumatraFolder 'SumatraPDF-3.6.1-64.exe') -Destination $sumatra -Force
} finally {
  Remove-Item -LiteralPath $sumatraPartial, $sumatraZip -Force -ErrorAction SilentlyContinue
  if ($sumatraFolder) { Remove-Item -LiteralPath $sumatraFolder -Recurse -Force -ErrorAction SilentlyContinue }
}
# Download the publisher's unmodified installer and verify its release SHA-256.
# Artifex disables silent installation: its own license/setup window must stay visible.
$ghostscript = Find-Ghostscript
if (!$ghostscript) {
  $ghostscriptUrl = 'https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10080/gs10080w64.exe'
  $ghostscriptSha256 = '52a91b8bf09298788d7a57b9206127026c23eacd75405f0a131e26dc381dce50'
  $ghostscriptInstaller = Join-Path $root 'gs10080w64.exe'
  if (!(Test-Path $ghostscriptInstaller) -or (Get-FileHash $ghostscriptInstaller -Algorithm SHA256).Hash.ToLower() -ne $ghostscriptSha256) {
    $partial = $ghostscriptInstaller + '.partial'
    try {
      Write-Host 'Baixando Ghostscript oficial 10.08 x64 (aproximadamente 62 MB)...'
      Invoke-WebRequest -UseBasicParsing $ghostscriptUrl -OutFile $partial
      if ((Get-FileHash $partial -Algorithm SHA256).Hash.ToLower() -ne $ghostscriptSha256) { throw 'O Ghostscript baixado falhou na verificacao SHA-256. Nenhum instalador foi executado.' }
      Move-Item -LiteralPath $partial -Destination $ghostscriptInstaller -Force
    } finally { Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue }
  }
  Write-Host 'Conclua a janela oficial do Ghostscript (licenca GNU AGPL). O agente continuara depois.'
  $installProcess = Start-Process -FilePath $ghostscriptInstaller -PassThru -Wait
  if ($installProcess.ExitCode -notin @(0, 3010)) { throw 'A instalacao do Ghostscript foi cancelada ou falhou. Execute Instalar.cmd novamente.' }
  $ghostscript = Find-Ghostscript
  if (!$ghostscript) { throw 'Ghostscript x64 atual nao encontrado apos a instalacao. Use a pasta padrao do instalador ou confira o caminho em config.json.' }
}
Write-Host ('Ghostscript encontrado: ' + $ghostscript)
Copy-Item (Join-Path $PSScriptRoot 'agent.mjs') (Join-Path $root 'agent.mjs') -Force
Copy-Item (Join-Path $PSScriptRoot 'local-print.mjs') (Join-Path $root 'local-print.mjs') -Force
Copy-Item (Join-Path $PSScriptRoot 'windows-spool.ps1') (Join-Path $root 'windows-spool.ps1') -Force
Copy-Item (Join-Path $PSScriptRoot 'Bandeja.ps1') (Join-Path $root 'Bandeja.ps1') -Force
if (!$existingConfig) {
  & $node (Join-Path $root 'agent.mjs') --setup
  if ($LASTEXITCODE -ne 0) { throw 'Pareamento não concluído. Execute Instalar.cmd novamente.' }
} else {
  Write-Host 'Atualização concluída. Pareamento e diário existentes foram preservados.'
}
# Remember custom Ghostscript installations too. Preserve all pairing and journal data.
$pairedConfig = Get-Content -Raw $configFile | ConvertFrom-Json
$pairedConfig | Add-Member -NotePropertyName ghostscript -NotePropertyValue $ghostscript -Force
$pairedConfig | Add-Member -NotePropertyName sumatra -NotePropertyValue $sumatra -Force
$pairedConfig | Add-Member -NotePropertyName printEngine -NotePropertyValue 'sumatra' -Force
$temporaryConfig = $configFile + '.install-tmp'
[IO.File]::WriteAllText($temporaryConfig, ($pairedConfig | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))
Move-Item -LiteralPath $temporaryConfig -Destination $configFile -Force
$launcher = Join-Path $root 'Iniciar.cmd'
$windowsPowerShell = Join-Path $PSHOME 'powershell.exe'
$trayArguments = '-NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $root 'Bandeja.ps1') + '" -NodePath "' + $node + '"'
@('@echo off', ('start "" "' + $windowsPowerShell + '" ' + $trayArguments)) | Set-Content -Encoding Default $launcher
$shell = New-Object -ComObject WScript.Shell
$desktopShortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Iniciar Agente GB.lnk'))
$desktopShortcut.TargetPath = $windowsPowerShell
$desktopShortcut.Arguments = $trayArguments
$desktopShortcut.WorkingDirectory = $root
$desktopShortcut.IconLocation = $sumatra
$desktopShortcut.Save()
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Iniciar Agente GB.cmd') -Force -ErrorAction SilentlyContinue
$answer = Read-Host 'Iniciar o agente ao entrar no Windows? [S/n]'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Agente GB.lnk'
if ($answer -notmatch '^[Nn]') {
  $shortcut = $shell.CreateShortcut($startupShortcut)
  $shortcut.TargetPath = $windowsPowerShell
  $shortcut.Arguments = $trayArguments + ' -StartHidden'
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = $sumatra
  $shortcut.Save()
} else {
  Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue
}
Write-Host 'Instalado. Abrindo o diagnostico do Agente GB. Minimizar leva para a bandeja; Sair encerra apos a tarefa atual.'
Start-Process -FilePath $windowsPowerShell -ArgumentList $trayArguments -WorkingDirectory $root -WindowStyle Hidden
