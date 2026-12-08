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
  public static ProcessStartInfo LocalStartInfo(string node, string root, string request) {
    var info = StartInfo(node, root);
    root = Path.GetFullPath(root); request = Path.GetFullPath(request);
    if (!String.Equals(Path.GetDirectoryName(request), Path.Combine(root, "local-requests"), StringComparison.OrdinalIgnoreCase) ||
        !Regex.IsMatch(Path.GetFileName(request), @"^[a-f0-9]{32}\.request$")) throw new ArgumentException("Solicitacao local invalida.");
    info.Arguments = Quote(Path.Combine(root, "local-print.mjs")) + " " + Quote(request);
    return info;
  }
  public static string WriteLocalRequest(string root, string printer, int copies, string[] files) {
    if (String.IsNullOrEmpty(printer) || printer.Length > 200 || Regex.IsMatch(printer, @"[\x00-\x1f]") || copies < 1 || copies > 1000 || files == null || files.Length < 1 || files.Length > 50)
      throw new ArgumentException("Selecione de 1 a 50 PDFs e de 1 a 1000 copias de cada arquivo.");
    var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var lines = new List<string> { "GB_LOCAL_PRINT_V1", Convert.ToBase64String(Encoding.UTF8.GetBytes(printer)), copies.ToString(System.Globalization.CultureInfo.InvariantCulture) };
    foreach (string file in files) {
      if (String.IsNullOrEmpty(file) || file.IndexOfAny(new char[] { '\r', '\n', '\0' }) >= 0 || !Path.IsPathRooted(file) || !String.Equals(Path.GetExtension(file), ".pdf", StringComparison.OrdinalIgnoreCase) || !paths.Add(Path.GetFullPath(file)))
        throw new ArgumentException("Selecione PDFs diferentes com caminhos validos.");
      lines.Add(Convert.ToBase64String(Encoding.UTF8.GetBytes(Path.GetFullPath(file))));
    }
    var directory = Path.Combine(Path.GetFullPath(root), "local-requests"); Directory.CreateDirectory(directory);
    string target = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".request");
    using (var stream = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None))
    using (var writer = new StreamWriter(stream, new UTF8Encoding(false))) { writer.NewLine = "\n"; foreach (string line in lines) writer.WriteLine(line); }
    return target;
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
    StartProcess(StartInfo(node, root));
  }
  public void StartLocal(string node, string root, string request) {
    StartProcess(LocalStartInfo(node, root, request));
  }
  void StartProcess(ProcessStartInfo info) {
    if (agent != null) throw new InvalidOperationException("O agente ja foi iniciado.");
    var process = new Process { StartInfo = info };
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

public sealed class GBLocalPrintDialog : Form {
  readonly ComboBox printer;
  readonly NumericUpDown copies;
  public string SelectedPrinter { get { return Convert.ToString(printer.SelectedItem); } }
  public int Copies { get { return Decimal.ToInt32(copies.Value); } }
  public GBLocalPrintDialog(string[] files, string selectedPrinter) {
    Text = "Imprimir PDFs locais"; ClientSize = new Size(660, 450); MinimumSize = new Size(520, 460);
    StartPosition = FormStartPosition.CenterParent; ShowInTaskbar = false; MinimizeBox = false; MaximizeBox = false;
    AutoScaleMode = AutoScaleMode.Dpi; Font = new Font("Segoe UI", 10); BackColor = Color.FromArgb(22, 22, 26); ForeColor = Color.White;
    var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 5 };
    layout.RowStyles.Add(new RowStyle(SizeType.AutoSize)); layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    layout.RowStyles.Add(new RowStyle(SizeType.AutoSize)); layout.RowStyles.Add(new RowStyle(SizeType.AutoSize)); layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
    layout.Controls.Add(new Label { Text = files.Length + " PDF(s) selecionado(s)", AutoSize = true, Margin = new Padding(0, 0, 0, 10), Font = new Font(Font, FontStyle.Bold) }, 0, 0);
    var list = new ListBox { Dock = DockStyle.Fill, HorizontalScrollbar = true, IntegralHeight = false, BackColor = Color.FromArgb(12, 12, 15), ForeColor = Color.White };
    foreach (string file in files) list.Items.Add(Path.GetFileName(file)); layout.Controls.Add(list, 0, 1);
    var settings = new TableLayoutPanel { AutoSize = true, Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 2, Margin = new Padding(0, 14, 0, 0) };
    settings.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); settings.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
    settings.Controls.Add(new Label { Text = "Impressora", AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0, 4, 12, 10) }, 0, 0);
    printer = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill, Margin = new Padding(0, 0, 0, 10) };
    foreach (string name in System.Drawing.Printing.PrinterSettings.InstalledPrinters) printer.Items.Add(name);
    string preferred = String.IsNullOrEmpty(selectedPrinter) ? new System.Drawing.Printing.PrinterSettings().PrinterName : selectedPrinter;
    if (printer.Items.Contains(preferred)) printer.SelectedItem = preferred; else if (printer.Items.Count > 0) printer.SelectedIndex = 0;
    settings.Controls.Add(printer, 1, 0);
    settings.Controls.Add(new Label { Text = "Copias de cada PDF", AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0, 4, 12, 4) }, 0, 1);
    copies = new NumericUpDown { Minimum = 1, Maximum = 1000, Value = 1, Width = 100, DecimalPlaces = 0 }; settings.Controls.Add(copies, 1, 1); layout.Controls.Add(settings, 0, 2);
    var summary = new Label { AutoSize = true, MaximumSize = new Size(600, 0), Margin = new Padding(0, 14, 0, 10) };
    Action update = delegate { summary.Text = "Todas as paginas de cada PDF serao impressas " + Copies + " vez(es).\nA confirmacao vale para o lote inteiro. Nao altera pedidos no site."; };
    copies.ValueChanged += delegate { update(); }; update(); layout.Controls.Add(summary, 0, 3);
    layout.SizeChanged += delegate { summary.MaximumSize = new Size(Math.Max(200, layout.ClientSize.Width - 32), 0); };
    var actions = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft, WrapContents = true };
    var send = new Button { Text = "Confirmar e imprimir", AutoSize = true, Height = 38, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(190, 24, 93), ForeColor = Color.White, Enabled = printer.SelectedIndex >= 0, DialogResult = DialogResult.OK };
    printer.SelectedIndexChanged += delegate { send.Enabled = printer.SelectedIndex >= 0; };
    var cancel = new Button { Text = "Cancelar", AutoSize = true, Height = 38, FlatStyle = FlatStyle.Flat, DialogResult = DialogResult.Cancel };
    actions.Controls.Add(send); actions.Controls.Add(cancel); layout.Controls.Add(actions, 0, 4); Controls.Add(layout); AcceptButton = send; CancelButton = cancel;
  }
}

public sealed class GBTray : Form {
  readonly NotifyIcon icon;
  readonly RichTextBox log;
  readonly Label status;
  readonly System.Windows.Forms.Timer timer;
  readonly ToolStripMenuItem exitItem;
  readonly ToolStripMenuItem localItem;
  readonly Button localButton;
  readonly string node, root;
  readonly EventWaitHandle wake;
  readonly GBTrayProcess agent = new GBTrayProcess();
  GBTrayProcess localAgent;
  string localRequest, lastPrinter;
  readonly Queue<string> history = new Queue<string>();
  bool stopping, allowClose, ended, notified, choosingLocal;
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
    this.wake = wake; this.node = node; this.root = root;
    Text = "Agente GB 2026.12.08.1 - Diagnostico";
    Size = new Size(860, 540); MinimumSize = new Size(520, 320); StartPosition = FormStartPosition.CenterScreen;
    BackColor = Color.FromArgb(22, 22, 26); ForeColor = Color.White; Icon = SystemIcons.Application;
    status = new Label { Dock = DockStyle.Top, Height = 52, Padding = new Padding(14), Text = "Iniciando agente...", ForeColor = Color.FromArgb(245, 130, 180) };
    log = new RichTextBox { Dock = DockStyle.Fill, ReadOnly = true, WordWrap = false, BorderStyle = BorderStyle.None,
      BackColor = Color.FromArgb(12, 12, 15), ForeColor = Color.FromArgb(230, 230, 235), Font = new Font("Consolas", 10), DetectUrls = false };
    var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 88, Padding = new Padding(8), WrapContents = true };
    localButton = new Button { Text = "Imprimir PDFs locais", AutoSize = true, Height = 32, FlatStyle = FlatStyle.Flat };
    localButton.Click += delegate { PrintLocal(); };
    var hide = new Button { Text = "Minimizar para bandeja", AutoSize = true, Height = 32, FlatStyle = FlatStyle.Flat };
    hide.Click += delegate { HideDiagnostics(); };
    var copy = new Button { Text = "Copiar diagnostico", AutoSize = true, Height = 32, FlatStyle = FlatStyle.Flat };
    copy.Click += delegate { try { if (log.Text.Length > 0) Clipboard.SetText(log.Text); } catch (Exception error) { agent.Enqueue("Nao foi possivel copiar: " + error.Message); } };
    footer.Controls.Add(localButton); footer.Controls.Add(hide); footer.Controls.Add(copy); Controls.Add(log); Controls.Add(status); Controls.Add(footer);
    var menu = new ContextMenuStrip();
    localItem = new ToolStripMenuItem("Imprimir PDFs locais..."); localItem.Click += delegate { PrintLocal(); }; menu.Items.Add(localItem);
    menu.Items.Add("Abrir diagnostico", null, delegate { ShowDiagnostics(); });
    exitItem = new ToolStripMenuItem("Sair"); exitItem.Click += delegate { RequestExit(); }; menu.Items.Add(exitItem);
    icon = new NotifyIcon { Icon = SystemIcons.Application, Text = "Agente GB - impressao de etiquetas", ContextMenuStrip = menu, Visible = true };
    icon.DoubleClick += delegate { ShowDiagnostics(); };
    Resize += delegate { if (WindowState == FormWindowState.Minimized) HideDiagnostics(); };
    FormClosing += delegate(object sender, FormClosingEventArgs e) {
      if (allowClose) return;
      if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; HideDiagnostics(); }
      else { try { agent.RequestStop(); if (localAgent != null) localAgent.RequestStop(); } catch (IOException) {} catch (InvalidOperationException) {} }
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
    var all = new List<string>(agent.Drain()); if (localAgent != null) all.AddRange(localAgent.Drain()); var lines = all.ToArray();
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
  void LocalEnabled(bool value) { localItem.Enabled = value; localButton.Enabled = value; }
  void PrintLocal() {
    if (stopping || choosingLocal || localAgent != null) { ShowDiagnostics(); return; }
    choosingLocal = true; ShowDiagnostics();
    try {
      using (var picker = new OpenFileDialog { Title = "Selecionar PDFs para imprimir", Filter = "Arquivos PDF (*.pdf)|*.pdf", Multiselect = true, CheckFileExists = true, RestoreDirectory = true }) {
        if (picker.ShowDialog(this) != DialogResult.OK || stopping) return;
        if (picker.FileNames.Length > 50) throw new ArgumentException("Selecione no maximo 50 PDFs por lote.");
        using (var settings = new GBLocalPrintDialog(picker.FileNames, lastPrinter)) {
          if (settings.ShowDialog(this) != DialogResult.OK || stopping) return;
          localRequest = GBTrayProcess.WriteLocalRequest(root, settings.SelectedPrinter, settings.Copies, picker.FileNames);
          lastPrinter = settings.SelectedPrinter;
          localAgent = new GBTrayProcess(); localAgent.StartLocal(node, root, localRequest); LocalEnabled(false);
          agent.Enqueue("Impressao local confirmada: " + picker.FileNames.Length + " PDF(s), " + settings.Copies + " copia(s) de cada arquivo.");
          status.Text = "Preparando impressao local. O checkout do site continua disponivel."; ShowDiagnostics();
        }
      }
    } catch (Exception error) {
      if (localAgent != null) { localAgent.Dispose(); localAgent = null; }
      CleanLocalRequest(); LocalEnabled(!stopping); agent.Enqueue("Nao foi possivel iniciar a impressao local: " + error.Message);
      MessageBox.Show(this, error.Message, "Impressao local", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    } finally { choosingLocal = false; }
  }
  void CleanLocalRequest() {
    if (localRequest == null) return;
    try { File.Delete(localRequest); } catch (IOException) {} catch (UnauthorizedAccessException) {}
    localRequest = null;
  }
  void RequestExit() {
    if (agent.HasExited && (localAgent == null || localAgent.HasExited)) { allowClose = true; Close(); return; }
    try {
      stopping = true; exitItem.Enabled = false; LocalEnabled(false); status.Text = "Encerrando apos os envios em andamento. Nenhuma impressao sera repetida.";
      agent.RequestStop(); if (localAgent != null) localAgent.RequestStop();
    } catch (Exception error) { stopping = false; exitItem.Enabled = true; LocalEnabled(localAgent == null); agent.Enqueue("Falha ao solicitar parada: " + error.Message); ShowDiagnostics(); }
  }
  void Poll() {
    if (wake.WaitOne(0)) ShowDiagnostics();
    Drain();
    if (!ended && agent.HasExited) {
      Drain();
      ended = true;
      if (!stopping) {
        status.Text = "Agente do site encerrado (codigo " + agent.ExitCode + "). Confira o registro. A impressao local continua disponivel.";
        icon.Icon = SystemIcons.Warning; icon.Text = "Agente GB - site parado"; ShowDiagnostics();
      }
    }
    if (localAgent != null && localAgent.HasExited) {
      Drain(); int code = localAgent.ExitCode; localAgent.Dispose(); localAgent = null; CleanLocalRequest(); LocalEnabled(!stopping);
      if (!stopping) {
        status.Text = code == 0 ? "Lote local finalizado. Confira a saida na impressora." : "Impressao local interrompida. Confira o registro e a fila antes de repetir.";
        if (code != 0) ShowDiagnostics();
      }
    }
    if (stopping && agent.HasExited && localAgent == null) { allowClose = true; Close(); }
  }
  protected override void Dispose(bool disposing) {
    if (disposing) {
      if (timer != null) timer.Dispose();
      if (icon != null) { icon.Visible = false; if (icon.ContextMenuStrip != null) icon.ContextMenuStrip.Dispose(); icon.Dispose(); }
      agent.Dispose();
      if (localAgent != null) localAgent.Dispose();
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
