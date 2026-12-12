using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;

namespace Urtzi {
    // Character addresses (engine/text-address.js, docs/ADDRESS.md).
    //   Ctrl+Shift+C   copies the selection as a link: <file>#urtzi://<doc>/<start>-<end>~<check>
    //   Ctrl+Shift+V   opens the address or link on the clipboard
    //   Urtzi.exe "<link>", or a link clicked in a document, does the same.
    // The address names characters in the document's reading text, not a place on screen, so it
    // selects exactly those characters at any window width, zoom or font. The document is found
    // by the file the link names, then the open document and the recent list by fingerprint
    // (SHA-256 of the file's bytes, the command line's source.sha256).
    sealed partial class Reader {
        const long MaxHashBytes=512L*1024*1024;
        const int AddressBudget=2000000;   // characters hashed while looking for moved text without a quote
        sealed class PendingAddress { public string path,address; }
        PendingAddress pendingAddress;
        string hashedPath,hashedValue; DateTime hashedTime; long hashedLength;
        readonly JavaScriptSerializer addressJson=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};

        internal static bool LooksLikeAddress(string text) {
            text=(text ?? "").Trim();
            return text.StartsWith("urtzi://",StringComparison.OrdinalIgnoreCase) || text.IndexOf("#urtzi://",StringComparison.OrdinalIgnoreCase)>=0;
        }
        static string FileHash(string path) {
            using(var sha=SHA256.Create())
            using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
        }
        // The open file's fingerprint, kept while the file on disk stays the same.
        string CurrentHash() {
            if(currentPath==null || !File.Exists(currentPath)) return null;
            var info=new FileInfo(currentPath);
            if(info.Length>MaxHashBytes) return null;
            if(!String.Equals(hashedPath,currentPath,StringComparison.OrdinalIgnoreCase) || hashedTime!=info.LastWriteTimeUtc || hashedLength!=info.Length) {
                hashedValue=FileHash(currentPath); hashedPath=currentPath; hashedTime=info.LastWriteTimeUtc; hashedLength=info.Length;
            }
            return hashedValue;
        }
        Dictionary<string,object> AddressCall(string name,object args) {
            return addressJson.Deserialize<Dictionary<string,object>>(engine.Address(name,addressJson.Serialize(args)));
        }
        static int AddrInt(Dictionary<string,object> d,string key) { object v; return d.TryGetValue(key,out v) && v!=null ? Convert.ToInt32(v) : -1; }
        static string AddrText(Dictionary<string,object> d,string key) { object v; return d.TryGetValue(key,out v) ? v as string : null; }
        bool ShowsFileText { get { return currentPath!=null && !onStart && !onSettings && !onPlan && boardLog==null && !editing && view.Visibility==Visibility.Visible && view.IsVisible; } }

        // Ctrl+Shift+C: the selection as a link a person can paste anywhere and open again.
        void CopyAddress() {
            if(!ShowsFileText) { status.Text="파일로 연 문서의 본문에서만 글자 주소를 만들 수 있습니다."; return; }
            string selected=view.Selected;
            if(selected.Length==0) { status.Text="주소로 남길 글을 먼저 끌어서 선택하세요."; return; }
            string hash;
            try { hash=CurrentHash(); }
            catch(Exception e) { status.Text="문서 지문을 만들 수 없습니다: "+e.Message; return; }
            if(hash==null) { status.Text="파일이 없거나 너무 커서 글자 주소를 만들 수 없습니다."; return; }
            int start=view.SelectionStart;
            var made=AddressCall("make",new Dictionary<string,object>{{"doc",hash},{"plain",engine.Plain ?? ""},{"start",start},{"end",start+selected.Length}});
            string link=currentPath+"#"+AddrText(made,"address");
            try { Clipboard.SetText(link); }
            catch(Exception e) { status.Text="클립보드에 넣지 못했습니다: "+e.Message; return; }
            status.Text="글자 주소를 복사했습니다: “"+Shorten(selected,40)+"”　·　어느 창 너비에서 열어도 이 글자를 고릅니다　·　Ctrl+Shift+V로 열기";
        }
        // Ctrl+Shift+V: an address or link from the clipboard.
        void PasteAddress() {
            string text=null;
            try { if(Clipboard.ContainsText()) text=Clipboard.GetText(); } catch(Exception) {}
            if(!LooksLikeAddress(text)) { status.Text="클립보드에 urtzi:// 글자 주소가 없습니다."; return; }
            OpenAddress(text,null);
        }
        // Urtzi.exe "<file>" or Urtzi.exe "<link>".
        void OpenArgument(string arg) {
            if(LooksLikeAddress(arg)) OpenAddress(arg,Environment.CurrentDirectory); else ReadFile(arg);
        }

        // baseFolder: where a relative file in the link is looked up (the folder of the document
        // that holds the link), or null.
        async void OpenAddress(string text,string baseFolder) {
            text=(text ?? "").Trim();
            var parsed=AddressCall("parse",new Dictionary<string,object>{{"text",text}});
            if(AddrText(parsed,"problem")!=null) { status.Text="글자 주소가 올바르지 않습니다: "+text; return; }
            string address=AddrText(parsed,"address"), doc=AddrText(parsed,"doc"), file=AddrText(parsed,"file");
            string named=NamedFile(file,baseFolder);
            string open=currentPath, target=null;
            status.Text="글자 주소의 문서를 찾는 중…";
            try {
                target=await Task.Run(()=>FindDocument(doc,named,open));
            } catch(Exception e) { status.Text="글자 주소의 문서를 찾지 못했습니다: "+e.Message; return; }
            // Nothing has this fingerprint: the file Urtzi edited away from it (EditVersions.cs), the
            // named file (it may have been edited), else the open document.
            if(target==null && named==null) { string kept; if(EditVersions.Plain(doc,out kept)!=null && kept!=null && File.Exists(kept)) target=kept; }
            if(target==null) target=named!=null && File.Exists(named) ? named : open;
            if(target==null) {
                status.Text="이 글자 주소의 문서(지문 "+doc+")를 이 PC에서 찾지 못했습니다. 그 문서를 연 뒤 다시 Ctrl+Shift+V를 누르세요.";
                return;
            }
            if(String.Equals(target,currentPath,StringComparison.OrdinalIgnoreCase) && ShowsFileText) { ShowAddress(address); return; }
            if(!LeaveEditor(true)) return;
            pendingAddress=new PendingAddress {path=Path.GetFullPath(target),address=address};
            Record();
            OpenPath(target,false,null,false);   // a PDF opens as text: addresses name its text
        }
        static string NamedFile(string file,string baseFolder) {
            if(String.IsNullOrEmpty(file)) return null;
            try {
                Uri u;
                if(Uri.TryCreate(file,UriKind.Absolute,out u) && u.IsFile) return u.LocalPath;
                if(Path.IsPathRooted(file)) return Path.GetFullPath(file);
                if(baseFolder!=null) return Path.GetFullPath(Path.Combine(baseFolder,Uri.UnescapeDataString(file).Replace('/',Path.DirectorySeparatorChar)));
            } catch(Exception) {}
            return null;
        }
        // The file whose bytes have this fingerprint: the named file, the open one, then recent files.
        string FindDocument(string doc,string named,string open) {
            var tried=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var order=new List<string>();
            if(named!=null) order.Add(named);
            if(open!=null) order.Add(open);
            order.AddRange(Recent.Load().Select(e=>e.path));
            foreach(var path in order) {
                if(!tried.Add(path)) continue;
                string ext=Path.GetExtension(path).ToLowerInvariant();
                if(ext==".jsonl" || Array.IndexOf(Readable,ext)<0) continue;
                try {
                    var info=new FileInfo(path);
                    if(!info.Exists || info.Length>MaxHashBytes) continue;
                    if(FileHash(path).StartsWith(doc,StringComparison.Ordinal)) return path;
                } catch(IOException) {} catch(UnauthorizedAccessException) {}
            }
            return null;
        }
        // After OpenPath: select the characters an address names.
        void ShowPendingAddress(bool canSelect) {
            var p=pendingAddress; pendingAddress=null;
            if(p==null || !canSelect || !String.Equals(p.path,currentPath,StringComparison.OrdinalIgnoreCase)) return;
            ShowAddress(p.address);
        }
        // A status line when ShowRange followed edited text (null when the text was as cited).
        string FollowNote(string quote) {
            if(view.Followed=="approximate") return "문서가 바뀌어 근거 글과 가장 비슷한 곳을 골랐습니다. 확인해 주세요. 원래 글: “"+Shorten(quote ?? "",50)+"”";
            if(view.Followed=="ambiguous") return "문서가 바뀌었고 같은 글이 여러 곳에 있어 원래 자리에서 가장 가까운 곳을 골랐습니다.";
            return null;
        }
        // Evidence the app writes (chat notes, summary cards, schedule items) carries the address of
        // its range and the text just around it, like evidence an AI cites (cli/memory.js): following
        // it later says whether it is still the same text and finds it after edits, in every format
        // the app reads (Word and PDF included). Only for the open file's own reading text.
        internal void AddCitation(Dictionary<string,object> evidence) {
            object f,s,e;
            if(!evidence.TryGetValue("file",out f) || !evidence.TryGetValue("start",out s) || !evidence.TryGetValue("end",out e)) return;
            if(!String.Equals(f as string,currentPath,StringComparison.OrdinalIgnoreCase) || !ShowsFileText) return;
            string plain=engine.Plain ?? "";
            int start=Convert.ToInt32(s), end=Convert.ToInt32(e);
            if(start<0 || end<start || end>plain.Length) return;
            // Only when the range still holds the quote word for word (the text may have changed since).
            object q; string quote=evidence.TryGetValue("quote",out q) ? q as string : null;
            if(quote!=null && (quote.Length!=end-start || String.CompareOrdinal(plain,start,quote,0,quote.Length)!=0)) return;
            string hash;
            try { hash=CurrentHash(); } catch(Exception) { return; }
            if(hash==null) return;
            evidence["address"]=AddrText(AddressCall("make",new Dictionary<string,object>{{"doc",hash},{"plain",plain},{"start",start},{"end",end}}),"address");
            var around=AddressCall("context",new Dictionary<string,object>{{"plain",plain},{"start",start},{"end",end}});
            evidence["before"]=AddrText(around,"before") ?? ""; evidence["after"]=AddrText(around,"after") ?? "";
        }
        // Select cited evidence: by its address when it has one (checked, and followed through edits
        // with its quote and the text around it), else by range and quote as before.
        void ShowCited(PendingRange p) {
            string quote=p.quote ?? "", note=null;
            bool shown=false;
            string hash;
            try { hash=CurrentHash(); } catch(Exception) { hash=null; }
            // Cited before an edit in Urtzi: the text then is kept (EditVersions.cs), so a diff follows it.
            string cited=!String.IsNullOrEmpty(p.sha) ? p.sha : null;
            if(cited==null && !String.IsNullOrEmpty(p.address)) cited=AddrText(AddressCall("parse",new Dictionary<string,object>{{"text",p.address}}),"doc");
            string keptPath, old=cited==null || (hash!=null && hash.StartsWith(cited.Substring(0,Math.Min(16,cited.Length)),StringComparison.OrdinalIgnoreCase)) ? null : EditVersions.Plain(cited,out keptPath);
            if(old==(engine.Plain ?? "")) old=null;
            if(!String.IsNullOrEmpty(p.address)) {
                var args=new Dictionary<string,object>{{"plain",engine.Plain ?? ""},{"doc",hash ?? ""},{"address",p.address},
                    {"quote",quote.Length>0 ? quote : null},{"before",p.before},{"after",p.after},{"follow",true},{"budget",AddressBudget}};
                if(old!=null) args["oldPlain"]=old;
                var r=AddressCall("resolve",args);
                string s=AddrText(r,"status") ?? "";
                int start=AddrInt(r,"start"), end=AddrInt(r,"end");
                if(s=="ambiguous") {
                    var places=((System.Collections.IEnumerable)r["candidates"]).Cast<Dictionary<string,object>>().ToList();
                    if(places.Count>0) { start=AddrInt(places[0],"start"); end=AddrInt(places[0],"end"); }
                    note="문서가 바뀌었고 같은 글이 여러 곳에 있어 원래 자리에서 가장 가까운 곳을 골랐습니다.";
                } else if(s=="approximate") note="문서가 바뀌어 근거 글과 가장 비슷한 곳을 골랐습니다. 확인해 주세요. 원래 글: “"+Shorten(quote,50)+"”";
                else if(s=="relocated") note="문서가 바뀌어 근거 글이 옮겨 간 자리를 찾았습니다: “"+Shorten(quote,60)+"”";
                else if(s=="unverified") note="검사값이 없는 주소라 같은 글인지 확인하지 못했습니다: “"+Shorten(AddrText(r,"text") ?? "",40)+"”";
                shown=start>=0 && view.ShowRange(start,end,null);
                if(!shown && s=="lost") { status.Text="문서가 바뀌어 근거 글을 찾지 못했습니다: “"+Shorten(quote,60)+"”"; return; }
            }
            if(!shown) {
                shown=view.ShowRange(p.start,p.end,quote,old);
                if(shown) note=FollowNote(quote);
            }
            if(!shown) { status.Text="문서가 바뀌어 근거 글을 찾지 못했습니다: “"+Shorten(quote,60)+"”"; return; }
            status.Text=(note ?? "근거 위치: “"+Shorten(quote,60)+"”")+(textPages!=null ? "　·　원본 지면 버튼: 그 쪽에 자리 표시" : "")+"　·　Alt+← 돌아가기";
        }
        void ShowAddress(string address) {
            string hash;
            try { hash=CurrentHash(); } catch(Exception) { hash=null; }
            var args=new Dictionary<string,object>{{"plain",engine.Plain ?? ""},{"doc",hash ?? ""},{"address",address},{"budget",AddressBudget}};
            // Made before an edit in Urtzi: the text it was made against is kept, so a diff follows the
            // characters through the edit (engine/text-address.js follow), even where they were changed.
            string doc=AddrText(AddressCall("parse",new Dictionary<string,object>{{"text",address}}),"doc"), keptPath;
            if(doc!=null && (hash==null || !hash.StartsWith(doc,StringComparison.Ordinal))) {
                string old=EditVersions.Plain(doc,out keptPath);
                if(old!=null) args["oldPlain"]=old;
            }
            var r=AddressCall("resolve",args);
            string s=AddrText(r,"status") ?? "";
            int start=AddrInt(r,"start"), end=AddrInt(r,"end");
            if(s=="ambiguous") {
                var places=((System.Collections.IEnumerable)r["candidates"]).Cast<Dictionary<string,object>>().ToList();
                if(places.Count>0 && view.ShowRange(AddrInt(places[0],"start"),AddrInt(places[0],"end"),null))
                    status.Text="문서가 바뀌었고 같은 글이 "+places.Count+"곳에 있어 첫 곳을 골랐습니다.";
                return;
            }
            if(start<0 || !view.ShowRange(start,end,null)) {
                status.Text=s=="mismatch" ? "같은 파일인데 글이 다릅니다. 다른 판의 Urtzi에서 만든 주소일 수 있습니다." :
                    s=="out-of-range" ? "문서가 짧아져 그 글자 주소의 자리가 없습니다." :
                    "문서가 바뀌어 그 글자 주소의 글을 찾지 못했습니다.";
                return;
            }
            string quote=Shorten(AddrText(r,"text") ?? "",40);
            status.Text=s=="exact" ? "글자 주소: “"+quote+"”" :
                s=="same-text" ? "문서가 바뀌었지만 같은 자리에 같은 글이 있습니다: “"+quote+"”" :
                s=="relocated" ? "문서가 바뀌어 글이 옮겨 간 자리를 찾았습니다: “"+quote+"”" :
                s=="approximate" ? "주소를 만든 뒤 이 글이 고쳐져 가장 비슷한 곳을 골랐습니다. 확인해 주세요: “"+quote+"”" :
                "검사값이 없는 주소라 같은 글인지 확인하지 못했습니다: “"+quote+"”";
        }
    }
}
