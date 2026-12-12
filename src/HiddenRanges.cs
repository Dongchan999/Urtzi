using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace Urtzi {
    sealed class HiddenSpan { public int start, end; public string grade; }
    // The person's hidden ranges (rules.json "masks", cli/masks.js) for one text of one file,
    // as mcp/desktop.cjs --masks found them. ok=false: the ranges could not be placed (or not
    // checked), and nothing of that document goes to an AI.
    sealed class HiddenInfo {
        public bool ok=true;
        public string reason;
        public int masks;
        public List<HiddenSpan> spans=new List<HiddenSpan>();
        public HashSet<string> files=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public List<Regex> net=new List<Regex>();
        public bool Any {get{return masks>0 || files.Count>0 || net.Count>0;}}
    }

    // 글자 단위 공개 범위: ranges of a document the person hides from every AI. Whatever goes
    // to an AI from the app (chat tools, attachments, a question about a selection, the AI
    // summary) is read through here: hidden letters become █ (offsets stay), a document whose
    // ranges cannot be found is not shared at all, and every tool result passes a last net
    // over the hidden texts of all masked files. The person sees and edits the ranges from
    // the "AI:" button; DocumentView shades them.
    sealed partial class Reader {
        internal const char HiddenMark='\u2588';
        static readonly object hiddenLock=new object();
        static string hiddenKey;
        static HiddenInfo hiddenLast;

        static HiddenInfo HiddenRefused(string why) { return new HiddenInfo {ok=false,reason=why}; }

        // Where the hidden ranges are in this reading text of this file (file may be null: then
        // only the masked files and the net). No rules file: nothing hidden.
        internal static HiddenInfo HiddenFor(string file,string plain) {
            plain=plain ?? "";
            var s=LoadSettings();
            string rules=String.IsNullOrEmpty(s.memory) ? null : Path.Combine(s.memory,"rules.json");
            if(rules==null || !File.Exists(rules)) return new HiddenInfo();
            string key;
            try {
                key=(file ?? "")+"|"+File.GetLastWriteTimeUtc(rules).Ticks+"|"+new FileInfo(rules).Length+"|"+
                    (file!=null && File.Exists(file) ? File.GetLastWriteTimeUtc(file).Ticks.ToString(CultureInfo.InvariantCulture) : "-")+"|"+TextHash(plain);
            } catch(Exception e) { return HiddenRefused("rules could not be read: "+e.Message); }
            lock(hiddenLock) { if(key==hiddenKey && hiddenLast!=null) return hiddenLast; }
            var info=AskHidden(file,plain,s.memory);
            if(info.reason==null || info.ok || info.masks>0) lock(hiddenLock) { hiddenKey=key; hiddenLast=info; }
            return info;
        }
        static HiddenInfo AskHidden(string file,string plain,string memory) {
            if(!File.Exists(McpExecutable) || !File.Exists(Path.Combine(AppFolder,"mcp","chakra-host.js")))
                return HiddenRefused("the rules file is there but Urtzi's mcp folder is missing, so hidden ranges cannot be checked");
            try {
                using(var p=Process.Start(new ProcessStartInfo(McpExecutable,McpArgs("--masks")) {UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8})) {
                    var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
                    var bytes=new UTF8Encoding(false).GetBytes(json.Serialize(new Dictionary<string,object>{{"file",file},{"memory",memory},{"plain",plain}}));
                    var read=p.StandardOutput.ReadToEndAsync();
                    p.StandardInput.BaseStream.Write(bytes,0,bytes.Length); p.StandardInput.Close();
                    if(!read.Wait(30000)) { try { p.Kill(); } catch(InvalidOperationException) {} return HiddenRefused("checking hidden ranges took too long"); }
                    if(!p.WaitForExit(5000)) { try { p.Kill(); } catch(InvalidOperationException) {} }
                    if(p.ExitCode!=0) return HiddenRefused("the person's rules file could not be read");
                    var data=json.DeserializeObject(read.Result) as Dictionary<string,object>;
                    if(data==null) return HiddenRefused("no answer about hidden ranges");
                    var info=new HiddenInfo {ok=Object.Equals(Get(data,"ok"),true),reason=Get(data,"reason") as string,masks=Convert.ToInt32(Get(data,"masks") ?? 0,CultureInfo.InvariantCulture)};
                    foreach(var o in (Get(data,"spans") as object[]) ?? new object[0]) {
                        var d=(Dictionary<string,object>)o;
                        info.spans.Add(new HiddenSpan {start=Convert.ToInt32(d["start"],CultureInfo.InvariantCulture),end=Convert.ToInt32(d["end"],CultureInfo.InvariantCulture),grade=Get(d,"grade") as string});
                    }
                    foreach(var o in (Get(data,"files") as object[]) ?? new object[0]) { try { info.files.Add(Path.GetFullPath((string)o)); } catch(Exception) { info.files.Add((string)o); } }
                    foreach(var o in (Get(data,"hidden") as object[]) ?? new object[0]) info.net.Add(new Regex((string)o,RegexOptions.CultureInvariant));
                    if(!info.ok && info.reason==null) info.reason="hidden ranges could not be placed";
                    return info;
                }
            } catch(Exception e) { return HiddenRefused("hidden ranges could not be checked: "+e.Message); }
        }

        // text is plain[offset, offset+text.Length); hidden letters become marks, line breaks stay.
        internal static string HideText(string text,HiddenInfo info,int offset) {
            if(String.IsNullOrEmpty(text) || info==null || info.spans.Count==0) return text;
            char[] chars=null; int end=offset+text.Length;
            foreach(var s in info.spans) {
                if(s.end<=offset || s.start>=end) continue;
                if(chars==null) chars=text.ToCharArray();
                for(int i=Math.Max(s.start,offset);i<Math.Min(s.end,end);i++) if(chars[i-offset]!='\n' && chars[i-offset]!='\t') chars[i-offset]=HiddenMark;
            }
            return chars==null ? text : new string(chars);
        }
        // The last net: any hidden text of any masked file left in a string.
        internal static string NetText(string text,HiddenInfo info) {
            if(String.IsNullOrEmpty(text) || info==null) return text;
            foreach(var re in info.net) text=re.Replace(text,m=>Regex.Replace(m.Value,"[^\n\t]",HiddenMark.ToString()));
            return text;
        }
        static string HiddenSpansJson(HiddenInfo info) {
            if(info==null || info.spans.Count==0) return "";
            return "["+String.Join(",",info.spans.Select(s=>"["+s.start.ToString(CultureInfo.InvariantCulture)+","+s.end.ToString(CultureInfo.InvariantCulture)+"]"))+"]";
        }
        static bool IsHiddenFile(HiddenInfo info,string file) {
            if(info==null || String.IsNullOrEmpty(file) || info.files.Count==0) return false;
            try { return info.files.Contains(Path.GetFullPath(file)); } catch(Exception) { return true; }
        }
        // A tool result on its way to the AI: quotes copied from masked files are hidden whole
        // (they may predate the ranges) and the net runs over every string. Results that are not
        // JSON only get the net.
        // The net leaves out hidden texts that the AI itself handed in (a search word, a quote):
        // covering its own words would tell it that its guess was right.
        internal static HiddenInfo NotGiven(HiddenInfo info,string given) {
            if(info==null || String.IsNullOrEmpty(given) || info.net.Count==0) return info;
            var copy=new HiddenInfo {ok=info.ok,reason=info.reason,masks=info.masks,spans=info.spans,files=info.files};
            foreach(var re in info.net) if(!re.IsMatch(given)) copy.net.Add(re);
            return copy;
        }

        internal static string NetResult(string result,HiddenInfo info) {
            if(result==null || info==null || !info.Any) return result;
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue,RecursionLimit=256};
            object value;
            try { value=json.DeserializeObject(result); } catch(Exception) { return NetText(result,info); }
            value=NetValue(value,info);
            return json.Serialize(value);
        }
        static object NetValue(object v,HiddenInfo info) {
            var s=v as string;
            if(s!=null) return NetText(s,info);
            var map=v as Dictionary<string,object>;
            if(map!=null) {
                var file=(Get(map,"file") ?? Get(map,"path")) as string;
                foreach(var k in map.Keys.ToList()) map[k]=NetValue(map[k],info);
                var quote=Get(map,"quote") as string;
                if(quote!=null && IsHiddenFile(info,file)) {
                    // The text around a quote may hold hidden letters too, and an address's check
                    // value would let a guess be tested: both go with the quote.
                    map["quote"]=Regex.Replace(quote,"[^\n\t]",HiddenMark.ToString()); map["quoteHidden"]=true;
                    foreach(var k in new[]{"before","after"}) { var t=Get(map,k) as string; if(t!=null) map[k]=Regex.Replace(t,"[^\n\t]",HiddenMark.ToString()); }
                    if(map.ContainsKey("address")) { map.Remove("address"); map["addressHidden"]=true; }
                }
                return map;
            }
            var list=v as object[];
            if(list!=null) { for(int i=0;i<list.Length;i++) list[i]=NetValue(list[i],info); return list; }
            return v;
        }

        // The open document as an AI may see it. text is null when it cannot be shared (refusal
        // says why, for the AI). Sets the engine's AI view (report, summary) to the same ranges.
        sealed class AiDocumentView { public string text, refusal; public HiddenInfo info; }
        async Task<AiDocumentView> AiOpenDocument(string file) {
            string plain=engine.Plain ?? "";
            var info=await Task.Run(()=>HiddenFor(file,plain));
            if(!Object.ReferenceEquals(plain,engine.Plain ?? "")) { engine.SetAiMask(""); return new AiDocumentView {refusal="The open document changed while its hidden ranges were checked. Try again."}; }
            if(!info.ok) {
                engine.SetAiMask("");
                return new AiDocumentView {info=info,refusal="The person hid ranges of this document from AI and they could not be checked ("+info.reason+"). Nothing of it is shared; ask the person to check the hidden ranges in Urtzi (the AI button)."};
            }
            engine.SetAiMask(HiddenSpansJson(info));
            ShowHidden(file,plain,info);
            return new AiDocumentView {text=HideText(plain,info,0),info=info};
        }
        // The same for code that cannot wait (attachments, the question dialog).
        AiDocumentView AiOpenDocumentNow(string file) {
            string plain=engine.Plain ?? "";
            var info=HiddenFor(file,plain);
            if(!info.ok) { engine.SetAiMask(""); return new AiDocumentView {info=info,refusal=info.reason}; }
            engine.SetAiMask(HiddenSpansJson(info));
            return new AiDocumentView {text=HideText(plain,info,0),info=info};
        }
        static string HiddenProblem(HiddenInfo info) {
            return "가린 구간을 확인하지 못해 이 문서는 AI에게 보내지 않습니다"+(info!=null && info.masks>0 ? " (문서가 바뀌었으면 \"AI:\" 단추의 가린 구간을 다시 정하세요)" : "")+".";
        }

        // ------------------------------------------------------------ the person's side
        string hiddenShownFor;
        object hiddenShownPlain;
        int hiddenRequest;
        HiddenInfo hiddenShown;

        // Called with the grade (UpdateEditButton): ask again when the open text changed.
        async void RefreshHidden(bool force=false) {
            string file=OpenFileOrNull(), plain=engine.Plain;
            if(file==null) { if(view.HiddenRanges!=null) { view.HiddenRanges=null; view.InvalidateVisual(); } hiddenShownFor=null; hiddenShownPlain=null; hiddenShown=null; return; }
            if(!force && String.Equals(file,hiddenShownFor,StringComparison.OrdinalIgnoreCase) && Object.ReferenceEquals(plain,hiddenShownPlain)) return;
            hiddenShownFor=file; hiddenShownPlain=plain; int request=++hiddenRequest;
            var info=await Task.Run(()=>HiddenFor(file,plain ?? ""));
            if(request!=hiddenRequest || !Object.ReferenceEquals(plain,engine.Plain)) return;
            ShowHidden(file,plain,info);
        }
        void ShowHidden(string file,string plain,HiddenInfo info) {
            if(!String.Equals(file,OpenFileOrNull(),StringComparison.OrdinalIgnoreCase) || !Object.ReferenceEquals(plain,engine.Plain)) return;
            hiddenShown=info; hiddenShownFor=file; hiddenShownPlain=plain;
            view.HiddenRanges=info.spans.Count>0 ? info.spans.Select(s=>new[]{s.start,s.end}).ToList() : null;
            view.InvalidateVisual();
            if(gradeButton!=null) {
                string text=Convert.ToString(gradeButton.Content);
                int dot=text.IndexOf(" · ",StringComparison.Ordinal); if(dot>=0) text=text.Substring(0,dot);
                if(!info.ok) text+=" · 가림 확인 필요";
                else if(info.masks>0) text+=" · 가림 "+info.masks;
                gradeButton.Content=text;
            }
            if(!info.ok && info.masks>0) status.Text=HiddenProblem(info);
        }

        // This file's entries in rules.json ("masks"), in the file's order.
        static List<Dictionary<string,object>> MasksOfFile(Dictionary<string,object> rules,string file) {
            var list=new List<Dictionary<string,object>>();
            string root=Get(rules,"root") as string;
            foreach(var o in (Get(rules,"masks") as object[]) ?? new object[0]) {
                var d=o as Dictionary<string,object>; string p=d==null ? null : Get(d,"path") as string;
                if(p==null) continue;
                string full;
                try { full=Path.GetFullPath(Path.IsPathRooted(p) || root==null ? p : Path.Combine(root,p)); } catch(Exception) { continue; }
                if(String.Equals(full,Path.GetFullPath(file),StringComparison.OrdinalIgnoreCase)) list.Add(d);
            }
            return list;
        }
        static string HexOf(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant(); }
        static readonly Regex HiddenAddress=new Regex(@"^urtzi://[0-9a-f]{16}/(\d+)-(\d+)~[0-9a-f]{8}$");

        // "선택한 글 가리기": the selection becomes a hidden range, kept by its address.
        internal void HideSelection(string grade) {
            string file=OpenFileOrNull(), selected=view.Selected;
            if(file==null || String.IsNullOrWhiteSpace(selected)) { status.Text="파일의 본문 보기에서 AI에게 가릴 글을 드래그해 선택하세요."; return; }
            if(grade!="sensitive" && grade!="blocked") return;
            int start=view.SelectionStart, end=start+selected.Length;
            try {
                string address;
                using(var sha=SHA256.Create())
                    address="urtzi://"+HexOf(sha.ComputeHash(File.ReadAllBytes(file))).Substring(0,16)+"/"+start.ToString(CultureInfo.InvariantCulture)+"-"+end.ToString(CultureInfo.InvariantCulture)+
                        "~"+HexOf(sha.ComputeHash(Encoding.UTF8.GetBytes(selected))).Substring(0,8);
                var s=LoadSettings(); string rulesFile;
                var rules=EnsureRules(s,out rulesFile);
                if(!(Get(rules,"maskKey") is string)) {
                    var key=new byte[32];
                    using(var rng=RandomNumberGenerator.Create()) rng.GetBytes(key);
                    rules["maskKey"]=HexOf(key);
                }
                var masks=((Get(rules,"masks") as object[]) ?? new object[0]).ToList();
                if(MasksOfFile(rules,file).Any(d=>(Get(d,"address") as string)==address)) { status.Text="이미 가린 구간입니다."; return; }
                var entry=new Dictionary<string,object>{{"path",file.Replace('\\','/')},{"address",address},{"grade",grade}};
                masks.Add(entry);
                rules["masks"]=masks.ToArray();
                SaveJson(rulesFile,rules,false);
                status.Text="선택한 글 "+selected.Length.ToString("N0",CultureInfo.InvariantCulture)+"자를 AI에게 가렸습니다"+(grade=="blocked" ? " (차단)" : " (민감)")+". 문서 안 같은 글도 함께 가립니다.";
            } catch(Exception e) { status.Text="가리지 못했습니다: "+e.Message; return; }
            RefreshHidden(true);
        }
        void UnhideRanges(Func<Dictionary<string,object>,bool> which,string done) {
            string file=OpenFileOrNull() ?? currentPath;
            if(file==null) return;
            try {
                var s=LoadSettings(); string rulesFile;
                var rules=EnsureRules(s,out rulesFile);
                var mine=new HashSet<Dictionary<string,object>>(MasksOfFile(rules,file).Where(which));
                if(mine.Count==0) return;
                rules["masks"]=((Get(rules,"masks") as object[]) ?? new object[0]).Where(o=>!mine.Contains(o as Dictionary<string,object>)).ToArray();
                SaveJson(rulesFile,rules,false);
                status.Text=done;
            } catch(Exception e) { status.Text="가림을 풀지 못했습니다: "+e.Message; return; }
            RefreshHidden(true);
        }

        // The "AI:" menu's part for hidden ranges, rebuilt each time the menu opens.
        void FillHiddenMenu(MenuItem head) {
            head.Items.Clear();
            string file=OpenFileOrNull();
            foreach(var g in new[]{"blocked","sensitive"}) {
                string grade=g;
                var hide=new MenuItem {Header="선택한 글 가리기 — "+(g=="blocked" ? "차단" : "민감"),IsEnabled=file!=null && !String.IsNullOrWhiteSpace(view.Selected)};
                hide.Click+=delegate { HideSelection(grade); };
                head.Items.Add(hide);
            }
            List<Dictionary<string,object>> mine=new List<Dictionary<string,object>>();
            if(file!=null) {
                try { var rules=ReadJsonObject(RulesFile(LoadSettings())); if(rules!=null) mine=MasksOfFile(rules,file); }
                catch(Exception e) { head.Items.Add(new MenuItem {Header="규칙 파일을 읽지 못했습니다: "+e.Message,IsEnabled=false}); }
            }
            if(mine.Count==0) { head.Items.Add(new MenuItem {Header="가린 구간 없음 · 글을 선택한 뒤 가리면 그 부분만 AI에게 가립니다",IsEnabled=false}); return; }
            head.Items.Add(new Separator());
            string plain=engine.Plain ?? "";
            foreach(var d in mine) {
                var entry=d;
                var m=HiddenAddress.Match(Get(d,"address") as string ?? "");
                int start=m.Success ? Int32.Parse(m.Groups[1].Value,CultureInfo.InvariantCulture) : -1, end=m.Success ? Int32.Parse(m.Groups[2].Value,CultureInfo.InvariantCulture) : -1;
                string grade=Get(d,"grade") as string=="sensitive" ? "민감" : "차단";
                string label=start>=0 && end<=plain.Length && end>start ? plain.Substring(start,end-start) : "(찾지 못함)";
                label=Regex.Replace(label,@"\s+"," ");
                if(label.Length>24) label=label.Substring(0,23)+"…";
                var item=new MenuItem {Header=grade+" · "+label};
                var show=new MenuItem {Header="문서에서 보기",IsEnabled=start>=0 && end<=plain.Length};
                show.Click+=delegate { view.ShowRange(start,end,null); view.Focus(); };
                var undo=new MenuItem {Header="가림 풀기"};
                undo.Click+=delegate { UnhideRanges(x=>Object.ReferenceEquals(x,entry) || (Get(x,"address") as string)==(Get(entry,"address") as string),"가림을 하나 풀었습니다."); };
                item.Items.Add(show); item.Items.Add(undo);
                head.Items.Add(item);
            }
            var all=new MenuItem {Header="이 파일의 가림 모두 풀기"};
            all.Click+=delegate { if(Ask("이 파일에서 AI에게 가린 구간 "+mine.Count+"개를 모두 풀까요?")) UnhideRanges(x=>true,"이 파일의 가림을 모두 풀었습니다."); };
            head.Items.Add(new Separator()); head.Items.Add(all);
        }
    }
}
