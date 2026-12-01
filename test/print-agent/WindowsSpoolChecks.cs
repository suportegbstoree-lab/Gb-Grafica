using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.CompilerServices;
using System.Management.Automation.Language;
class Program {
 [DllImport("gbshim")] static extern void Reset(int value);
 [DllImport("gbshim")] static extern int Count(int kind);
 static void Check(bool value,string message){if(!value)throw new Exception(message);}
 static GBPrinter Device(bool direct=true){var d=(GBPrinter)RuntimeHelpers.GetUninitializedObject(typeof(GBPrinter));void Set(string key,object value){typeof(GBPrinter).GetField(key,BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance).SetValue(d,value);}Set("dc",(IntPtr)1);Set("printerName","USB literal");Set("directDib",direct);Set("profile",new GBPrinter.Profile{width=8,height=8,dpiX=203,dpiY=203,offsetX=0,offsetY=0});return d;}
 static void Main(string[] args){
 foreach(var script in new[]{args[2],args[3]}){Token[] tokens;ParseError[] errors;Parser.ParseFile(script,out tokens,out errors);if(errors.Length>0)throw new Exception(script+": "+errors[0].Message);}
 var library=NativeLibrary.Load(Path.GetFullPath(args[0]));NativeLibrary.SetDllImportResolver(typeof(GBPrinter).Assembly,(name,assembly,path)=>library);NativeLibrary.SetDllImportResolver(typeof(Program).Assembly,(name,assembly,path)=>library);
 var b=new byte[94];b[0]=66;b[1]=77;void Put(int p,int n){Array.Copy(BitConverter.GetBytes(n),0,b,p,4);}Put(2,b.Length);Put(10,62);Put(14,40);Put(18,8);Put(22,8);b[26]=1;b[28]=1;b[58]=255;b[59]=255;b[60]=255;File.WriteAllBytes(args[1],b);
 for(int mode=0;mode<=8;mode++){Reset(mode);bool success=false;try{using(var d=Device()){var receipt=d.Print(args[1],"GB-"+new string('a',32));Check(receipt.jobId==42 && receipt.printer=="USB literal" && receipt.pages==1,"receipt");success=true;}}catch(Exception){if(mode==0 || mode==7)throw;}Check(success==(mode==0 || mode==7),"outcome "+mode);Check(Count(3)==(mode>=2 && mode<=5?1:0),"abort "+mode);}
 Reset(0);using(var d=Device(false)){d.Print(args[1],"GB-"+new string('b',32));}Check(Count(1)==1 && Count(2)==1,"stretch fallback");
 Reset(0);File.WriteAllBytes(args[1],new byte[2]);try{using(var d=Device()){d.Print(args[1],"GB-"+new string('c',32));}throw new Exception("invalid accepted");}catch(Exception e){Check(e.Message!="invalid accepted","invalid");}Check(Count(0)==0,"invalid bitmap submitted");
 Console.WriteLine("C# real: PowerShell sem erros de sintaxe; 9 estados nativos + fallback DIB + bitmap invalido verificados; sem acesso a impressora fisica.");}
}
