using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace Urtzi {
    // What a file really is, from its bytes (engine/file-kind.js decides; this gathers what it
    // needs: the first bytes, zip entry names, OLE stream names). Same rules as the command line.
    sealed partial class Reader {
        internal string StatusText {get{return status.Text;}}
        // Self-test hook: receives the message instead of a message box when a file cannot be opened.
        internal Action<string> OpenProblem;
        // What the open document has that Urtzi did not read (HWPX: pictures, drawings, …); null if nothing is known.
        List<KeyValuePair<string,int>> currentSkipped;
        static readonly string[] KnownExt={".txt",".html",".htm",".svg",".xlsx",".docx",".pdf",".hwpx"};
        static readonly string[] CfbNames={"FileHeader","HwpSummaryInformation","BodyText","WordDocument","Workbook","Book","PowerPoint Document","EncryptedPackage"};
        internal static Dictionary<string,object> KindInfo(string path) {
            var info=new Dictionary<string,object>{{"ext",Path.GetExtension(path)}};
            byte[] head;
            using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                head=new byte[(int)Math.Min(4096,f.Length)]; int n=0, k;
                while(n<head.Length && (k=f.Read(head,n,head.Length-n))>0) n+=k;
                if(n<head.Length) Array.Resize(ref head,n);
            }
            info["head"]=head.Select(b=>(object)(int)b).ToArray();
            if(head.Length>=2 && head[0]==0x50 && head[1]==0x4B) {
                try {
                    using(var zip=ZipFile.OpenRead(path)) {
                        info["zip"]=zip.Entries.Select(e=>(object)e.FullName).Take(5000).ToArray();
                        var m=zip.GetEntry("mimetype");
                        if(m!=null && m.Length<200) using(var r=new StreamReader(m.Open(),Encoding.ASCII)) info["mimetype"]=r.ReadToEnd().Trim();
                    }
                } catch(InvalidDataException) { info["zip"]=new object[0]; }
            }
            if(head.Length>=8 && head[0]==0xD0 && head[1]==0xCF) {
                // stream names in the directory: UTF-16LE at 128-byte entry boundaries (first 16 MB)
                var found=new List<object>();
                using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                    var b=new byte[(int)Math.Min(f.Length,16L*1024*1024)]; int n=0, k;
                    while(n<b.Length && (k=f.Read(b,n,b.Length-n))>0) n+=k;
                    foreach(var name in CfbNames) {
                        var want=Encoding.Unicode.GetBytes(name+"\0");
                        for(int i=0;i+want.Length<=n;i+=128) {
                            bool ok=true;
                            for(int j=0;j<want.Length && ok;j++) ok=b[i+j]==want[j];
                            if(ok) { found.Add(name); break; }
                        }
                    }
                }
                info["cfb"]=found.ToArray();
            }
            return info;
        }
        // { kind, readable, label, reason, mismatch, named } from engine/file-kind.js
        Dictionary<string,object> DetectKind(string path) {
            return (Dictionary<string,object>)new JavaScriptSerializer().DeserializeObject(engine.FileKind(ToolJson(KindInfo(path))));
        }
        static string ExtOfKind(string kind) {
            switch(kind) { case "html": return ".html"; case "svg": return ".svg"; case "txt": return ".txt"; default: return "."+kind; }
        }
    }
}
