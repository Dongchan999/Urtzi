using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;

namespace Urtzi {
    // Research board: a memory log (*.jsonl, written by cli/memory.js or the MCP server)
    // opened in the reader. The page is drawn by engine/memory-board.js from the log, so
    // its links are the app's own. Here the person accepts, rejects or forgets notes,
    // each after a confirmation, and follows evidence to the cited place in a document.
    sealed partial class Reader {
        const long MaxLogBytes=50*1024*1024;
        const string BoardStatus="확정·보류·잊기는 확인 창에서 결정합니다　·　근거의 파일 이름을 누르면 그 자리로 갑니다";
        string boardLog;
        // A cited place: the range and quote, the file's sha256 when it was cited (EditVersions.cs keeps
        // the text of versions edited in Urtzi), and when the evidence has them, its urtzi:// address
        // and the text just around it (docs/ADDRESS.md), so it is checked and followed like an address.
        sealed class PendingRange { public string path,quote,sha,address,before,after; public int start,end; }
        PendingRange pendingRange;
        // Self-test hook: answers the confirmation instead of a message box.
        internal Func<string,bool> Confirm;

        internal string BoardLog {get{return boardLog;}}

        static string ReadLog(string path) {
            if(new FileInfo(path).Length>MaxLogBytes) throw new InvalidDataException("연구 보드 기록이 50MB보다 큽니다.");
            using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
            using(var reader=new StreamReader(stream,new UTF8Encoding(false,true),true)) return reader.ReadToEnd();
        }
        static string BoardName(string path) {
            string name=Path.GetFileNameWithoutExtension(path);
            if(!String.Equals(name,"log",StringComparison.OrdinalIgnoreCase)) return name;
            string folder=Path.GetFileName(Path.GetDirectoryName(path) ?? "");
            return String.IsNullOrEmpty(folder) ? name : folder;
        }
        static string Field(Dictionary<string,object> map,string key) {
            object v; return map!=null && map.TryGetValue(key,out v) && v!=null ? Convert.ToString(v,CultureInfo.InvariantCulture) : "";
        }
        static int Number(Dictionary<string,object> map,string key) {
            object v;
            if(map==null || !map.TryGetValue(key,out v) || v==null) return -1;
            try { return Convert.ToInt32(v,CultureInfo.InvariantCulture); } catch(FormatException) { return -1; } catch(InvalidCastException) { return -1; } catch(OverflowException) { return -1; }
        }
        static string Shorten(string s,int max) { return s.Length<=max ? s : s.Substring(0,max-1)+"…"; }

        // One writer at a time, with the same lock file name as cli/memory.js.
        static FileStream TakeLock(string log) {
            string lockPath=log+".lock";
            for(int tries=0;;tries++) {
                try { return new FileStream(lockPath,FileMode.CreateNew,FileAccess.Write,FileShare.Read|FileShare.Delete,1,FileOptions.DeleteOnClose); }
                catch(IOException) {
                    try {
                        if(File.Exists(lockPath) && (DateTime.UtcNow-File.GetLastWriteTimeUtc(lockPath)).TotalSeconds>10) { File.Delete(lockPath); continue; }
                    } catch(IOException) {} catch(UnauthorizedAccessException) {}
                    if(tries>80) throw new IOException("다른 프로그램이 연구 보드 기록을 쓰고 있습니다. 잠시 뒤 다시 누르세요.");
                    Thread.Sleep(25);
                }
            }
        }
        void AppendEvent(string type,string id) {
            AppendLogEvent(boardLog,new Dictionary<string,object> {{"type",type},{"by","human"},{"via","app"},{"id",id}});
        }
        // Appends one event under the lock; returns the line written (with seq, and id for proposals).
        internal string AppendLogEvent(string logFile,Dictionary<string,object> e) {
            e["at"]=DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",CultureInfo.InvariantCulture);
            Directory.CreateDirectory(Path.GetDirectoryName(logFile));
            if(!File.Exists(logFile)) File.WriteAllText(logFile,"",new UTF8Encoding(false));
            using(TakeLock(logFile)) {
                string log=ReadLog(logFile);
                string line=engine.MemoryEvent(log,new JavaScriptSerializer().Serialize(e));
                // A half-written last line stays on its own line instead of swallowing this one.
                File.AppendAllText(logFile,(log.Length>0 && !log.EndsWith("\n",StringComparison.Ordinal) ? "\n" : "")+line+"\n",new UTF8Encoding(false));
                return line;
            }
        }
        // Forgetting rewrites the log without the note's events: the text is really gone.
        void ForgetNote(string id) {
            using(TakeLock(boardLog)) {
                string next=engine.MemoryWithout(ReadLog(boardLog),id), tmp=boardLog+".tmp";
                File.WriteAllText(tmp,next,new UTF8Encoding(false));
                // File.Replace is atomic on NTFS; some network and FAT drives refuse it.
                try { File.Replace(tmp,boardLog,null); }
                catch(PlatformNotSupportedException) { File.Copy(tmp,boardLog,true); File.Delete(tmp); }
                catch(IOException) { File.Copy(tmp,boardLog,true); File.Delete(tmp); }
            }
        }
        Dictionary<string,object> ReadNote(string id) {
            return new JavaScriptSerializer().DeserializeObject(engine.MemoryNote(ReadLog(boardLog),id)) as Dictionary<string,object>;
        }
        void ReloadBoard() {
            if(boardLog==null) return;
            double y=view.Scroll;
            try { view.OpenBoard(ReadLog(boardLog)); view.SetScroll(y); }
            catch(Exception e) { status.Text="연구 보드를 다시 읽을 수 없습니다: "+e.Message; }
        }

        // urtzi:memory?do=accept|reject|forget&id=n3 and urtzi:evidence?id=n3&i=0,
        // honoured only while a board drawn by the app is shown (see AppLink).
        void BoardLink(string action,Dictionary<string,string> args) {
            string id;
            if(!args.TryGetValue("id",out id) || !Regex.IsMatch(id,@"^n[0-9]{1,9}$")) { status.Text="메모 번호가 올바르지 않습니다."; return; }
            Dictionary<string,object> note;
            try { note=ReadNote(id); }
            catch(Exception e) { status.Text="연구 보드 기록을 읽을 수 없습니다: "+e.Message; return; }
            if(note==null) { status.Text="기록에서 메모 "+id+"를 찾지 못했습니다. 보드를 다시 읽습니다."; ReloadBoard(); return; }
            var evidence=note.ContainsKey("evidence") ? note["evidence"] as object[] : null;
            if(action=="evidence") { FollowEvidence(note,evidence,args); return; }
            string what, question, type, done;
            args.TryGetValue("do",out what);
            switch(what) {
                case "accept": question="이 메모를 확정할까요?"; type="note.accept"; done="확정했습니다"; break;
                case "reject": question="이 메모를 보류할까요?\n보드에서 빠지고, 기록에는 보류로 남습니다."; type="note.reject"; done="보류했습니다"; break;
                case "forget": question="이 메모를 잊을까요?\n기록 파일에서 완전히 지워지며 되돌릴 수 없습니다."; type=null; done="잊었습니다"; break;
                default: status.Text="알 수 없는 보드 동작입니다."; return;
            }
            string by=Field(note,"by")=="ai" ? "AI 제안" : "사람이 적은 메모";
            string message=question+"\n\n“"+Shorten(Field(note,"text"),300)+"”\n\n"+Field(note,"topic")+" · "+by+" · 근거 "+(evidence==null ? 0 : evidence.Length)+"개";
            bool yes=Confirm!=null ? Confirm(message) :
                MessageBox.Show(this,message,"연구 보드 · "+id,MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            try { if(type==null) ForgetNote(id); else AppendEvent(type,id); }
            catch(Exception e) { status.Text="기록하지 못했습니다: "+e.Message; return; }
            ReloadBoard();
            status.Text=id+" 메모를 "+done+".　·　"+BoardStatus;
        }
        void FollowEvidence(Dictionary<string,object> note,object[] evidence,Dictionary<string,string> args) {
            string si; int i;
            if(evidence==null || !args.TryGetValue("i",out si) || !Int32.TryParse(si,NumberStyles.None,CultureInfo.InvariantCulture,out i) || i>=evidence.Length) {
                status.Text="그 근거를 기록에서 찾지 못했습니다."; return;
            }
            var e=evidence[i] as Dictionary<string,object>;
            string file=Field(e,"file"), target;
            try { target=Path.GetFullPath(Path.Combine(Path.GetDirectoryName(boardLog),file)); }
            catch(Exception ex) { status.Text="근거 파일 경로가 올바르지 않습니다: "+ex.Message; return; }
            string ext=Path.GetExtension(target).ToLowerInvariant();
            if(file.Length==0 || ext==".jsonl" || Array.IndexOf(Readable,ext)<0) { status.Text="Urtzi가 열 수 없는 근거 파일입니다: "+Path.GetFileName(target); return; }
            if(!File.Exists(target)) { status.Text="근거 파일을 찾을 수 없습니다: "+target; return; }
            FollowCited(CitedRange(target,e));
        }
        // Evidence as written in the log (research board, schedule).
        PendingRange CitedRange(string target,Dictionary<string,object> e) {
            return new PendingRange {path=Path.GetFullPath(target),start=Number(e,"start"),end=Number(e,"end"),quote=Field(e,"quote"),sha=Field(e,"sha256"),
                address=Field(e,"address"),before=Field(e,"before"),after=Field(e,"after")};
        }
        // Open the cited document at the cited text. A PDF opens as text even if it was last read as its
        // original pages: evidence names characters of the text view, and the 원본 지면 button then marks
        // that place on its page (ReadingTools.cs).
        void FollowCited(PendingRange p) {
            if(String.Equals(p.path,currentPath,StringComparison.OrdinalIgnoreCase) && ShowsFileText) { ShowCited(p); return; }
            if(!LeaveEditor(true)) return;
            pendingRange=p;
            Record();
            OpenPath(p.path,false,null,false);
        }
        // After a document opens: if it was opened from an evidence link, select the cited text.
        void ShowPendingRange(bool canSelect) {
            var p=pendingRange; pendingRange=null;
            if(p==null || !canSelect || !String.Equals(p.path,currentPath,StringComparison.OrdinalIgnoreCase)) return;
            ShowCited(p);
        }
    }
}
