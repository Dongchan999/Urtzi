using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Urtzi {
    // Urtzi.exe --mcp [--root …] [--memory …]   the AI connection without Node.js
    // Urtzi.exe --mcp --attach-grade            the grade helper (stdin: {file, memory})
    // Urtzi.exe --mcp --masks                   hidden ranges of the open text (stdin: {file, memory, plain})
    //
    // Runs mcp/desktop.cjs - the same files Urtzi.Mcp.exe ran under Node - on Windows' own
    // JavaScript runtime. mcp/chakra-host.js supplies the small part of Node those files use;
    // this class gives it a handful of synchronous host functions (__host.*). Its own
    // runtime and thread: the reader's Engine is never touched.
    static class McpHost {
        const string Lib="Chakra.dll";
        [UnmanagedFunctionPointer(CallingConvention.Winapi)]
        delegate IntPtr Native(IntPtr callee,[MarshalAs(UnmanagedType.I1)] bool construct,IntPtr args,ushort count,IntPtr data);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)]
        delegate void PromiseJob(IntPtr task,IntPtr state);
        [DllImport(Lib)] static extern int JsCreateRuntime(uint attributes,IntPtr threadCallback,out IntPtr runtime);
        [DllImport(Lib)] static extern int JsCreateContext(IntPtr runtime,out IntPtr context);
        [DllImport(Lib)] static extern int JsSetCurrentContext(IntPtr context);
        [DllImport(Lib)] static extern int JsDisposeRuntime(IntPtr runtime);
        [DllImport(Lib)] static extern int JsAddRef(IntPtr value,out uint count);
        [DllImport(Lib)] static extern int JsRelease(IntPtr value,out uint count);
        [DllImport(Lib,CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int JsRunScript(string script,UIntPtr id,string url,out IntPtr result);
        [DllImport(Lib)] static extern int JsGetGlobalObject(out IntPtr obj);
        [DllImport(Lib)] static extern int JsCreateObject(out IntPtr obj);
        [DllImport(Lib)] static extern int JsGetUndefinedValue(out IntPtr value);
        [DllImport(Lib,CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int JsGetPropertyIdFromName(string name,out IntPtr property);
        [DllImport(Lib)] static extern int JsSetProperty(IntPtr obj,IntPtr key,IntPtr value,[MarshalAs(UnmanagedType.I1)] bool strict);
        [DllImport(Lib)] static extern int JsGetProperty(IntPtr obj,IntPtr key,out IntPtr value);
        [DllImport(Lib)] static extern int JsCreateFunction(Native fn,IntPtr data,out IntPtr value);
        [DllImport(Lib)] static extern int JsCallFunction(IntPtr fn,IntPtr[] args,ushort count,out IntPtr value);
        [DllImport(Lib)] static extern int JsConvertValueToString(IntPtr value,out IntPtr str);
        [DllImport(Lib)] static extern int JsStringToPointer(IntPtr str,out IntPtr ptr,out UIntPtr size);
        [DllImport(Lib,CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int JsPointerToString(string str,UIntPtr size,out IntPtr value);
        [DllImport(Lib)] static extern int JsDoubleToNumber(double num,out IntPtr value);
        [DllImport(Lib)] static extern int JsNumberToDouble(IntPtr value,out double num);
        [DllImport(Lib)] static extern int JsGetAndClearException(out IntPtr error);
        [DllImport(Lib)] static extern int JsSetPromiseContinuationCallback(PromiseJob callback,IntPtr state);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern IntPtr CreateFileW(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern uint GetFinalPathNameByHandleW(IntPtr file,StringBuilder path,uint size,uint flags);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern bool MoveFileExW(string from,string to,uint flags);

        static IntPtr global, host;
        static readonly List<Native> keep=new List<Native>();
        static readonly Queue<IntPtr> jobs=new Queue<IntPtr>();
        static PromiseJob onJob;
        static readonly Dictionary<int,FileStream> files=new Dictionary<int,FileStream>();
        static int nextFd=3, sourceId;
        static int? exitCode;
        static string[] argv;
        static Stream stdout, stderr;
        static readonly JavaScriptSerializer Json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
        static readonly HttpClient Web=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false,UseCookies=false}) {Timeout=TimeSpan.FromSeconds(15)};

        public static int Run(string[] args) {
            string exe=Assembly.GetExecutingAssembly().Location;
            argv=new[]{exe,exe}.Concat(args).ToArray();
            stdout=Console.OpenStandardOutput(); stderr=Console.OpenStandardError();
            IntPtr runtime=IntPtr.Zero, context, ignored;
            try {
                Check(JsCreateRuntime(0,IntPtr.Zero,out runtime));
                Check(JsCreateContext(runtime,out context)); Check(JsSetCurrentContext(context));
                Check(JsGetGlobalObject(out global));
                onJob=delegate(IntPtr task,IntPtr state) { uint n; JsAddRef(task,out n); jobs.Enqueue(task); };
                Check(JsSetPromiseContinuationCallback(onJob,IntPtr.Zero));
                Check(JsCreateObject(out host));
                Check(JsSetProperty(global,Key("__host"),host,true));
                RegisterAll();
                string shim=Path.Combine(Path.GetDirectoryName(exe),"mcp","chakra-host.js");
                Check(JsRunScript(File.ReadAllText(shim,Encoding.UTF8),(UIntPtr)(++sourceId),shim,out ignored));
                if(!Invoke("__urtziMain") && exitCode==null) return Done(1);
                if(exitCode==null && CallNumber("__urtziListening")==1) {
                    using(var reader=new StreamReader(Console.OpenStandardInput(),new UTF8Encoding(false))) {
                        string line;
                        while(exitCode==null && (line=reader.ReadLine())!=null) Invoke("__urtziLine",line);
                    }
                    if(exitCode==null) Invoke("__urtziClose");
                }
                return Done(exitCode ?? 0);
            } catch(Exception e) {
                Write(2,"urtzi mcp (Urtzi.exe): "+e.Message+"\n");
                return Done(1);
            } finally {
                foreach(var f in files.Values) f.Dispose();
                if(runtime!=IntPtr.Zero) { JsSetCurrentContext(IntPtr.Zero); JsDisposeRuntime(runtime); }
            }
        }
        static int Done(int code) { try { stdout.Flush(); stderr.Flush(); } catch(IOException) {} return code; }

        // ------------------------------------------------------------ calling into JavaScript
        static IntPtr Global(string name) { IntPtr v; Check(JsGetProperty(global,Key(name),out v)); return v; }
        static double CallNumber(string name) {
            IntPtr undefined, result; Check(JsGetUndefinedValue(out undefined));
            Check(JsCallFunction(Global(name),new[]{undefined},1,out result));
            return Number(result);
        }
        // Calls a global function, then runs promise jobs and queued timers until none are left.
        // A thrown process.exit only ends the run; any other error is reported on stderr.
        static bool Invoke(string name,params string[] values) {
            IntPtr undefined; Check(JsGetUndefinedValue(out undefined));
            var call=new List<IntPtr>{undefined}; foreach(var v in values) call.Add(JsString(v));
            IntPtr result;
            if(!Report(JsCallFunction(Global(name),call.ToArray(),(ushort)call.Count,out result))) return false;
            for(int guard=0;guard<1000000;guard++) {
                if(jobs.Count>0) {
                    IntPtr task=jobs.Dequeue(); uint n;
                    bool ok=Report(JsCallFunction(task,new[]{undefined},1,out result));
                    JsRelease(task,out n);
                    if(!ok) return false;
                    continue;
                }
                if(!Report(JsCallFunction(Global("__urtziTimers"),new[]{undefined},1,out result))) return false;
                if(Number(result)==0 && jobs.Count==0) break;
            }
            return exitCode==null;
        }
        static bool Report(int code) {
            if(code==0) return true;
            IntPtr err, str;
            string message="0x"+code.ToString("X");
            if(JsGetAndClearException(out err)==0) {
                IntPtr stack;
                if(JsGetProperty(err,Key("stack"),out stack)==0 && JsConvertValueToString(stack,out str)==0 && Str(str)!="undefined") message=Str(str);
                else if(JsConvertValueToString(err,out str)==0) message=Str(str);
            }
            if(exitCode!=null) return false;   // process.exit unwinding
            Write(2,"urtzi mcp (Urtzi.exe): "+message+"\n");
            return false;
        }

        // ------------------------------------------------------------ host functions
        static void Register(string name,Func<string[],object> body) {
            Native fn=delegate(IntPtr callee,bool construct,IntPtr args,ushort count,IntPtr data) {
                try {
                    var a=new string[Math.Max(0,count-1)];
                    for(int i=1;i<count;i++) { IntPtr s; a[i-1]=JsConvertValueToString(Marshal.ReadIntPtr(args,i*IntPtr.Size),out s)==0 ? Str(s) : null; }
                    object r=body(a);
                    if(r is IntPtr) return (IntPtr)r;
                    if(r is int || r is long || r is double) { IntPtr v; JsDoubleToNumber(Convert.ToDouble(r),out v); return v; }
                    return JsString(r==null ? "" : r.ToString());
                } catch(Exception e) { return JsString("\u0000ERR:"+Code(e)+":"+e.Message); }
            };
            keep.Add(fn);
            IntPtr value; Check(JsCreateFunction(fn,IntPtr.Zero,out value));
            Check(JsSetProperty(host,Key(name),value,true));
        }
        static string Code(Exception e) {
            if(e is FileNotFoundException || e is DirectoryNotFoundException) return "ENOENT";
            if(e is UnauthorizedAccessException) return "EACCES";
            var io=e as IOException;
            if(io!=null) { int win=io.HResult & 0xFFFF; if(win==80 || win==183) return "EEXIST"; if(win==2 || win==3) return "ENOENT"; }
            return "EIO";
        }
        static void RegisterAll() {
            Register("platform",a=>"win32");
            Register("cwd",a=>Environment.CurrentDirectory);
            Register("argv",a=>Json.Serialize(argv));
            Register("env",a=>{ var d=new Dictionary<string,string>(); foreach(DictionaryEntry e in Environment.GetEnvironmentVariables()) d[(string)e.Key]=(string)e.Value; return Json.Serialize(d); });
            Register("hostDir",a=>Path.Combine(Path.GetDirectoryName(argv[0]),"mcp"));
            Register("readStdin",a=>{ using(var r=new StreamReader(Console.OpenStandardInput(),new UTF8Encoding(false))) return r.ReadToEnd(); });
            Register("readFile",a=>{
                byte[] bytes=File.ReadAllBytes(a[0]);
                return Json.Serialize(new Dictionary<string,object>{{"text",new UTF8Encoding(false,false).GetString(bytes)},{"length",bytes.Length},{"sha256",Hex(SHA256.Create().ComputeHash(bytes))}});
            });
            Register("writeFile",a=>{ if(a[2]=="true") File.AppendAllText(a[0],a[1],new UTF8Encoding(false)); else File.WriteAllText(a[0],a[1],new UTF8Encoding(false)); return ""; });
            Register("exists",a=>File.Exists(a[0]) || Directory.Exists(a[0]) ? "1" : "0");
            Register("stat",a=>{
                if(Directory.Exists(a[0])) return Json.Serialize(new Dictionary<string,object>{{"size",0},{"mtimeMs",Millis(Directory.GetLastWriteTimeUtc(a[0]))},{"file",false},{"dir",true}});
                var f=new FileInfo(a[0]);
                if(!f.Exists) throw new FileNotFoundException("no such file: "+a[0]);
                return Json.Serialize(new Dictionary<string,object>{{"size",f.Length},{"mtimeMs",Millis(f.LastWriteTimeUtc)},{"file",true},{"dir",false}});
            });
            Register("realpath",a=>RealPath(a[0]));
            Register("readBase64",a=>Convert.ToBase64String(File.ReadAllBytes(a[0])));
            Register("readHead",a=>{
                using(var f=new FileStream(a[0],FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                    var b=new byte[Math.Max(0,Math.Min(65536,int.Parse(a[1])))]; int n=0, k;
                    while(n<b.Length && (k=f.Read(b,n,b.Length-n))>0) n+=k;
                    return Convert.ToBase64String(b,0,n);
                }
            });
            // Entries of a folder; reparse points (links, junctions) are neither file nor folder, so a walk never follows them.
            Register("listDir",a=>{
                var list=new List<Dictionary<string,object>>();
                foreach(var e in new DirectoryInfo(a[0]).EnumerateFileSystemInfos()) {
                    bool link=(e.Attributes & FileAttributes.ReparsePoint)!=0, dir=(e.Attributes & FileAttributes.Directory)!=0;
                    list.Add(new Dictionary<string,object>{{"name",e.Name},{"file",!link && !dir},{"dir",!link && dir}});
                }
                return Json.Serialize(list);
            });
            Register("mkdir",a=>{ Directory.CreateDirectory(a[0]); return ""; });
            Register("rename",a=>{ if(!MoveFileExW(a[0],a[1],1|2)) throw new IOException("rename failed: "+a[0],Marshal.GetHRForLastWin32Error()); return ""; });
            Register("unlink",a=>{ if(!File.Exists(a[0])) throw new FileNotFoundException("no such file: "+a[0]); File.Delete(a[0]); return ""; });
            Register("openExclusive",a=>{ var s=new FileStream(a[0],FileMode.CreateNew,FileAccess.Write,FileShare.ReadWrite|FileShare.Delete); int fd=nextFd++; files[fd]=s; return fd.ToString(); });
            Register("close",a=>{ int fd=int.Parse(a[0]); FileStream s; if(files.TryGetValue(fd,out s)) { s.Dispose(); files.Remove(fd); } return ""; });
            Register("utf8Length",a=>(double)Encoding.UTF8.GetByteCount(a[0] ?? ""));
            Register("sha256Text",a=>Hex(SHA256.Create().ComputeHash(new UTF8Encoding(false).GetBytes(a[0] ?? ""))));
            Register("randomHex",a=>{ var b=new byte[Math.Max(1,Math.Min(64,int.Parse(a[0])))]; using(var r=RandomNumberGenerator.Create()) r.GetBytes(b); return Hex(b); });
            Register("write",a=>{ Write(a[0]=="1" ? 1 : 2,a[1]); return ""; });
            Register("exit",a=>{ int code; exitCode=Int32.TryParse(a[0],out code) ? code : 0; return ""; });
            Register("parseUrl",a=>{
                Uri u;
                if(!(String.IsNullOrEmpty(a[1]) ? Uri.TryCreate(a[0],UriKind.Absolute,out u) : Uri.TryCreate(new Uri(a[1]),a[0],out u))) throw new ArgumentException("not a web address: "+a[0]);
                string[] user=(u.UserInfo ?? "").Split(new[]{':'},2);
                return Json.Serialize(new Dictionary<string,object>{{"href",u.AbsoluteUri},{"protocol",u.Scheme+":"},{"hostname",u.IsAbsoluteUri ? u.Host : ""},
                    {"host",u.Authority},{"pathname",u.AbsolutePath},{"search",u.Query},{"username",user[0]},{"password",user.Length>1 ? user[1] : ""}});
            });
            Register("httpGet",a=>HttpGet(a[0],a[1]=="1"));
            Register("zipParts",a=>SheetFile.PartsJson(a[0],a[1]));
            // Word and PDF through the app's own readers (cli/office.js), so an address means the same
            // characters for an AI as in the app: the Word rows as Engine.OpenWord gets them, and the
            // PDF text view's text with where each page starts.
            Register("wordSections",a=>Json.Serialize(WordText.Read(a[0])));
            Register("pdfText",a=>{
                var pages=PdfWorker.ReadPages(a[0],System.Threading.CancellationToken.None);
                return Json.Serialize(new Dictionary<string,object>{{"text",pages.Text},{"starts",pages.Starts},{"pages",pages.Count}});
            });
            Register("compile",a=>{ IntPtr fn; Check(JsRunScript(a[0],(UIntPtr)(++sourceId),a[1],out fn)); return fn; });
            Native letter=delegate(IntPtr callee,bool construct,IntPtr args,ushort count,IntPtr data) {
                double n=0; IntPtr v;
                if(count>1) JsNumberToDouble(Marshal.ReadIntPtr(args,IntPtr.Size),out n);
                bool yes=false; try { yes=char.IsLetter(char.ConvertFromUtf32((int)n),0); } catch(ArgumentException) {}
                JsDoubleToNumber(yes ? 1 : 0,out v); return v;
            };
            keep.Add(letter);
            IntPtr letterFn; Check(JsCreateFunction(letter,IntPtr.Zero,out letterFn)); Check(JsSetProperty(global,Key("isLetter"),letterFn,true));
        }

        // The real path on disk (symbolic links followed), so the root check cannot be walked around.
        static string RealPath(string path) {
            string full=Path.GetFullPath(path);
            if(!File.Exists(full) && !Directory.Exists(full)) throw new FileNotFoundException("no such file or folder: "+path);
            IntPtr h=CreateFileW(full,0,7,IntPtr.Zero,3,0x02000000,IntPtr.Zero);   // any access, share all, open existing, backup semantics
            if(h==IntPtr.Zero || h==new IntPtr(-1)) return full;
            try {
                var b=new StringBuilder(1024);
                uint n=GetFinalPathNameByHandleW(h,b,(uint)b.Capacity,0);
                if(n==0 || n>=b.Capacity) return full;
                string s=b.ToString();
                if(s.StartsWith(@"\\?\UNC\",StringComparison.Ordinal)) return @"\\"+s.Substring(8);
                if(s.StartsWith(@"\\?\",StringComparison.Ordinal)) return s.Substring(4);
                return s;
            } finally { CloseHandle(h); }
        }

        // One GET, no redirects followed (chakra-host.js runs the loop and asks first).
        static string HttpGet(string address,bool allowPrivate) {
            try {
                Uri u=Reader.CheckWebUrl(address);
                if(!allowPrivate) Reader.CheckWebHostSync(u);
                using(var req=new HttpRequestMessage(HttpMethod.Get,u)) {
                    req.Headers.TryAddWithoutValidation("User-Agent","Urtzi/0.5 (static reader; no scripts)");
                    req.Headers.TryAddWithoutValidation("Accept","text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1");
                    using(var res=Web.SendAsync(req,HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult()) {
                        int status=(int)res.StatusCode;
                        var o=new Dictionary<string,object>{{"status",status}};
                        if(status>=300 && status<400 && res.Headers.Location!=null) { o["location"]=res.Headers.Location.OriginalString; return Json.Serialize(o); }
                        var type=res.Content.Headers.ContentType;
                        string media=type==null ? "" : (type.MediaType ?? "").ToLowerInvariant();
                        o["media"]=media;
                        string kind=media=="text/html" || media=="application/xhtml+xml" ? "html" : media=="text/plain" ? "txt" : null;
                        if(kind==null || status<200 || status>=300) return Json.Serialize(o);
                        var buffer=new MemoryStream();
                        using(var stream=res.Content.ReadAsStreamAsync().GetAwaiter().GetResult()) {
                            var chunk=new byte[81920]; int n;
                            while((n=stream.Read(chunk,0,chunk.Length))>0) {
                                if(buffer.Length+n>3*1024*1024) return Json.Serialize(new Dictionary<string,object>{{"error","the page is larger than 3 MB"}});
                                buffer.Write(chunk,0,n);
                            }
                        }
                        byte[] bytes=buffer.ToArray(); string used;
                        o["kind"]=kind; o["text"]=Reader.DecodeWeb(bytes,type==null ? null : type.CharSet,out used); o["charset"]=used;
                        o["bytes"]=bytes.Length; o["sha256"]=Hex(SHA256.Create().ComputeHash(bytes));
                        return Json.Serialize(o);
                    }
                }
            } catch(AggregateException e) { return Json.Serialize(new Dictionary<string,object>{{"error","could not reach the site: "+e.InnerException.Message}}); }
              catch(TaskCanceledException) { return Json.Serialize(new Dictionary<string,object>{{"error","the page took longer than 15 seconds"}}); }
              catch(Exception e) { return Json.Serialize(new Dictionary<string,object>{{"error",e.Message}}); }
        }

        // ------------------------------------------------------------ small helpers
        static void Write(int fd,string text) {
            var bytes=new UTF8Encoding(false).GetBytes(text ?? "");
            var s=fd==1 ? stdout : stderr;
            s.Write(bytes,0,bytes.Length); s.Flush();
        }
        static double Millis(DateTime utc) { return (utc-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds; }
        static string Hex(byte[] b) { var s=new StringBuilder(b.Length*2); foreach(var x in b) s.Append(x.ToString("x2")); return s.ToString(); }
        static double Number(IntPtr v) { double n; return JsNumberToDouble(v,out n)==0 ? n : 0; }
        static IntPtr Key(string name) { IntPtr key; Check(JsGetPropertyIdFromName(name,out key)); return key; }
        static string Str(IntPtr v) { IntPtr p; UIntPtr size; Check(JsStringToPointer(v,out p,out size)); return Marshal.PtrToStringUni(p,checked((int)size.ToUInt64())); }
        static IntPtr JsString(string s) { IntPtr v; Check(JsPointerToString(s,(UIntPtr)s.Length,out v)); return v; }
        static void Check(int code) {
            if(code==0) return;
            IntPtr err, str;
            if(JsGetAndClearException(out err)==0 && JsConvertValueToString(err,out str)==0) throw new InvalidOperationException(Str(str));
            throw new InvalidOperationException("Windows JS 오류 0x"+code.ToString("X"));
        }
    }
}
