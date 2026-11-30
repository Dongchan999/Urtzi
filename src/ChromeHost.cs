using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace Urtzi {
    // The Chrome/Edge connection (chrome/ folder: the "Urtzi 보내기" extension).
    //
    // Native messaging: when the person clicks the extension's button, the browser starts
    // Urtzi.exe with the extension's origin as the first argument and talks over standard
    // input/output (4-byte length + UTF-8 JSON per message). No network port is opened, and
    // Urtzi answers only its own extension (the origin is checked here and listed in the host
    // manifest). A page becomes a static .html file in the document folder, then opens in Urtzi.
    static class ChromeHost {
        internal const string Name="com.urtzi.reader";
        internal const string ExtensionId="idimgjicimebjkhegfjkoehindmbcomm";   // from the "key" in chrome/manifest.json
        internal static string Origin {get{return "chrome-extension://"+ExtensionId+"/";}}
        internal const string Folder="웹에서 보낸 페이지";
        // Always the person's own Documents\Urtzi\웹에서 보낸 페이지 (beside the default memory folder),
        // never inside some project that happens to be the document folder. URTZI_WEB_FOLDER: self-test only.
        internal static string SaveFolder {get{
            return Environment.GetEnvironmentVariable("URTZI_WEB_FOLDER") ??
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"Urtzi",Folder);
        }}
        const int MaxMessage=64*1024*1024, MaxHtml=60*1024*1024;   // with pictures inside (data: PNG/JPEG)
        // Self-test hooks: where the registry keys go, and whether to start Urtzi on the saved page.
        internal static string RegistryBase="Software";
        internal static bool OpenOverride=true;

        public static int Run(string origin) {
            if(origin!=Origin) return 3;   // another extension or a person typing the argument: no answer
            var input=Console.OpenStandardInput(); var output=Console.OpenStandardOutput();
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
            while(true) {
                var len=ReadExactly(input,4);
                if(len==null) return 0;   // the browser closed the pipe
                int n=BitConverter.ToInt32(len,0);
                Dictionary<string,object> reply;
                if(n<=0 || n>MaxMessage) { Write(output,json,Error("message too large")); return 4; }
                var body=ReadExactly(input,n);
                if(body==null) return 0;
                try {
                    var msg=json.DeserializeObject(Encoding.UTF8.GetString(body)) as Dictionary<string,object>;
                    reply=msg==null ? Error("not a message") : Handle(msg);
                } catch(Exception e) { reply=Error(e.Message); }
                Write(output,json,reply);
            }
        }
        static byte[] ReadExactly(Stream s,int n) {
            var b=new byte[n]; int got=0, k;
            while(got<n && (k=s.Read(b,got,n-got))>0) got+=k;
            return got==n ? b : null;
        }
        static void Write(Stream s,JavaScriptSerializer json,Dictionary<string,object> reply) {
            var bytes=Encoding.UTF8.GetBytes(json.Serialize(reply));
            s.Write(BitConverter.GetBytes(bytes.Length),0,4); s.Write(bytes,0,bytes.Length); s.Flush();
        }
        static Dictionary<string,object> Error(string message) { return new Dictionary<string,object>{{"ok",false},{"error",message}}; }
        static string Str(Dictionary<string,object> m,string k) { object v; return m.TryGetValue(k,out v) ? v as string : null; }

        static Dictionary<string,object> Handle(Dictionary<string,object> msg) {
            string type=Str(msg,"type");
            if(type=="ping") return new Dictionary<string,object>{{"ok",true},{"version",Reader.Version}};
            if(type!="page") return Error("unknown message");
            string url=Str(msg,"url"), html=Str(msg,"html"), title=Str(msg,"title") ?? "";
            Uri u;
            if(url==null || !Uri.TryCreate(url,UriKind.Absolute,out u) || (u.Scheme!="http" && u.Scheme!="https" && u.Scheme!="file")) return Error("웹 페이지(http, https)만 보낼 수 있습니다.");
            if(html==null || html.Length==0) return Error("페이지 내용이 비어 있습니다.");
            if(html.Length>MaxHtml) return Error("페이지가 60MB보다 큽니다(그림 포함).");
            string dir=SaveFolder;
            Directory.CreateDirectory(dir);
            DateTime now=DateTime.Now;
            string stem=now.ToString("yyyy-MM-dd HHmm",CultureInfo.InvariantCulture)+" "+SafeName(title.Length>0 ? title : u.Host);
            string page=Snapshot(html,u.AbsoluteUri,title,now);
            string file=SaveSnapshot(dir,stem,page);
            object open; bool wantOpen=msg.TryGetValue("open",out open) && open is bool && (bool)open;
            if(wantOpen && OpenOverride) {
                try { Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location,"\""+file+"\"") {UseShellExecute=false}); }
                catch(Exception e) { return new Dictionary<string,object>{{"ok",true},{"file",file},{"name",Path.GetFileName(file)},{"opened",false},{"error","저장했지만 Urtzi를 열지 못했습니다: "+e.Message}}; }
            }
            return new Dictionary<string,object>{{"ok",true},{"file",file},{"name",Path.GetFileName(file)},{"bytes",Encoding.UTF8.GetByteCount(page)},{"opened",wantOpen && OpenOverride}};
        }
        static string SaveSnapshot(string dir,string stem,string page) {
            string temp=Path.Combine(dir,Guid.NewGuid().ToString("N")+".tmp");
            var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None);
            try {
                using(stream)
                using(var writer=new StreamWriter(stream,new UTF8Encoding(false))) writer.Write(page);
                for(int number=1;;number++) {
                    string suffix=number==1 ? "" : " ("+number+")";
                    string path=Path.Combine(dir,stem+suffix+".html");
                    try { File.Move(temp,path); return path; }
                    catch(IOException e) {
                        int code=e.HResult & 0xffff;
                        if(code!=80 && code!=183) throw;
                    }
                }
            } finally { File.Delete(temp); }
        }
        static string SafeName(string s) {
            s=Regex.Replace(s,@"[\\/:*?""<>|\x00-\x1F]+"," ").Trim().Trim('.');
            s=Regex.Replace(s,@"\s+"," ");
            if(s.Length>60) {
                int length=Char.IsHighSurrogate(s[59]) ? 59 : 60;
                s=s.Substring(0,length).Trim();
            }
            return s.Length>0 ? s : "페이지";
        }
        // Static HTML of the page as it was drawn: scripts removed again (the extension removes
        // them already), the address kept for links (<base>) and for the reader (meta).
        internal static string Snapshot(string html,string url,string title,DateTime at) {
            html=Regex.Replace(html,@"<script\b[\s\S]*?</script\s*>|<script\b[^>]*/>|<noscript\b[\s\S]*?</noscript\s*>","",RegexOptions.IgnoreCase);
            html=Regex.Replace(html,@"<(iframe|frame|object)\b[\s\S]*?</\1\s*>|<(iframe|frame|embed)\b[^>]*>","",RegexOptions.IgnoreCase);
            html=Regex.Replace(html,@"\s+on[a-z]+\s*=\s*(""[^""]*""|'[^']*'|[^\s>]+)","",RegexOptions.IgnoreCase);
            string head="<meta charset=\"utf-8\"><base href=\""+Attr(url)+"\"><meta name=\"urtzi-source\" content=\""+Attr(url)+"\">"+
                "<meta name=\"urtzi-captured\" content=\""+at.ToString("yyyy-MM-dd'T'HH:mm:ssK",CultureInfo.InvariantCulture)+"\">";
            var m=Regex.Match(html,@"<head\b[^>]*>",RegexOptions.IgnoreCase);
            if(m.Success) return html.Insert(m.Index+m.Length,head);
            var h=Regex.Match(html,@"<html\b[^>]*>",RegexOptions.IgnoreCase);
            if(h.Success) return html.Insert(h.Index+h.Length,"<head>"+head+"<title>"+WebEsc(title)+"</title></head>");
            return "<!doctype html><html><head>"+head+"<title>"+WebEsc(title)+"</title></head><body>"+html+"</body></html>";
        }
        static string Attr(string s) { return s.Replace("&","&amp;").Replace("\"","&quot;").Replace("<","&lt;"); }
        static string WebEsc(string s) { return (s ?? "").Replace("&","&amp;").Replace("<","&lt;").Replace(">","&gt;"); }

        // ------------------------------------------------------------ registration (Settings → 크롬 연결)
        static readonly string[] Browsers={@"Google\Chrome",@"Microsoft\Edge"};
        internal static string ManifestPath {get{return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Urtzi",Name+".json");}}
        static string KeyFor(string browser) { return RegistryBase+@"\"+browser+@"\NativeMessagingHosts\"+Name; }
        internal static void Register(string exe,string manifestPath) {
            Directory.CreateDirectory(Path.GetDirectoryName(manifestPath));
            var manifest=new Dictionary<string,object>{{"name",Name},{"description","Urtzi: 크롬에서 보낸 페이지를 문서 폴더에 저장하고 엽니다"},{"path",exe},{"type","stdio"},{"allowed_origins",new object[]{Origin}}};
            File.WriteAllText(manifestPath,new JavaScriptSerializer().Serialize(manifest),new UTF8Encoding(false));
            foreach(var b in Browsers) using(var key=Registry.CurrentUser.CreateSubKey(KeyFor(b))) key.SetValue("",manifestPath);
        }
        internal static void Unregister(string manifestPath) {
            foreach(var b in Browsers) Registry.CurrentUser.DeleteSubKeyTree(KeyFor(b),false);
            if(File.Exists(manifestPath)) File.Delete(manifestPath);
        }
        // Registered for this exe in which browsers ([] = none).
        internal static List<string> RegisteredFor(string exe) {
            var on=new List<string>();
            foreach(var b in Browsers) {
                string path;
                try {
                    using(var key=Registry.CurrentUser.OpenSubKey(KeyFor(b)))
                        path=key==null ? null : key.GetValue("") as string;
                } catch(System.Security.SecurityException) { continue; }
                  catch(UnauthorizedAccessException) { continue; }
                if(path==null || !File.Exists(path)) continue;
                try {
                    var m=new JavaScriptSerializer().DeserializeObject(File.ReadAllText(path,Encoding.UTF8)) as Dictionary<string,object>;
                    if(m!=null && String.Equals(m["path"] as string,exe,StringComparison.OrdinalIgnoreCase)) on.Add(b.Substring(b.IndexOf('\\')+1));
                } catch(Exception) {}
            }
            return on;
        }
    }
}
