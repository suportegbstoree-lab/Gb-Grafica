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
    string localPrinter = "Termica USB \" $(literal) & nome";
    var localFiles = new string[] { Path.Combine(root, "pedido é & literal.pdf"), Path.Combine(root, "segundo (2).PDF") };
    string request = GBTrayProcess.WriteLocalRequest(root, localPrinter, 3, localFiles);
    var requestLines = File.ReadAllLines(request);
    Check(requestLines.Length == 5 && requestLines[0] == "GB_LOCAL_PRINT_V1" && requestLines[2] == "3", "manifesto local e quantidade unica");
    Check(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(requestLines[1])) == localPrinter, "nome da impressora deve ser literal");
    Check(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(requestLines[3])) == localFiles[0], "caminhos Unicode devem ser literais");
    var localInfo = GBTrayProcess.LocalStartInfo(node, root, request);
    Check(localInfo.Arguments == GBTrayProcess.Quote(Path.Combine(root, "local-print.mjs")) + " " + GBTrayProcess.Quote(request), "entrada local separada do agente do site");
    Check(localInfo.CreateNoWindow && !localInfo.UseShellExecute && localInfo.RedirectStandardInput, "worker local oculto, sem shell e com parada graciosa");
    try { GBTrayProcess.LocalStartInfo(node, root, Path.Combine(root, "config.json")); throw new Exception("aceitou manifesto fora da pasta local"); } catch (ArgumentException) { }
    try { GBTrayProcess.WriteLocalRequest(root, localPrinter, 0, localFiles); throw new Exception("aceitou zero copias"); } catch (ArgumentException) { }
    try { GBTrayProcess.WriteLocalRequest(root, localPrinter, 1, new string[] { localFiles[0], localFiles[0] }); throw new Exception("aceitou PDF repetido"); } catch (ArgumentException) { }
    try { GBTrayProcess.WriteLocalRequest(root, localPrinter, 1, new string[] { "relativo.pdf" }); throw new Exception("aceitou caminho relativo"); } catch (ArgumentException) { }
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
    File.WriteAllText(Path.Combine(root, "local-print.mjs"), "import{readFileSync}from'node:fs';console.log('LOCAL_STARTED');const p=readFileSync(process.argv[2],'utf8');if(!p.startsWith('GB_LOCAL_PRINT_V1'))process.exit(8);let stop=false;process.stdin.on('data',s=>{if(s.toString().includes('GB_STOP'))stop=true;});setTimeout(()=>{console.log('LOCAL_PRINT_RECEIPT');process.exit(stop?0:9);},400);setTimeout(()=>process.exit(99),5000);");
    File.WriteAllText(script, "console.log('SHOP_STARTED');process.stdin.on('data',s=>{if(s.toString().includes('GB_STOP'))process.exit(0);});setTimeout(()=>process.exit(99),5000);");
    using (var shop = new GBTrayProcess()) using (var local = new GBTrayProcess()) {
      shop.Start(node, root); local.StartLocal(node, root, request); var logs = new List<string>();
      Wait(() => { logs.AddRange(local.Drain()); return logs.Exists(s => s.Contains("LOCAL_STARTED")); }, "worker local nao iniciou");
      local.RequestStop(); Check(!local.HasExited, "Sair interrompeu o envio local em andamento");
      Wait(() => local.HasExited, "worker local nao concluiu o recibo"); logs.AddRange(local.Drain());
      Check(local.ExitCode == 0 && logs.FindAll(s => s.Contains("LOCAL_PRINT_RECEIPT")).Count == 1, "worker local deve encerrar apos um recibo");
      Check(!shop.HasExited, "impressao local interferiu no processo do site"); shop.RequestStop(); Wait(() => shop.HasExited, "site nao encerrou normalmente");
    }
    File.Delete(request);
    File.WriteAllText(script, "console.error('DEPENDENCIA_AUSENTE');process.exitCode=7;");
    using (var process = new GBTrayProcess()) {
      process.Start(node, root); Wait(() => process.HasExited, "falha nao encerrou");
      Check(process.ExitCode == 7 && String.Join("\n", process.Drain()).Contains("DEPENDENCIA_AUSENTE"), "erro deve ficar disponivel no diagnostico");
    }
    Console.WriteLine("Bandeja: C# 5 compilado, PowerShell valido, manifesto Unicode, processos Node locais/site independentes, argumentos literais, logs limitados/redigidos, erro de inicio e parada apos recibo verificados. Interface/tray Windows requer teste no cliente.");
  }
}
