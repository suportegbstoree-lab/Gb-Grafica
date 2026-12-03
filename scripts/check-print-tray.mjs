/** Optional development check: .NET 8 SDK; never installed or required on the client. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dotnet = process.argv[2] || 'dotnet', root = fileURLToPath(new URL('../', import.meta.url));
if (process.platform !== 'linux') throw new Error('Validacao isolada preparada para Linux com SDK .NET 8.');
const directory = mkdtempSync(path.join(tmpdir(), 'gb-tray-check-')), bridge = path.join(directory, 'bridge'), checks = path.join(directory, 'checks');
const env = { ...process.env, DOTNET_CLI_HOME: path.join(directory, 'dotnet-home'), DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
const run = args => execFileSync(dotnet, args, { env, timeout: 240000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' });
try {
  mkdirSync(bridge); mkdirSync(checks);
  const script = path.join(root, 'tools/print-agent/Bandeja.ps1'), source = readFileSync(script, 'utf8').replace(/\r\n/g, '\n');
  const body = source.split("@'\n")[1]?.split("\n'@")[0]; if (!body) throw new Error('Codigo C# da bandeja nao encontrado.');
  writeFileSync(path.join(bridge, 'Tray.cs'), body);
  writeFileSync(path.join(bridge, 'bridge.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net48</TargetFramework><LangVersion>5</LangVersion><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup><ItemGroup><Reference Include="System.Windows.Forms" /><Reference Include="System.Drawing" /></ItemGroup></Project>');
  writeFileSync(path.join(checks, 'Program.cs'), readFileSync(path.join(root, 'test/print-agent/TrayChecks.cs')));
  writeFileSync(path.join(checks, 'checks.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup><ItemGroup><Reference Include="bridge"><HintPath>../bridge/bin/Debug/net48/bridge.dll</HintPath></Reference><PackageReference Include="System.Management.Automation" Version="7.4.0" /></ItemGroup></Project>');
  const station = path.join(directory, 'estacao com espacos e acento é & literal'); mkdirSync(station);
  symlinkSync(process.execPath, path.join(station, 'node.exe'));
  process.stdout.write('Compilando bandeja real em C# 5 contra .NET Framework 4.8 / Windows Forms...\n');
  process.stdout.write(run(['build', path.join(bridge, 'bridge.csproj'), '--nologo']));
  process.stdout.write('Validando sintaxe PowerShell, processo oculto, logs e parada graciosa...\n');
  process.stdout.write(run(['run', '--project', path.join(checks, 'checks.csproj'), '--', station, script, path.join(root, 'tools/print-agent/Instalar.ps1'), path.join(root, 'tools/print-agent/windows-spool.ps1')]));
} finally { rmSync(directory, { recursive: true, force: true }); }
