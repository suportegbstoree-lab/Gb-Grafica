param([ValidateSet('profile', 'print')][string]$Mode = 'profile')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
# All external values arrive as environment variables, never interpolated into source.
$printer = @(Get-Printer -ErrorAction Stop | Where-Object { $_.Name -ceq $env:GB_PRINT_PRINTER })
if ($printer.Count -ne 1) { throw 'A impressora selecionada nao foi encontrada no Windows.' }
if ($printer[0].PortName -match '^(FILE:|PORTPROMPT:)') { throw 'Selecione uma impressora fisica, nao uma impressora virtual ou com saida para arquivo.' }
Add-Type -ReferencedAssemblies @('System.dll', 'System.Core.dll', 'System.Drawing.dll') -TypeDefinition @'
using System;
using System.IO;
using System.ComponentModel;
using System.Drawing.Printing;
using System.Runtime.InteropServices;

public sealed class GBPrinter : IDisposable {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct DOCINFO { public int size; [MarshalAs(UnmanagedType.LPWStr)] public string name; public IntPtr output, datatype; public int flags; }
  [StructLayout(LayoutKind.Sequential)]
  struct SYSTEMTIME { public ushort year, month, dayOfWeek, day, hour, minute, second, milliseconds; }
  [StructLayout(LayoutKind.Sequential)]
  struct JOB_INFO_1 { public uint id; public IntPtr printer, machine, user, document, datatype, textStatus; public uint status, priority, position, totalPages, pagesPrinted; public SYSTEMTIME submitted; }
  [DllImport("gdi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern IntPtr CreateDCW(string driver, string device, IntPtr output, IntPtr mode);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
  [DllImport("gdi32.dll")] static extern int GetDeviceCaps(IntPtr dc, int index);
  [DllImport("gdi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern int StartDocW(IntPtr dc, ref DOCINFO info);
  [DllImport("gdi32.dll", SetLastError=true)] static extern int StartPage(IntPtr dc);
  [DllImport("gdi32.dll", SetLastError=true)] static extern int EndPage(IntPtr dc);
  [DllImport("gdi32.dll", SetLastError=true)] static extern int EndDoc(IntPtr dc);
  [DllImport("gdi32.dll")] static extern int AbortDoc(IntPtr dc);
  [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
  [DllImport("gdi32.dll")] static extern int SetICMMode(IntPtr dc, int mode);
  [DllImport("gdi32.dll", SetLastError=true)] static extern int SetDIBitsToDevice(IntPtr dc, int x, int y, uint width, uint height, int sx, int sy, uint start, uint lines, byte[] bits, byte[] info, uint usage);
  [DllImport("gdi32.dll", SetLastError=true)] static extern int StretchDIBits(IntPtr dc, int x, int y, int width, int height, int sx, int sy, int sw, int sh, byte[] bits, byte[] info, uint usage, uint rasterOperation);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern bool OpenPrinterW(string name, out IntPtr printer, IntPtr defaults);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern bool GetJobW(IntPtr printer, uint id, uint level, IntPtr buffer, uint length, out uint needed);
  [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr printer);
  public sealed class Profile { public int width, height, dpiX, dpiY, offsetX, offsetY; }
  public sealed class Receipt { public int version=1, jobId, pages=1; public string printer, document; public uint queueStatus; }
  IntPtr dc;
  readonly string printerName;
  readonly bool directDib;
  public readonly Profile profile;
  static Exception Failure(string stage) { return new Win32Exception(Marshal.GetLastWin32Error(), stage); }
  public GBPrinter(string name) {
    if (String.IsNullOrWhiteSpace(name) || name.Length > 200) throw new Exception("Impressora invalida.");
    printerName=name;
    PrinterSettings settings=new PrinterSettings(); settings.PrinterName=name;
    if (!settings.IsValid || settings.PrintToFile) throw new Exception("Impressora indisponivel ou configurada para arquivo.");
    settings.Copies=1;
    if (settings.CanDuplex) settings.Duplex=Duplex.Simplex;
    IntPtr mode=settings.GetHdevmode(settings.DefaultPageSettings);
    try { dc=CreateDCW("WINSPOOL", name, IntPtr.Zero, mode); }
    finally { if (mode!=IntPtr.Zero) GlobalFree(mode); }
    if (dc==IntPtr.Zero) throw Failure("CreateDC: nao foi possivel abrir o driver.");
    profile=new Profile { width=GetDeviceCaps(dc,110), height=GetDeviceCaps(dc,111), dpiX=GetDeviceCaps(dc,88), dpiY=GetDeviceCaps(dc,90), offsetX=GetDeviceCaps(dc,112), offsetY=GetDeviceCaps(dc,113) };
    if (profile.width<1 || profile.height<1 || profile.width>32767 || profile.height>32767 || (long)profile.width*profile.height>64000000 || profile.dpiX<50 || profile.dpiY<50 || profile.dpiX>2400 || profile.dpiY>2400 || profile.offsetX<0 || profile.offsetY<0 || profile.offsetX>=profile.width || profile.offsetY>=profile.height) { Dispose(); throw new Exception("Papel ou resolucao invalidos no driver da impressora."); }
    directDib=(GetDeviceCaps(dc,38)&512)!=0;
    if (!directDib && (GetDeviceCaps(dc,38)&8192)==0) { Dispose(); throw new Exception("O driver nao aceita bitmaps DIB. Instale o driver correto da impressora."); }
  }
  public Receipt Print(string file, string document) {
    if (!System.Text.RegularExpressions.Regex.IsMatch(document??"", "^GB-[a-f0-9]{32}$")) throw new Exception("Nome da tarefa invalido.");
    byte[] bmp=File.ReadAllBytes(file);
    if (bmp.Length<62 || bmp.Length>50*1024*1024 || bmp[0]!=66 || bmp[1]!=77 || BitConverter.ToInt32(bmp,14)!=40 || BitConverter.ToInt16(bmp,26)!=1 || BitConverter.ToInt16(bmp,28)!=1 || BitConverter.ToInt32(bmp,30)!=0) throw new Exception("Bitmap monocromatico invalido.");
    int offset=BitConverter.ToInt32(bmp,10), width=BitConverter.ToInt32(bmp,18), signedHeight=BitConverter.ToInt32(bmp,22);
    long height=Math.Abs((long)signedHeight), stride=((long)width+31)/32*4;
    if (width!=profile.width || height!=profile.height || offset!=62 || offset+stride*height!=bmp.Length) throw new Exception("O papel mudou entre a preparacao e a impressao. Confira as preferencias do driver.");
    if (!((bmp[54]==0 && bmp[55]==0 && bmp[56]==0 && bmp[58]==255 && bmp[59]==255 && bmp[60]==255) || (bmp[54]==255 && bmp[55]==255 && bmp[56]==255 && bmp[58]==0 && bmp[59]==0 && bmp[60]==0))) throw new Exception("O bitmap deve conter somente preto e branco.");
    byte[] info=new byte[48], pixels=new byte[bmp.Length-offset];
    Buffer.BlockCopy(bmp,14,info,0,48); Buffer.BlockCopy(bmp,offset,pixels,0,pixels.Length);
    DOCINFO doc=new DOCINFO { size=Marshal.SizeOf(typeof(DOCINFO)), name=document };
    int id=0; bool ended=false;
    try {
      id=StartDocW(dc,ref doc); if (id<=0) throw Failure("StartDoc: a fila nao criou uma tarefa.");
      if (StartPage(dc)<=0) throw Failure("StartPage: nao foi possivel iniciar a etiqueta.");
      SetICMMode(dc,1); SetStretchBltMode(dc,3); // No color management or halftone resampling.
      int lines=directDib ? SetDIBitsToDevice(dc,-profile.offsetX,-profile.offsetY,(uint)width,(uint)height,0,0,0,(uint)height,pixels,info,0) : StretchDIBits(dc,-profile.offsetX,-profile.offsetY,profile.width,profile.height,0,0,width,(int)height,pixels,info,0,0x00CC0020);
      if (lines==0 || lines==-1) throw Failure("DIB: o driver nao recebeu nenhuma linha da etiqueta.");
      if (EndPage(dc)<=0) throw Failure("EndPage: a pagina nao foi finalizada.");
      if (EndDoc(dc)<=0) throw Failure("EndDoc: o Windows nao confirmou o trabalho.");
      ended=true;
      uint status=QueueStatus(id);
      // Paused, error, deleting/deleted, offline, no paper, blocked, intervention or restarted.
      if ((status & 0xF67)!=0) throw new Exception("A tarefa "+id+" esta bloqueada na fila do Windows (status "+status+"). Confira impressora, papel e fila antes de reimprimir.");
      return new Receipt { jobId=id, printer=printerName, document=document, queueStatus=status };
    } finally { if (id>0 && !ended) AbortDoc(dc); }
  }
  uint QueueStatus(int id) {
    IntPtr printer;
    if (!OpenPrinterW(printerName,out printer,IntPtr.Zero)) throw Failure("OpenPrinter: nao foi possivel conferir a fila.");
    try {
      uint needed;
      GetJobW(printer,(uint)id,1,IntPtr.Zero,0,out needed);
      int error=Marshal.GetLastWin32Error();
      // Fast-completing jobs may already have left the queue. StartDoc/EndDoc still prove submission.
      if (needed==0 && (error==87 || error==2)) return 0;
      if (needed==0 || needed>1048576) throw Failure("GetJob: nao foi possivel conferir a tarefa.");
      IntPtr buffer=Marshal.AllocHGlobal((int)needed);
      try {
        if (!GetJobW(printer,(uint)id,1,buffer,needed,out needed)) { error=Marshal.GetLastWin32Error(); if (error==87 || error==2) return 0; throw Failure("GetJob: falha ao conferir a tarefa."); }
        JOB_INFO_1 job=(JOB_INFO_1)Marshal.PtrToStructure(buffer,typeof(JOB_INFO_1));
        if (job.id!=(uint)id) throw new Exception("A fila retornou outra tarefa.");
        return job.status;
      } finally { Marshal.FreeHGlobal(buffer); }
    } finally { ClosePrinter(printer); }
  }
  public void Dispose() { if (dc!=IntPtr.Zero) { DeleteDC(dc); dc=IntPtr.Zero; } }
}
'@
$device = New-Object -TypeName GBPrinter -ArgumentList $env:GB_PRINT_PRINTER
try {
  if ($Mode -eq 'profile') { $device.profile | ConvertTo-Json -Compress }
  else {
    $expected = $env:GB_PRINT_PROFILE | ConvertFrom-Json
    foreach ($key in @('width', 'height', 'dpiX', 'dpiY')) { if ($device.profile.$key -ne $expected.$key) { throw 'O papel ou a resolucao mudou. Confira as preferencias antes de imprimir.' } }
    $device.Print($env:GB_PRINT_BITMAP, $env:GB_PRINT_DOCUMENT) | ConvertTo-Json -Compress
  }
} finally { $device.Dispose() }
