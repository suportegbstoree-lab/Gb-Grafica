using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Management.Automation.Language;

class Program {
  static void Check(bool value, string reason) { if (!value) throw new Exception(reason); }
  static void Wait(Func<bool> condition, string reason) {
    var clock = Stopwatch.StartNew();
    while (!condition()) { if (clock.ElapsedMilliseconds > 7000) throw new Exception(reason); Thread.Sleep(15); }
  }
  static void Main(string[] args) {
    for (int i = 1; i < args.Length; i++) {
      Token[] tokens; ParseError[] errors; Parser.ParseFile(args[i], out tokens, out errors);
      Check(errors.Length == 0, args[i] + ": " + (errors.Length > 0 ? errors[0].Message : ""));
    }
    var root = args[0]; var node = Path.Combine(root, "node.exe"); var script = Path.Combine(root, "agent.mjs");
    var info = GBTrayProcess.StartInfo(node, root);
    Check(info.FileName == node && info.CreateNoWindow && !info.UseShellExecute, "processo deve ser direto, oculto e sem shell");
    Check(info.RedirectStandardInput && info.RedirectStandardOutput && info.RedirectStandardError, "canais de controle/diagnostico");
    Check(info.Arguments == GBTrayProcess.Quote(script) + " --background", "caminho Unicode/espacos e flag literal");
    try { GBTrayProcess.StartInfo("/outro/node.exe", root); throw new Exception("aceitou Node externo"); } catch (ArgumentException) { }
    try { GBTrayProcess.Quote("arquivo\"injetado"); throw new Exception("aceitou aspas"); } catch (ArgumentException) { }
    Check(!GBTrayProcess.SafeLog("Bearer segredo https://storage.googleapis.com/file?token=privado").Contains("segredo"), "token exposto");
    Check(!GBTrayProcess.SafeLog("https://storage.googleapis.com/file?token=privado").Contains("privado"), "URL assinada exposta");
    using (var bounded = new GBTrayProcess()) {
      for (int n = 0; n < 1000; n++) bounded.Enqueue("linha " + n);
      var logs = bounded.Drain(); Check(logs.Length == 500 && logs[499].EndsWith("linha 999"), "registro deve ter limite");
    }
    File.WriteAllText(script, "let stopping=false, ready=false;console.log('STARTED');console.error('Bearer segredo https://storage.googleapis.com/pdf?token=privado');process.stdin.setEncoding('utf8');process.stdin.on('data',s=>{if(s.includes('GB_STOP')){stopping=true;if(ready)process.exit(0);}});setTimeout(()=>{console.log('PRINT_RECEIPT');ready=true;if(stopping)process.exit(0);},600);setTimeout(()=>process.exit(99),5000);");
    using (var process = new GBTrayProcess()) {
      var logs = new List<string>(); process.Start(node, root);
      Wait(() => { logs.AddRange(process.Drain()); return logs.Exists(s => s.Contains("STARTED")); }, "processo nao iniciou");
      process.RequestStop(); process.RequestStop();
      Check(!process.HasExited, "Sair interrompeu a tarefa em andamento");
      Wait(() => process.HasExited, "processo nao encerrou apos recibo"); logs.AddRange(process.Drain());
      Check(process.ExitCode == 0, "saida nao graciosa"); Check(logs.FindAll(s => s.Contains("PRINT_RECEIPT")).Count == 1, "recibo deve concluir exatamente uma vez");
      Check(!String.Join("\n", logs).Contains("segredo") && !String.Join("\n", logs).Contains("privado"), "diagnostico exposto");
    }
    File.WriteAllText(script, "console.error('DEPENDENCIA_AUSENTE');process.exitCode=7;");
    using (var process = new GBTrayProcess()) {
      process.Start(node, root); Wait(() => process.HasExited, "falha nao encerrou");
      Check(process.ExitCode == 7 && String.Join("\n", process.Drain()).Contains("DEPENDENCIA_AUSENTE"), "erro deve ficar disponivel no diagnostico");
    }
    Console.WriteLine("Bandeja: fontes compiladas, PowerShell valido, processo Node real com argumentos literais, logs limitados/redigidos, erro de inicio e parada apos recibo verificados. Interface/tray Windows requer teste no cliente.");
  }
}
