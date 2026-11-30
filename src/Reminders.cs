using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Threading;

namespace Urtzi {
    // Where reminders go. Windows notifications (scheduled with Windows, so they come even
    // when Urtzi is closed), or, if the person said no to that, a tray balloon while Urtzi
    // runs. Another channel (a phone messenger, later) would be one more sink.
    interface IReminderSink {
        string Channel {get;}
        bool CanSchedule {get;}
        IEnumerable<string> Scheduled();
        void Schedule(string key,DateTime at,string title,string text);
        void Remove(string key);
        void ShowNow(string title,string text);
    }

    // Windows toast notifications for a desktop app: they need a Start menu shortcut that
    // carries the app's ID (AppUserModelID). Scheduled ones are kept by Windows itself.
    sealed class WindowsToasts : IReminderSink {
        internal const string AppId="Urtzi.Reader";
        readonly Windows.UI.Notifications.ToastNotifier notifier;
        WindowsToasts(Windows.UI.Notifications.ToastNotifier n) { notifier=n; }
        public string Channel {get{return "windows";}}
        public bool CanSchedule {get{return true;}}
        // Opt-in live test: the scheduling process exits before Windows delivers the toast.
        internal static int Probe(string phase,string key) {
            if(!System.Text.RegularExpressions.Regex.IsMatch(key,"^test[0-9a-f]{10}$")) return 2;
            using(var output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)) {AutoFlush=true}) {
                try {
                    Shortcut.UseAppId();
                    string problem; var sink=TryCreate(out problem);
                    if(sink==null) { output.WriteLine(problem); return 2; }
                    string title="Urtzi 일정 알림 시험 "+key;
                    if(phase=="schedule") {
                        sink.Schedule(key,DateTime.Now.AddSeconds(10),title,"앱 종료 후 예약 알림 시험");
                        bool queued=sink.notifier.GetScheduledToastNotifications().Any(n=>n.Id==key);
                        output.WriteLine(queued ? "Windows queue: registered" : "Windows queue: missing");
                        return queued ? 0 : 1;
                    }
                    if(phase!="history") return 2;
                    bool delivered=Windows.UI.Notifications.ToastNotificationManager.History.GetHistory(AppId)
                        .Any(n=>n.Content.GetXml().Contains(title));
                    sink.Remove(key);
                    output.WriteLine(delivered ? "Windows notification history: delivered" : "Windows notification history: not observed");
                    return delivered ? 0 : 1;
                } catch(Exception e) {output.WriteLine(e.GetType().Name+" "+e.Message); return 2;}
            }
        }
        internal static WindowsToasts TryCreate(out string problem) {
            problem=null;
            try {
                if(!File.Exists(Shortcut.PathOf)) { problem="시작 메뉴 바로가기가 없습니다."; return null; }
                var n=Windows.UI.Notifications.ToastNotificationManager.CreateToastNotifier(AppId);
                if(n.Setting!=Windows.UI.Notifications.NotificationSetting.Enabled) { problem="Windows 설정에서 Urtzi 알림이 꺼져 있습니다."; return null; }
                return new WindowsToasts(n);
            } catch(Exception e) { problem="Windows 알림을 쓸 수 없습니다: "+e.Message; return null; }
        }
        static Windows.Data.Xml.Dom.XmlDocument Content(string title,string text) {
            var xml=Windows.UI.Notifications.ToastNotificationManager.GetTemplateContent(Windows.UI.Notifications.ToastTemplateType.ToastText02);
            var lines=xml.GetElementsByTagName("text");
            lines[0].AppendChild(xml.CreateTextNode(title ?? ""));
            lines[1].AppendChild(xml.CreateTextNode(text ?? ""));
            return xml;
        }
        public IEnumerable<string> Scheduled() { return notifier.GetScheduledToastNotifications().Select(t=>t.Id).Where(id=>id!=null && id.StartsWith("u",StringComparison.Ordinal)).ToList(); }
        public void Schedule(string key,DateTime at,string title,string text) {
            notifier.AddToSchedule(new Windows.UI.Notifications.ScheduledToastNotification(Content(title,text),new DateTimeOffset(at)) {Id=key});
        }
        public void Remove(string key) {
            foreach(var toast in notifier.GetScheduledToastNotifications().Where(x=>x.Id==key).ToList()) notifier.RemoveFromSchedule(toast);
        }
        public void ShowNow(string title,string text) { notifier.Show(new Windows.UI.Notifications.ToastNotification(Content(title,text))); }
    }

    // While Urtzi runs only: a balloon from a tray icon.
    sealed class TrayBalloons : IReminderSink, IDisposable {
        System.Windows.Forms.NotifyIcon icon;
        public string Channel {get{return "app";}}
        public bool CanSchedule {get{return false;}}
        public IEnumerable<string> Scheduled() { return new string[0]; }
        public void Schedule(string key,DateTime at,string title,string text) {}
        public void Remove(string key) {}
        public void ShowNow(string title,string text) {
            if(icon==null) icon=new System.Windows.Forms.NotifyIcon {Icon=System.Drawing.SystemIcons.Information,Text="Urtzi 알림",Visible=true};
            icon.ShowBalloonTip(10000,title ?? "Urtzi",String.IsNullOrEmpty(text) ? " " : text,System.Windows.Forms.ToolTipIcon.Info);
        }
        public void Dispose() { if(icon!=null) { icon.Visible=false; icon.Dispose(); icon=null; } }
    }

    // %APPDATA%\Microsoft\Windows\Start Menu\Programs\Urtzi.lnk with System.AppUserModel.ID.
    static class Shortcut {
        internal static string PathOf {get{return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"Urtzi.lnk");}}
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class CShellLink {}
        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkW {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file,int max,IntPtr data,uint flags);
            void GetIDList(out IntPtr list);
            void SetIDList(IntPtr list);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name,int max);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder dir,int max);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args,int max);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
            void GetHotkey(out short key);
            void SetHotkey(short key);
            void GetShowCmd(out int show);
            void SetShowCmd(int show);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,int max,out int index);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path,int index);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path,int reserved);
            void Resolve(IntPtr window,uint flags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
        }
        [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid fmtid; public uint pid; }
        [StructLayout(LayoutKind.Explicit,Size=24)] struct PropVariant { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr value; }
        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
        interface IPropertyStore {
            void GetCount(out uint count);
            void GetAt(uint index,out PropertyKey key);
            void GetValue(ref PropertyKey key,out PropVariant value);
            void SetValue(ref PropertyKey key,ref PropVariant value);
            void Commit();
        }
        [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string id);

        internal static void UseAppId() { try { SetCurrentProcessExplicitAppUserModelID(WindowsToasts.AppId); } catch(Exception) {} }
        internal static bool PointsTo(string exe) {
            var link=(IShellLinkW)new CShellLink();
            try {
                ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(PathOf,0);
                var path=new StringBuilder(32768); link.GetPath(path,path.Capacity,IntPtr.Zero,0);
                return String.Equals(path.ToString(),exe,StringComparison.OrdinalIgnoreCase);
            } catch(COMException) { return false; }
            finally { Marshal.ReleaseComObject(link); }
        }
        internal static void Create(string exe) {
            var link=(IShellLinkW)new CShellLink();
            try {
                link.SetPath(exe); link.SetWorkingDirectory(Path.GetDirectoryName(exe)); link.SetDescription("Urtzi 문서 읽기");
                var store=(IPropertyStore)link;
                var key=new PropertyKey {fmtid=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),pid=5};   // System.AppUserModel.ID
                var value=new PropVariant {vt=31,value=Marshal.StringToCoTaskMemUni(WindowsToasts.AppId)};   // VT_LPWSTR
                try { store.SetValue(ref key,ref value); store.Commit(); }
                finally { Marshal.FreeCoTaskMem(value.value); }
                Directory.CreateDirectory(Path.GetDirectoryName(PathOf));
                ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Save(PathOf,true);
            } finally { Marshal.ReleaseComObject(link); }
        }
    }

    sealed partial class Reader {
        // Self-test hook: a sink that records instead of showing anything.
        internal static IReminderSink ReminderSinkOverride;
        static Reader reminderOwner;   // one window keeps the reminders, even with several open
        static IReminderSink sink;
        DispatcherTimer reminderTimer;
        internal string ReminderProblem;

        sealed class ReminderState { public string since; public Dictionary<string,string> scheduled=new Dictionary<string,string>(); }
        static string ReminderStateFile {get{return Path.Combine(HistoryFolder,"reminders.json");}}
        static ReminderState LoadReminderState() {
            try { if(File.Exists(ReminderStateFile)) { var s=new JavaScriptSerializer().Deserialize<ReminderState>(File.ReadAllText(ReminderStateFile,Encoding.UTF8)); if(s!=null) { if(s.scheduled==null) s.scheduled=new Dictionary<string,string>(); return s; } } }
            catch(Exception) {}
            return new ReminderState();
        }
        static void SaveReminderState(ReminderState s) {
            Directory.CreateDirectory(HistoryFolder);
            string tmp=ReminderStateFile+".tmp";
            File.WriteAllText(tmp,new JavaScriptSerializer().Serialize(s),new UTF8Encoding(false));
            if(File.Exists(ReminderStateFile)) File.Replace(tmp,ReminderStateFile,null); else File.Move(tmp,ReminderStateFile);
        }
        // Short, stable ID for one reminder of one item (Windows keeps IDs short).
        static string ReminderKey(string id,string when) {
            using(var sha=SHA1.Create()) {
                var b=sha.ComputeHash(Encoding.UTF8.GetBytes(id+"|"+when));
                return "u"+BitConverter.ToString(b,0,6).Replace("-","").ToLowerInvariant();
            }
        }
        static DateTime LocalTime(string when) { return DateTime.ParseExact(when,"yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.AssumeLocal); }

        void InitReminders() {
            if(reminderOwner!=null) return;
            reminderOwner=this;
            reminderTimer=new DispatcherTimer {Interval=TimeSpan.FromSeconds(30)};
            reminderTimer.Tick+=delegate { SyncReminders(false); };
            reminderTimer.Start();
            Closed+=delegate {
                if(reminderOwner!=this) return;
                reminderTimer.Stop(); reminderOwner=null;
                var tray=sink as TrayBalloons; if(tray!=null) { tray.Dispose(); sink=null; }
            };
            SyncReminders(false);
        }

        // The sink to use; asks once (when reminders are first needed) before making the shortcut.
        IReminderSink Sink(bool needed) {
            if(ReminderSinkOverride!=null) return ReminderSinkOverride;
            if(sink!=null) return sink;
            var s=LoadSettings();
            string problem=null;
            if(s.notify!="app") {
                if(s.notify==null && !File.Exists(Shortcut.PathOf)) {
                    if(!needed) return null;
                    bool yes=MessageBox.Show(this,"일정 알림을 Windows 알림으로 받을까요?\n\nUrtzi를 닫아도 정한 시각에 Windows가 알림을 띄웁니다. "+
                        "이를 위해 시작 메뉴에 Urtzi 바로가기를 하나 만듭니다.\n\n아니요를 누르면 Urtzi가 켜져 있을 때만 알림이 옵니다.",
                        "Urtzi 알림",MessageBoxButton.YesNo,MessageBoxImage.Question)==MessageBoxResult.Yes;
                    s.notify=yes ? "windows" : "app"; SaveSettings(s);
                    if(yes) {
                        try { Shortcut.Create(System.Reflection.Assembly.GetExecutingAssembly().Location); }
                        catch(Exception e) { problem="바로가기를 만들지 못했습니다: "+e.Message; }
                    }
                }
                if(s.notify!="app" && problem==null) {
                    // A moved Urtzi.exe: point the shortcut at this copy again.
                    try { if(s.notify=="windows" && (!File.Exists(Shortcut.PathOf) || !Shortcut.PointsTo(System.Reflection.Assembly.GetExecutingAssembly().Location))) Shortcut.Create(System.Reflection.Assembly.GetExecutingAssembly().Location); } catch(Exception) {}
                    var toasts=WindowsToasts.TryCreate(out problem);
                    if(toasts!=null) { ReminderProblem=null; return sink=toasts; }
                }
            }
            ReminderProblem=problem;
            return sink=new TrayBalloons();
        }
        // Delivers reminders that are due and keeps Windows' schedule equal to the next 30 days.
        // Called on start, every 30 seconds, and after every change to the schedule.
        internal void SyncReminders(bool changed) {
            if(reminderOwner!=null && reminderOwner!=this) { reminderOwner.SyncReminders(changed); return; }
            string log;
            try { log=ReadPlan(); } catch(Exception e) { ReminderProblem="일정 기록을 읽을 수 없습니다: "+e.Message; return; }
            string now=LocalNow();
            var state=LoadReminderState();
            // Every reminder of the last 24 hours that has not been delivered yet (older ones are not news).
            string since=DateTime.Now.AddDays(-1).ToString("yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture);
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
            var due=((object[])json.DeserializeObject(engine.PlanCall("due",ToolJson(new object[]{log,now,since})))).Cast<Dictionary<string,object>>().ToList();
            var upcoming=((object[])json.DeserializeObject(engine.PlanCall("upcoming",ToolJson(new object[]{log,now,30})))).Cast<Dictionary<string,object>>().ToList();
            var target=Sink(upcoming.Count>0 || due.Count>0);
            if(target==null) { state.since=now; SaveReminderState(state); return; }
            try {
                // 1. due now: Windows already showed the scheduled ones; show the rest here.
                var shown=new List<Dictionary<string,object>>();
                foreach(var d in due) {
                    string id=(string)d["id"], when=(string)d["when"], key=ReminderKey(id,when);
                    if(!target.CanSchedule || !state.scheduled.ContainsKey(key)) shown.Add(d);
                }
                if(shown.Count==1) target.ShowNow((string)shown[0]["title"],(string)shown[0]["text"]);
                else if(shown.Count>1) target.ShowNow("일정 알림 "+shown.Count+"개",String.Join("\n",shown.Take(4).Select(x=>(string)x["text"]+" "+(string)x["title"])));
                foreach(var d in due)
                    AppendPlanEvent(new Dictionary<string,object>{{"type","plan.notified"},{"id",d["id"]},{"when",d["when"]},{"channel",target.Channel}});
                // 2. Windows' schedule = the next 30 days of confirmed items.
                if(target.CanSchedule) {
                    var want=new Dictionary<string,Dictionary<string,object>>();
                    foreach(var u in upcoming) want[ReminderKey((string)u["id"],(string)u["when"])]=u;
                    var have=new HashSet<string>(target.Scheduled());
                    foreach(var key in have.Where(k=>!want.ContainsKey(k)).ToList()) target.Remove(key);
                    var registered=new Dictionary<string,string>();
                    foreach(var pair in want) {
                        string contents=ToolJson(new object[]{pair.Value["title"],pair.Value["text"]});
                        string previous;
                        if(have.Contains(pair.Key) && state.scheduled.TryGetValue(pair.Key,out previous) && previous==contents) {
                            registered[pair.Key]=contents; continue;
                        }
                        if(have.Contains(pair.Key)) target.Remove(pair.Key);
                        DateTime at=LocalTime((string)pair.Value["when"]);
                        if(at<=DateTime.Now) continue;
                        target.Schedule(pair.Key,at,(string)pair.Value["title"],(string)pair.Value["text"]);
                        registered[pair.Key]=contents;
                    }
                    state.scheduled=registered;
                } else state.scheduled.Clear();
                state.since=now; SaveReminderState(state);
                if(target.CanSchedule) ReminderProblem=null;
            } catch(Exception e) { ReminderProblem="알림을 정리하지 못했습니다: "+e.Message; }
        }
        // After the person changes how reminders come: drop the old sink (and Windows' old schedule).
        void ResetReminderSink() {
            var old=sink; sink=null; ReminderProblem=null;
            try { if(old!=null && old.CanSchedule) foreach(var key in old.Scheduled().ToList()) old.Remove(key); } catch(Exception) {}
            var tray=old as TrayBalloons; if(tray!=null) tray.Dispose();
            try { var st=LoadReminderState(); st.scheduled.Clear(); SaveReminderState(st); } catch(Exception) {}
        }
        string NotifyNote() {
            if(ReminderSinkOverride!=null) return "알림: 시험용";
            var s=LoadSettings();
            if(ReminderProblem!=null) return "알림: "+ReminderProblem+" (Urtzi가 켜져 있을 때만 알림)";
            if(s.notify=="windows") return "알림: Windows 알림 (Urtzi를 닫아도 옴)";
            if(s.notify=="app") return "알림: Urtzi가 켜져 있을 때만";
            return "알림: 처음 확정할 때 방식을 묻습니다";
        }
    }
}
