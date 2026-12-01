/** Optional Linux validation: .NET 8 SDK + gcc. No physical printer, service credentials or Windows binary. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.platform !== 'linux') throw new Error('Execute esta verificacao de isolamento no Linux, com gcc e .NET 8 SDK.');
const dotnet = process.argv[2] || 'dotnet', root = fileURLToPath(new URL('../', import.meta.url));
const directory = mkdtempSync(path.join(tmpdir(), 'gb-spool-check-')), bridge = path.join(directory, 'bridge'), checks = path.join(directory, 'checks');
const env = { ...process.env, DOTNET_CLI_HOME: path.join(directory, 'dotnet-home'), DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
const run = (exe, args) => execFileSync(exe, args, { env, timeout: 240000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' });
try {
  mkdirSync(bridge); mkdirSync(checks);
  const script = path.join(root, 'tools/print-agent/windows-spool.ps1'), source = readFileSync(script, 'utf8');
  const body = source.split("@'\n")[1]?.split("\n'@")[0]; if (!body) throw new Error('Codigo C# do spooler nao encontrado.');
  writeFileSync(path.join(bridge, 'Printer.cs'), body);
  writeFileSync(path.join(bridge, 'bridge.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0-windows</TargetFramework><UseWindowsForms>true</UseWindowsForms><EnableWindowsTargeting>true</EnableWindowsTargeting><LangVersion>5</LangVersion><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup></Project>');
  writeFileSync(path.join(checks, 'Program.cs'), readFileSync(path.join(root, 'test/print-agent/WindowsSpoolChecks.cs')));
  writeFileSync(path.join(checks, 'checks.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup><ItemGroup><Reference Include="bridge"><HintPath>../bridge/bin/Debug/net8.0-windows/bridge.dll</HintPath></Reference><PackageReference Include="System.Management.Automation" Version="7.4.0" /></ItemGroup></Project>');
  const shim = path.join(directory, 'libgbshim.so');
  run('gcc', ['-shared', '-fPIC', '-o', shim, path.join(root, 'test/print-agent/native-shim.c')]);
  process.stdout.write('Compilando a ponte C# atual em linguagem C# 5...\n');
  run(dotnet, ['build', path.join(bridge, 'bridge.csproj'), '--nologo']);
  process.stdout.write('Validando sintaxe PowerShell e chamadas nativas com driver simulado...\n');
  process.stdout.write(run(dotnet, ['run', '--project', path.join(checks, 'checks.csproj'), '--', shim, path.join(directory, 'label.bmp'), script, path.join(root, 'tools/print-agent/Instalar.ps1')]));
} finally { rmSync(directory, { recursive: true, force: true }); }
