param([Parameter(Mandatory = $true)][string]$NodePath, [switch]$StartHidden)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  Add-Type -ReferencedAssemblies @('System.dll', 'System.Core.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll') -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;

public sealed class GBTrayProcess : IDisposable {
  readonly ConcurrentQueue<string> messages = new ConcurrentQueue<string>();
  Process agent;
  bool stopSent, drained;
  public static string Quote(string value) {
    if (String.IsNullOrEmpty(value) || value.IndexOfAny(new char[] { '"', '\r', '\n', '\0' }) >= 0 || value.EndsWith("\\"))
      throw new ArgumentException("Caminho de execucao invalido.");
    return "\"" + value + "\"";
  }
  public static string SafeLog(string value) {
    value = Regex.Replace(value ?? "", @"https?://[^\s]+", "[URL omitida]", RegexOptions.IgnoreCase);
    value = Regex.Replace(value, @"Bearer\s+[^\s]+", "Bearer [omitido]", RegexOptions.IgnoreCase);
    value = Regex.Replace(value, @"[\x00-\x08\x0b-\x1f\x7f]", "");
    return value.Length > 2000 ? value.Substring(0, 2000) : value;
  }
  public static ProcessStartInfo StartInfo(string node, string root) {
    root = Path.GetFullPath(root);
    node = Path.GetFullPath(node);
    if (!node.StartsWith(root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
        !String.Equals(Path.GetFileName(node), "node.exe", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("Use o Node instalado pelo Instalar.cmd.");
    return new ProcessStartInfo {
      FileName = node, Arguments = Quote(Path.Combine(root, "agent.mjs")) + " --background", WorkingDirectory = root,
      UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
      StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false)
    };
  }
  public bool HasExited {
    get {
      if (agent == null) return true;
      if (!agent.HasExited) return false;
      if (!drained) { agent.WaitForExit(); drained = true; }
      return true;
    }
  }
  public int ExitCode { get { return agent.ExitCode; } }
  public void Start(string node, string root) {
    if (agent != null) throw new InvalidOperationException("O agente ja foi iniciado.");
    var process = new Process { StartInfo = StartInfo(node, root) };
    process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Enqueue(e.Data); };
    process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Enqueue("ERRO: " + e.Data); };
    try { process.Start(); agent = process; process.BeginOutputReadLine(); process.BeginErrorReadLine(); }
    catch { if (agent == null) process.Dispose(); throw; }
  }
  public void Enqueue(string message) {
    string discarded;
    while (messages.Count >= 500) messages.TryDequeue(out discarded);
    messages.Enqueue(DateTime.Now.ToString("HH:mm:ss") + " " + SafeLog(message));
  }
  public string[] Drain() {
    string line; var result = new List<string>();
    for (int i = 0; i < 500 && messages.TryDequeue(out line); i++) result.Add(line);
    return result.ToArray();
  }
  public void RequestStop() {
    if (agent != null && !agent.HasExited && !stopSent) { agent.StandardInput.WriteLine("GB_STOP"); agent.StandardInput.Flush(); stopSent = true; }
  }
  public void Dispose() {
    if (agent == null) return;
    try { agent.StandardInput.Close(); } catch (InvalidOperationException) {} catch (IOException) {}
    agent.Dispose(); agent = null;
  }
}

public sealed class GBTray : Form {
  readonly NotifyIcon icon;
  readonly RichTextBox log;
  readonly Label status;
  readonly System.Windows.Forms.Timer timer;
  readonly ToolStripMenuItem exitItem;
  readonly EventWaitHandle wake;
  readonly GBTrayProcess agent = new GBTrayProcess();
  readonly Queue<string> history = new Queue<string>();
  bool stopping, allowClose, ended, notified;
  public static void Run(string node, string root, bool hidden) {
    if (Thread.CurrentThread.GetApartmentState() != ApartmentState.STA) throw new InvalidOperationException("Abra o agente pelo atalho instalado.");
    string suffix = WindowsIdentity.GetCurrent().User.Value;
    using (var gate = new Mutex(false, @"Local\GBGrafica.PrintAgent.Tray-" + suffix)) {
      bool owned;
      try { owned = gate.WaitOne(0); } catch (AbandonedMutexException) { owned = true; }
      if (!owned) {
        try { using (var existing = EventWaitHandle.OpenExisting(@"Local\GBGrafica.PrintAgent.Show-" + suffix)) { existing.Set(); } }
        catch (WaitHandleCannotBeOpenedException) { MessageBox.Show("O Agente GB ja esta aberto. Use o icone na bandeja.", "Agente GB"); }
        return;
      }
      try {
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\GBGrafica.PrintAgent.Show-" + suffix)) {
          Application.EnableVisualStyles();
          Application.SetCompatibleTextRenderingDefault(false);
          using (var window = new GBTray(node, root, wake)) {
            using (var context = new ApplicationContext()) {
              window.FormClosed += delegate { context.ExitThread(); };
              if (!hidden || window.ended) window.ShowDiagnostics();
              Application.Run(context);
            }
          }
        }
      } finally { gate.ReleaseMutex(); }
    }
  }
  GBTray(string node, string root, EventWaitHandle wake) {
    this.wake = wake;
    Text = "Agente GB 2026.12.02.1 - Diagnostico";
    Size = new Size(860, 540); MinimumSize = new Size(520, 320); StartPosition = FormStartPosition.CenterScreen;
    BackColor = Color.FromArgb(22, 22, 26); ForeColor = Color.White; Icon = SystemIcons.Application;
    status = new Label { Dock = DockStyle.Top, Height = 52, Padding = new Padding(14), Text = "Iniciando agente...", ForeColor = Color.FromArgb(245, 130, 180) };
    log = new RichTextBox { Dock = DockStyle.Fill, ReadOnly = true, WordWrap = false, BorderStyle = BorderStyle.None,
      BackColor = Color.FromArgb(12, 12, 15), ForeColor = Color.FromArgb(230, 230, 235), Font = new Font("Consolas", 10), DetectUrls = false };
    var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 52, Padding = new Padding(8) };
    var hide = new Button { Text = "Minimizar para bandeja", AutoSize = true, Height = 32, FlatStyle = FlatStyle.Flat };
    hide.Click += delegate { HideDiagnostics(); };
    var copy = new Button { Text = "Copiar diagnostico", AutoSize = true, Height = 32, FlatStyle = FlatStyle.Flat };
    copy.Click += delegate { try { if (log.Text.Length > 0) Clipboard.SetText(log.Text); } catch (Exception error) { agent.Enqueue("Nao foi possivel copiar: " + error.Message); } };
    footer.Controls.Add(hide); footer.Controls.Add(copy); Controls.Add(log); Controls.Add(status); Controls.Add(footer);
    var menu = new ContextMenuStrip();
    menu.Items.Add("Abrir diagnostico", null, delegate { ShowDiagnostics(); });
    exitItem = new ToolStripMenuItem("Sair"); exitItem.Click += delegate { RequestExit(); }; menu.Items.Add(exitItem);
    icon = new NotifyIcon { Icon = SystemIcons.Application, Text = "Agente GB - impressao de etiquetas", ContextMenuStrip = menu, Visible = true };
    icon.DoubleClick += delegate { ShowDiagnostics(); };
    Resize += delegate { if (WindowState == FormWindowState.Minimized) HideDiagnostics(); };
    FormClosing += delegate(object sender, FormClosingEventArgs e) {
      if (allowClose) return;
      if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; HideDiagnostics(); }
      else { try { agent.RequestStop(); } catch (IOException) {} catch (InvalidOperationException) {} }
    };
    timer = new System.Windows.Forms.Timer { Interval = 250 };
    timer.Tick += delegate { Poll(); }; timer.Start();
    try {
      agent.Start(node, root);
      status.Text = "Agente em execucao. Minimizar ou fechar mantem o icone na bandeja.";
    } catch (Exception error) {
      ended = true; agent.Enqueue("Nao foi possivel iniciar: " + error.Message); status.Text = "Agente nao iniciado. Consulte o registro abaixo.";
      icon.Icon = SystemIcons.Error; Drain();
    }
  }
  void Drain() {
    var lines = agent.Drain();
    foreach (string line in lines) {
      history.Enqueue(line); while (history.Count > 400) history.Dequeue();
    }
    if (lines.Length > 0) { log.Text = String.Join(Environment.NewLine, history.ToArray()); log.SelectionStart = log.TextLength; log.ScrollToCaret(); }
  }
  void ShowDiagnostics() { ShowInTaskbar = true; WindowState = FormWindowState.Normal; Show(); Activate(); }
  void HideDiagnostics() {
    Hide(); ShowInTaskbar = false;
    if (!notified) { notified = true; icon.ShowBalloonTip(3000, "Agente GB", "Continua em execucao aqui. Clique duas vezes para abrir; use Sair para encerrar.", ToolTipIcon.Info); }
  }
  void RequestExit() {
    if (ended || agent.HasExited) { allowClose = true; Close(); return; }
    try {
      stopping = true; exitItem.Enabled = false; status.Text = "Encerrando apos a tarefa atual. Aguarde o recibo; nenhuma impressao sera repetida.";
      agent.RequestStop();
    } catch (Exception error) { stopping = false; exitItem.Enabled = true; agent.Enqueue("Falha ao solicitar parada: " + error.Message); ShowDiagnostics(); }
  }
  void Poll() {
    if (wake.WaitOne(0)) ShowDiagnostics();
    Drain();
    if (!ended && agent.HasExited) {
      Drain();
      ended = true;
      if (stopping) { allowClose = true; Close(); return; }
      status.Text = "Agente encerrado (codigo " + agent.ExitCode + "). Abra novamente pelo atalho apos conferir o registro.";
      icon.Icon = SystemIcons.Warning; icon.Text = "Agente GB - parado"; ShowDiagnostics();
    }
  }
  protected override void Dispose(bool disposing) {
    if (disposing) {
      if (timer != null) timer.Dispose();
      if (icon != null) { icon.Visible = false; if (icon.ContextMenuStrip != null) icon.ContextMenuStrip.Dispose(); icon.Dispose(); }
      agent.Dispose();
    }
    base.Dispose(disposing);
  }
}
'@
  [GBTray]::Run($NodePath, $PSScriptRoot, $StartHidden.IsPresent)
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show(('Nao foi possivel abrir o Agente GB. ' + $_.Exception.Message), 'Agente GB') | Out-Null
  exit 1
}
