using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Urtzi {
    static class PdfWorker {
        internal const int MaxCharacters=4000000;
        const int MaxBytes=MaxCharacters*3;
        [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);

        public static int Execute(Func<string> work) {
            SetErrorMode(0x0001 | 0x0002);
            // Also bound the worker lifetime if the reader itself is forcibly closed.
            using(var deadline=new Timer(_=>Environment.Exit(3),null,35000,Timeout.Infinite))
                return WriteExtraction(work);
        }
        static int WriteExtraction(Func<string> work) {
            string result;
            int code=0;
            try { result=work(); }
            catch(Exception e) { result=e.Message; code=2; }
            var bytes=new UTF8Encoding(false).GetBytes(result);
            using(var output=Console.OpenStandardOutput()) output.Write(bytes,0,bytes.Length);
            return code;
        }
        // The PDF's text, one line break between pages.
        public static string Read(string path,CancellationToken cancel) {return ReadPages(path,cancel).Text;}
        // The text and where each page starts in it (PdfPages.cs).
        public static PdfPages ReadPages(string path,CancellationToken cancel) {
            var info=new ProcessStartInfo(Assembly.GetExecutingAssembly().Location,
                "--extract \""+Path.GetFullPath(path)+"\"");
            return PdfPages.From(Run(info,30000,cancel,true));
        }
        internal static string Run(ProcessStartInfo info,int milliseconds,CancellationToken cancel,bool hosted=false) {
            cancel.ThrowIfCancellationRequested();
            info.UseShellExecute=false; info.CreateNoWindow=true; info.RedirectStandardOutput=true;
            if(hosted) {info.RedirectStandardInput=true;info.Arguments="--hosted "+info.Arguments;}
            using(var process=Process.Start(info)) {
                var clock=Stopwatch.StartNew();
                var source=process.StandardOutput.BaseStream;
                var reading=Task.Run(()=>ReadOutput(source));
                Microsoft.Win32.SafeHandles.SafeFileHandle job=null;
                try {
                    if(hosted) {
                        job=WorkerJob.Attach(process);process.StandardInput.BaseStream.WriteByte(1);process.StandardInput.Close();
                    }
                    while(true) {
                        cancel.ThrowIfCancellationRequested();
                        if(clock.ElapsedMilliseconds>=milliseconds) throw new TimeoutException("PDF 추출 시간이 초과되었습니다.");
                        if(reading.IsFaulted) reading.GetAwaiter().GetResult();
                        if(process.HasExited && reading.IsCompleted) break;
                        cancel.WaitHandle.WaitOne(30);
                    }
                    if(process.ExitCode!=0 && process.ExitCode!=2)
                        throw new InvalidDataException("PDF 추출 프로세스가 비정상 종료되었습니다.");
                    string result=reading.GetAwaiter().GetResult();
                    if(process.ExitCode==2) throw new InvalidDataException(String.IsNullOrWhiteSpace(result) ? "PDF 추출에 실패했습니다." : result);
                    return result;
                } finally {
                    if(job!=null) job.Dispose();
                    try { if(!process.HasExited) {process.Kill();process.WaitForExit(1000);} }
                    catch(InvalidOperationException) {}
                    catch(System.ComponentModel.Win32Exception) { if(!process.HasExited) throw; }
                }
            }
        }
        static string ReadOutput(Stream source) {
            using(var data=new MemoryStream()) {
                var buffer=new byte[16384]; int count;
                while((count=source.Read(buffer,0,buffer.Length))>0) {
                    if(data.Length+count>MaxBytes) throw new InvalidDataException("PDF 본문이 읽기 한도를 넘었습니다.");
                    data.Write(buffer,0,count);
                }
                var utf8=new UTF8Encoding(false,true);
                if(utf8.GetCharCount(data.GetBuffer(),0,(int)data.Length)>MaxCharacters)
                    throw new InvalidDataException("PDF 본문이 400만 자를 넘습니다.");
                return utf8.GetString(data.GetBuffer(),0,(int)data.Length);
            }
        }
    }
}
