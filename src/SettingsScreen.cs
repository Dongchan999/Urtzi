using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace Urtzi {
    // Stored on this PC next to the reading history.
    public sealed class UrtziSettingsData {
        public string documents, memory, openaiModel, anthropicModel, geminiModel, chatProvider;
        // Ollama on this PC (src/LocalAi.cs): its address (empty: http://localhost:11434) and model.
        public string localUrl, localModel;
        // An OpenAI-compatible server on this PC (LM Studio, llama-server): address (empty: http://localhost:1234) and model.
        public string serverUrl, serverModel;
        // Context length (tokens) and characters sent, for Ollama and the server; 0: the default (chars follow the context).
        public int localContext, localChars, serverContext, serverChars;
        // Reminders: "windows" (Windows notifications, also when Urtzi is closed), "app" (only while Urtzi runs), null (not asked yet).
        public string notify;
        // A font file the person chose (FontChoice.cs) and its face in a collection; null = Windows' fonts.
        public string font; public int fontIndex;
        // Documents pinned at the top of the left pane's list.
        public List<string> pinned;
        // Experimental features the person turned off (the document map).
        public bool mapOff;
        // TXT autosave while editing (EditMode.cs), on unless turned off.
        public bool autoSaveOff;
        // True when memory is the default folder (Documents\Urtzi); not saved, so the default can move.
        [ScriptIgnore] public bool memoryIsDefault;
        internal UrtziSettingsData CloneForStorage() { return (UrtziSettingsData)MemberwiseClone(); }
    }

    // Settings: folders, the Claude Desktop connection, rules and leases, and an API key
    // slot. The page is drawn by engine/settings-page.js; its urtzi: links work only here.
    // Every change that gives an agent more reach asks the person first.
    sealed partial class Reader {
        const string SettingsToken="urtzi:settings";
        bool onSettings;
        internal bool OnSettingsScreen {get{return onSettings;}}
        // Self-test hooks: a fake Claude config path and node, and answers for dialogs.
        internal static string ClaudeConfigOverride, NodeOverride;
        internal Func<string,string> PickFolder;
        internal Func<string> AskKey;
        static readonly byte[] KeyEntropy=Encoding.UTF8.GetBytes("Urtzi API key v1");

        static string SettingsFile {get{return Path.Combine(HistoryFolder,"settings.json");}}
        static string KeyFile {get{return Path.Combine(HistoryFolder,"ai-key.dat");}}
        // The AI connection is Urtzi.exe itself in --mcp mode (src/McpHost.cs); no Node.js.
        static string McpExecutable {get{return NodeOverride ?? System.Reflection.Assembly.GetExecutingAssembly().Location;}}
        internal static string McpArgs(string rest) { return NodeOverride!=null ? rest : ("--mcp "+rest).TrimEnd(); }
        static string McpScript {get{return Path.Combine(AppFolder,"mcp","urtzi-mcp.js");}}

        internal static UrtziSettingsData LoadSettings() {
            try {
                if(File.Exists(SettingsFile)) {
                    var s=new JavaScriptSerializer().Deserialize<UrtziSettingsData>(File.ReadAllText(SettingsFile,Encoding.UTF8));
                    if(s!=null) return WithDefaults(s);
                }
            } catch(IOException) {} catch(UnauthorizedAccessException) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            return WithDefaults(new UrtziSettingsData());
        }
        // Nothing has to be chosen before Urtzi is useful: memory lives in Documents\Urtzi
        // until the person picks another folder. The documents folder is asked for only
        // when Claude Desktop is connected, because only that needs a reading boundary.
        internal static string DefaultMemoryOverride;
        internal static string DefaultMemory {get{return DefaultMemoryOverride ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"Urtzi");}}
        static UrtziSettingsData WithDefaults(UrtziSettingsData s) {
            if(String.IsNullOrEmpty(s.memory)) { s.memory=DefaultMemory; s.memoryIsDefault=true; }
            return s;
        }
        internal static void SaveSettings(UrtziSettingsData s) {
            Directory.CreateDirectory(HistoryFolder);
            var serializer=new JavaScriptSerializer();
            var stored=s;
            if(s.memoryIsDefault) {
                stored=s.CloneForStorage();
                stored.memory=null;
            }
            File.WriteAllText(SettingsFile,serializer.Serialize(stored),new UTF8Encoding(false));
        }
        // The rules file, created on first need with requireLease:false: proposals are always
        // allowed, because a proposed note changes nothing until the person accepts it.
        static Dictionary<string,object> EnsureRules(UrtziSettingsData s,out string file) {
            file=RulesFile(s);
            var rules=ReadJsonObject(file);
            if(rules!=null) {
                if((Get(rules,"schema") as string)!="urtzi.rules/1") throw new InvalidDataException("규칙 파일 형식이 아닙니다: "+file);
                return rules;
            }
            Directory.CreateDirectory(s.memory);
            return new Dictionary<string,object> {{"schema","urtzi.rules/1"},{"root",s.memory},{"default","normal"},
                {"requireLease",false},{"grades",new object[0]},{"leases",new object[0]}};
        }

        void InitSettings(DockPanel tools) {
            var button=settingsButton=new Button {Content="설정",ToolTip="AI 연결, 폴더, 권한",Margin=new Thickness(6,6,0,6),Padding=new Thickness(10,2,10,2)};
            button.Click+=delegate { GoSettings(); };
            DockPanel.SetDock(button,Dock.Right); tools.Children.Add(button);
        }
        internal void GoSettings() { if(onSettings || !LeaveEditor(true)) return; Record(); ShowSettings(); }
        internal void ShowSettings() {
            bool again=onSettings; double y=view.Scroll;
            openRequest++; CancelExtraction(); SaveReading();
            historyKey=null; currentPath=null; shownResource=null; boardLog=null; position=new ReadingPosition();
            ShowSurface(false,false); SetScale(1);
            view.OpenSettings(SettingsJson()); onStart=false; onSettings=true; onPlan=false;
            if(again) view.SetScroll(y);
            label.Text="설정"; Title="설정 · Urtzi";
            currentTextBytes=null; currentName=null; encodingButton.Visibility=Visibility.Collapsed;
            if(!again) status.Text="AI가 할 수 있는 일은 이 화면에서 사람이 정합니다　·　Alt+← 뒤로";
            view.SetFocusCue(false); view.Focus(); UpdateEditButton(); RefreshPanes();
        }

        // ------------------------------------------------------------ what the page shows
        internal string SettingsJson() {
            var s=LoadSettings();
            string node=McpExecutable;
            bool claudeFound; string config=ClaudeConfigPath(out claudeFound);
            var claude=new Dictionary<string,object> {{"config",config},{"found",claudeFound},{"connected",false}};
            try {
                var root=ReadJsonObject(config);
                var servers=root==null ? null : Get(root,"mcpServers") as Dictionary<string,object>;
                if(servers!=null) {
                    object mine;
                    if(servers.TryGetValue("urtzi",out mine)) {
                        claude["connected"]=true;
                        var want=DesiredServer(s,node);
                        claude["matches"]=want!=null && new JavaScriptSerializer().Serialize(mine)==new JavaScriptSerializer().Serialize(want);
                    }
                    int other=servers.Keys.Count(k=>k!="urtzi");
                    if(other>0) claude["other"]=other;
                }
            } catch(Exception e) { claude["error"]=e.Message; }
            var data=new Dictionary<string,object> {
                {"version",Version},{"now",DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",CultureInfo.InvariantCulture)},
                {"documents",s.documents},{"memory",s.memory},{"memoryDefault",s.memoryIsDefault},{"notify",s.notify},{"map",!s.mapOff},{"autosave",!s.autoSaveOff},{"font",FontInfo(s)},{"chrome",ChromeInfo()},
                {"mcp",new Dictionary<string,object>{{"script",McpScript},{"exists",File.Exists(McpScript)}}},
                {"serverReady",File.Exists(McpExecutable)},
                {"claude",claude},
                {"rules",RulesSummary(s)},
                {"key",KeySummary()},{"geminiKey",File.Exists(ProviderKey("Gemini"))},{"openaiKey",File.Exists(ProviderKey("OpenAI"))},{"anthropicKey",File.Exists(ProviderKey("Anthropic"))},{"localUrl",LocalUrl(s)},{"localOnPc",OnThisPc(LocalUrl(s))},{"localCheck",LocalCheck},{"localCheckOk",LocalCheckOk},
                {"serverUrl",ServerUrl(s)},{"serverCheck",ServerCheck},{"serverCheckOk",ServerCheckOk},{"localLimits",LimitsInfo(LocalProvider,s)},{"serverLimits",LimitsInfo(ServerProvider,s)},
                {"board",new Dictionary<string,object>{{"exists",s.memory!=null && File.Exists(Path.Combine(s.memory,"log.jsonl"))}}}};
            return new JavaScriptSerializer().Serialize(data);
        }

        static string ClaudeConfigPath(out bool found) {
            if(ClaudeConfigOverride!=null) { found=Directory.Exists(Path.GetDirectoryName(ClaudeConfigOverride)); return ClaudeConfigOverride; }
            string roaming=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"Claude");
            if(Directory.Exists(roaming)) { found=true; return Path.Combine(roaming,"claude_desktop_config.json"); }
            try {
                string packages=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Packages");
                if(Directory.Exists(packages)) foreach(var dir in Directory.GetDirectories(packages,"Claude_*")) {
                    string p=Path.Combine(dir,"LocalCache","Roaming","Claude");
                    if(Directory.Exists(p)) { found=true; return Path.Combine(p,"claude_desktop_config.json"); }
                }
            } catch(IOException) {} catch(UnauthorizedAccessException) {}
            found=false; return Path.Combine(roaming,"claude_desktop_config.json");
        }
        internal static Dictionary<string,object> DesiredServer(UrtziSettingsData s,string node) {
            if((NodeOverride==null && !File.Exists(node)) || String.IsNullOrEmpty(s.documents)) return null;
            var args=new List<object>();
            if(NodeOverride==null) args.Add("--mcp");
            args.Add("--root"); args.Add(s.documents);
            if(!String.IsNullOrEmpty(s.memory)) { args.Add("--memory"); args.Add(s.memory); }
            if(!String.IsNullOrEmpty(s.font)) { args.Add("--font"); args.Add(s.font+(s.fontIndex>0 ? "#"+s.fontIndex : "")); }
            return new Dictionary<string,object> {{"command",node},{"args",args.ToArray()}};
        }

        // ------------------------------------------------------------ JSON files
        static object Get(Dictionary<string,object> map,string key) { object v; return map!=null && map.TryGetValue(key,out v) ? v : null; }
        // Missing file: null. A file that is not a JSON object throws, and is never overwritten.
        static Dictionary<string,object> ReadJsonObject(string file) {
            if(!File.Exists(file)) return null;
            string text=File.ReadAllText(file,Encoding.UTF8);
            if(text.Trim().Length==0) return new Dictionary<string,object>();
            var value=new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string,object>;
            if(value==null) throw new InvalidDataException("JSON 객체가 아닙니다: "+file);
            return value;
        }
        // Indented JSON, so a person can still read and edit the file afterwards.
        static void WriteJson(StringBuilder b,object v,int depth) {
            var js=new JavaScriptSerializer();
            string pad=new string(' ',2*(depth+1)), end=new string(' ',2*depth);
            var map=v as IDictionary<string,object>;
            if(map!=null) {
                if(map.Count==0) { b.Append("{}"); return; }
                b.Append("{\n"); int i=0;
                foreach(var pair in map) {
                    b.Append(pad).Append(js.Serialize(pair.Key)).Append(": "); WriteJson(b,pair.Value,depth+1);
                    b.Append(++i<map.Count ? ",\n" : "\n");
                }
                b.Append(end).Append('}'); return;
            }
            var list=v as IEnumerable;
            if(list!=null && !(v is string)) {
                var items=list.Cast<object>().ToList();
                if(items.Count==0) { b.Append("[]"); return; }
                b.Append("[\n");
                for(int i=0;i<items.Count;i++) { b.Append(pad); WriteJson(b,items[i],depth+1); b.Append(i+1<items.Count ? ",\n" : "\n"); }
                b.Append(end).Append(']'); return;
            }
            b.Append(js.Serialize(v));
        }
        static void SaveJson(string file,Dictionary<string,object> value,bool backup) {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            if(backup && File.Exists(file)) File.Copy(file,file+".urtzi-backup-"+DateTime.Now.ToString("yyyyMMdd-HHmmss",CultureInfo.InvariantCulture),true);
            var b=new StringBuilder(); WriteJson(b,value,0); b.Append('\n');
            string tmp=file+".tmp";
            File.WriteAllText(tmp,b.ToString(),new UTF8Encoding(false));
            if(File.Exists(file)) { try { File.Replace(tmp,file,null); } catch(IOException) { File.Copy(tmp,file,true); File.Delete(tmp); } }
            else File.Move(tmp,file);
        }

        // ------------------------------------------------------------ rules (cli/rules.js format)
        static string RulesFile(UrtziSettingsData s) { return String.IsNullOrEmpty(s.memory) ? null : Path.Combine(s.memory,"rules.json"); }
        static DateTime? Until(object value) {
            DateTime t;
            if(value is string && DateTime.TryParse((string)value,CultureInfo.InvariantCulture,DateTimeStyles.AdjustToUniversal|DateTimeStyles.AssumeUniversal,out t)) return t;
            return null;
        }
        static Dictionary<string,object> RulesSummary(UrtziSettingsData s) {
            var o=new Dictionary<string,object>();
            string file=RulesFile(s);
            o["file"]=file; o["exists"]=file!=null && File.Exists(file);
            if(!(bool)o["exists"]) return o;
            try {
                var r=ReadJsonObject(file);
                if(r==null || (Get(r,"schema") as string)!="urtzi.rules/1") throw new InvalidDataException("urtzi.rules/1 형식이 아닙니다");
                o["default"]=Get(r,"default") ?? "normal";
                o["requireLease"]=!(Get(r,"requireLease") is bool) || (bool)Get(r,"requireLease");
                o["grades"]=Get(r,"grades") ?? new object[0];
                var live=new List<object>();
                var leases=Get(r,"leases") as object[];
                if(leases!=null) foreach(var item in leases) {
                    var l=item as Dictionary<string,object>; var until=l==null ? null : Until(Get(l,"until"));
                    if(until.HasValue && until.Value>DateTime.UtcNow) live.Add(l);
                }
                o["leases"]=live;
            } catch(Exception e) { o["error"]=e.Message; }
            return o;
        }

        // ------------------------------------------------------------ API key (DPAPI, this Windows user)
        static Dictionary<string,object> KeySummary() {
            var o=new Dictionary<string,object> {{"saved",false}};
            try {
                if(!File.Exists(KeyFile)) return o;
                string key=Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(KeyFile),KeyEntropy,DataProtectionScope.CurrentUser));
                o["saved"]=true;
                o["provider"]=key.StartsWith("sk-ant-",StringComparison.Ordinal) ? "Anthropic" : "API";
                o["hint"]=key.Length>8 ? "(…"+key.Substring(key.Length-4)+")" : "";
            } catch(CryptographicException) { o["saved"]=false; o["hint"]="저장된 키를 이 사용자 계정으로 풀 수 없습니다"; }
              catch(IOException) {} catch(UnauthorizedAccessException) {}
            return o;
        }
        string AskForKey(string provider="API") {
            if(AskKey!=null) return AskKey();
            var dialog=new Window {Title=provider+" 키 넣기",Width=480,SizeToContent=SizeToContent.Height,ResizeMode=ResizeMode.NoResize,
                WindowStartupLocation=WindowStartupLocation.CenterOwner,Owner=this,FontFamily=FontFamily,ShowInTaskbar=false};
            var panel=new StackPanel {Margin=new Thickness(16)};
            panel.Children.Add(new TextBlock {Text="키는 Windows 사용자 계정으로 암호화해 저장합니다. 질문을 전송하면 선택한 공급자의 API 인증에 사용합니다.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,10)});
            var box=new PasswordBox {Margin=new Thickness(0,0,0,12),Padding=new Thickness(4)};
            panel.Children.Add(box);
            var row=new StackPanel {Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
            var ok=new Button {Content="저장",IsDefault=true,Padding=new Thickness(14,3,14,3),Margin=new Thickness(0,0,8,0)};
            var cancel=new Button {Content="취소",IsCancel=true,Padding=new Thickness(14,3,14,3)};
            ok.Click+=delegate { dialog.DialogResult=true; };
            row.Children.Add(ok); row.Children.Add(cancel); panel.Children.Add(row);
            dialog.Content=panel; dialog.Loaded+=delegate { box.Focus(); };
            return dialog.ShowDialog()==true ? box.Password : null;
        }

        // Asked at the moment Claude Desktop needs a reading boundary, not before.
        bool AskDocuments(UrtziSettingsData s) {
            string chosen=ChooseFolder("documents",null);
            if(String.IsNullOrEmpty(chosen)) { status.Text="Claude Desktop이 읽을 문서 폴더를 골라야 연결할 수 있습니다."; return false; }
            s.documents=Path.GetFullPath(chosen); SaveSettings(s); return true;
        }
        bool Ask(string message) {
            return Confirm!=null ? Confirm(message) :
                MessageBox.Show(this,message,"Urtzi 설정",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
        }
        string ChooseFolder(string which,string current) {
            if(PickFolder!=null) return PickFolder(which);
            using(var dialog=new System.Windows.Forms.FolderBrowserDialog()) {
                dialog.Description=which=="documents" ? "AI가 읽을 수 있는 문서 폴더를 고르세요" : "기억과 규칙을 둘 메모리 폴더를 고르세요";
                dialog.ShowNewFolderButton=true;
                if(!String.IsNullOrEmpty(current) && Directory.Exists(current)) dialog.SelectedPath=current;
                return dialog.ShowDialog()==System.Windows.Forms.DialogResult.OK ? dialog.SelectedPath : null;
            }
        }

        // ------------------------------------------------------------ links on the settings page
        void SettingsLink(string action,Dictionary<string,string> args) {
            var s=LoadSettings();
            string value;
            try {
                switch(action) {
                    case "home": GoHome(); return;
                    case "pick-folder": {
                        args.TryGetValue("which",out value);
                        if(value!="documents" && value!="memory") return;
                        string chosen=ChooseFolder(value,value=="documents" ? s.documents : s.memory);
                        if(String.IsNullOrEmpty(chosen)) return;
                        chosen=Path.GetFullPath(chosen);
                        if(value=="documents") s.documents=chosen; else { s.memory=chosen; s.memoryIsDefault=false; }
                        SaveSettings(s);
                        status.Text=(value=="documents" ? "문서 폴더" : "메모리 폴더")+"를 정했습니다. AI 연결에 반영하려면 다시 연결하세요.";
                        break;
                    }
                    case "show-folder": {
                        args.TryGetValue("which",out value);
                        string folder=value=="documents" ? s.documents : value=="memory" ? s.memory : null;
                        if(folder!=null && Directory.Exists(folder)) Process.Start(new ProcessStartInfo("explorer.exe","\""+folder+"\"") {UseShellExecute=false});
                        return;
                    }
                    case "open-board": {
                        string log=s.memory==null ? null : Path.Combine(s.memory,"log.jsonl");
                        if(log!=null && File.Exists(log)) ReadFile(log); else status.Text="메모리 폴더에 아직 기록(log.jsonl)이 없습니다.";
                        return;
                    }
                    case "connect-claude": {
                        if(String.IsNullOrEmpty(s.documents) && !AskDocuments(s)) return;
                        string node=McpExecutable;
                        var want=DesiredServer(s,node);
                        if(want==null || !File.Exists(McpScript)) { status.Text="문서 폴더와 Urtzi MCP 배포 파일을 확인하세요."; return; }
                        bool found; string config=ClaudeConfigPath(out found);
                        if(!found) { status.Text="Claude Desktop 설정 폴더를 찾지 못했습니다. \"설정 내용 복사\"로 직접 붙여 넣으세요."; return; }
                        var root=ReadJsonObject(config) ?? new Dictionary<string,object>();
                        string message="Claude Desktop에 Urtzi를 연결할까요?\n\n"+
                            "AI가 읽을 수 있는 폴더: "+s.documents+"\n"+
                            (s.memory!=null ? "기억과 규칙: "+s.memory+"\n" : "메모리: 없음 (메모 제안 기능 꺼짐)\n")+
                            "\n설정 파일의 urtzi 항목만 바꾸고, 바꾸기 전에 원래 파일을 백업합니다.\n"+config;
                        if(!Ask(message)) return;
                        var servers=Get(root,"mcpServers") as Dictionary<string,object>;
                        if(servers==null) { servers=new Dictionary<string,object>(); root["mcpServers"]=servers; }
                        servers["urtzi"]=want;
                        SaveJson(config,root,true);
                        status.Text="연결했습니다. Claude Desktop을 트레이에서도 완전히 끈 뒤 다시 켜세요.";
                        break;
                    }
                    case "disconnect-claude": {
                        bool found; string config=ClaudeConfigPath(out found);
                        var root=ReadJsonObject(config);
                        var servers=root==null ? null : Get(root,"mcpServers") as Dictionary<string,object>;
                        if(servers==null || !servers.ContainsKey("urtzi")) { status.Text="연결되어 있지 않습니다."; break; }
                        if(!Ask("Claude Desktop에서 Urtzi 연결을 해제할까요?\n설정 파일의 urtzi 항목만 지우고, 원래 파일을 백업합니다.")) return;
                        servers.Remove("urtzi");
                        SaveJson(config,root,true);
                        status.Text="연결을 해제했습니다. Claude Desktop을 다시 켜면 적용됩니다.";
                        break;
                    }
                    case "copy-config": {
                        if(String.IsNullOrEmpty(s.documents) && !AskDocuments(s)) return;
                        var want=DesiredServer(s,McpExecutable);
                        if(want==null) { status.Text="문서 폴더와 MCP 실행 파일을 확인하세요."; return; }
                        var b=new StringBuilder();
                        WriteJson(b,new Dictionary<string,object>{{"mcpServers",new Dictionary<string,object>{{"urtzi",want}}}},0);
                        try { Clipboard.SetText(b.ToString()); status.Text="설정 내용을 복사했습니다. claude_desktop_config.json의 mcpServers에 붙여 넣으세요."; }
                        catch(System.Runtime.InteropServices.COMException) { status.Text="클립보드를 쓸 수 없습니다. 잠시 뒤 다시 누르세요."; }
                        return;
                    }
                    case "rules-init": {
                        string file=RulesFile(s);
                        if(file==null) return;
                        if(File.Exists(file)) { status.Text="규칙 파일이 이미 있습니다."; break; }
                        string made; SaveJson(file,EnsureRules(s,out made),false);
                        status.Text="규칙 파일을 만들었습니다.";
                        break;
                    }
                    case "plan": Record(); planCands=null; planCandFile=null; ShowPlan(); return;
                    case "chrome-on": case "chrome-off": case "chrome-folder": case "chrome-saved": {
                        string said=ChromeAction(action);
                        if(said==null) return;
                        ShowSettings(); status.Text=said; return;
                    }
                    case "font-pick": case "font-face": case "font-reset": {
                        string said=FontAction(action,args,s);
                        if(said==null) return;
                        status.Text=said;
                        ShowSettings(); status.Text=said; return;
                    }
                    case "notify": {
                        string mode; args.TryGetValue("mode",out mode);
                        if(mode=="windows") {
                            if(!Ask("일정 알림을 Windows 알림으로 받을까요?\n시작 메뉴에 Urtzi 바로가기를 하나 만듭니다. Urtzi를 닫아도 정한 시각에 Windows가 알림을 띄웁니다.")) return;
                            try { if(ReminderSinkOverride==null) Shortcut.Create(System.Reflection.Assembly.GetExecutingAssembly().Location); }
                            catch(Exception e) { status.Text="바로가기를 만들지 못했습니다: "+e.Message; return; }
                            s.notify="windows";
                        } else if(mode=="app") s.notify="app";
                        else return;
                        SaveSettings(s); ResetReminderSink(); SyncReminders(true);
                        status.Text=s.notify=="windows" ? "Windows 알림을 씁니다." : "Urtzi가 켜져 있을 때만 알립니다.";
                        break;
                    }
                    case "local-url": {
                        string url=AskText("Ollama 주소","Ollama가 듣는 주소입니다. 이 PC면 "+DefaultLocalUrl+" 그대로 두세요. 다른 컴퓨터의 주소로 바꾸면 문서가 그 컴퓨터로 가므로, 민감한 문서는 보내기 전에 묻습니다.",LocalUrl(s));
                        if(url==null) return;
                        string ok=CheckLocalUrl(url);
                        if(ok==null) { status.Text="주소 형식을 확인하세요 (예: "+DefaultLocalUrl+")."; return; }
                        s.localUrl=ok==DefaultLocalUrl ? null : ok; SaveSettings(s);
                        status.Text="Ollama 주소: "+ok+(OnThisPc(ok) ? " (이 PC)" : " (다른 컴퓨터 · 민감한 문서는 보내기 전에 묻습니다)");
                        break;
                    }
                    case "local-check": {
                        CheckLocal();
                        return;
                    }
                    case "server-url": {
                        string url=AskText("로컬 서버 주소","LM Studio·llama.cpp 서버 같은 OpenAI 호환 서버의 주소입니다. LM Studio는 "+DefaultServerUrl+", llama-server는 보통 http://localhost:8080 입니다. 이 PC(localhost, 127.0.0.1)의 주소만 받습니다.",ServerUrl(s));
                        if(url==null) return;
                        string ok=CheckServerUrl(url);
                        if(ok==null) { status.Text=CheckLocalUrl(url)!=null ? "로컬 서버는 이 PC의 주소만 씁니다 (예: "+DefaultServerUrl+"). 다른 컴퓨터의 AI는 Ollama 주소로 쓰세요." : "주소 형식을 확인하세요 (예: "+DefaultServerUrl+")."; return; }
                        s.serverUrl=ok==DefaultServerUrl ? null : ok; ServerCheck=null; SaveSettings(s);
                        status.Text="로컬 서버 주소: "+ok+" (이 PC)";
                        break;
                    }
                    case "server-check": {
                        CheckLocal(ServerProvider);
                        return;
                    }
                    case "local-limits": {
                        args.TryGetValue("p",out value);
                        if(value!="ollama" && value!="server") return;
                        string said=AskLimits(value=="server" ? ServerProvider : LocalProvider,s);
                        if(said==null) return;
                        ShowSettings(); status.Text=said; return;
                    }
                    case "map": {
                        args.TryGetValue("on",out value);
                        s.mapOff=value!="1"; SaveSettings(s);
                        if(mapButton!=null) mapButton.Visibility=s.mapOff ? Visibility.Collapsed : Visibility.Visible;
                        if(s.mapOff && MapView!=null) MapView.Close();
                        status.Text=s.mapOff ? "문서 지도를 껐습니다." : "문서 지도를 켰습니다. 문서를 연 뒤 AI 칸의 \"지도\"나 Ctrl+Shift+M.";
                        break;
                    }
                    case "autosave": {
                        args.TryGetValue("on",out value);
                        s.autoSaveOff=value!="1"; SaveSettings(s); autoSaveOn=!s.autoSaveOff;
                        status.Text=s.autoSaveOff ? "TXT 자동 저장을 껐습니다. 편집한 글은 Ctrl+S로 저장합니다." : "TXT 자동 저장을 켰습니다.";
                        break;
                    }
                    case "propose-mode": {
                        args.TryGetValue("mode",out value);
                        if(value!="lease" && value!="always") return;
                        string file; var rules=EnsureRules(s,out file);
                        if(value=="lease" && !Ask("Claude Desktop의 메모 제안을 허락한 시간에만 받을까요?\n바꾼 뒤에는 \"2시간 허락\" 같은 버튼을 눌러야 제안이 들어옵니다.")) return;
                        rules["requireLease"]=value=="lease";
                        SaveJson(file,rules,false);
                        status.Text=value=="lease" ? "이제 허락한 시간에만 메모 제안을 받습니다." : "이제 메모 제안을 항상 받습니다. 확정은 연구 보드에서 합니다.";
                        break;
                    }
                    case "ungrade": {
                        if(!args.TryGetValue("path",out value)) return;
                        string file; var rules=EnsureRules(s,out file);
                        var grades=((Get(rules,"grades") as object[]) ?? new object[0]).Where(g=>{var d=g as Dictionary<string,object>; return d==null || (Get(d,"path") as string)!=value;}).ToArray();
                        rules["grades"]=grades; SaveJson(file,rules,false);
                        status.Text="공개 범위 규칙을 지웠습니다: "+value;
                        break;
                    }
                    case "grant": {
                        int hours; string grantAction;
                        if(!args.TryGetValue("action",out grantAction)) grantAction="memory.propose";
                        if(grantAction!="memory.propose" && grantAction!="web.fetch") return;
                        if(!args.TryGetValue("hours",out value) || !Int32.TryParse(value,NumberStyles.None,CultureInfo.InvariantCulture,out hours) || hours<1 || hours>24) return;
                        string file; var rules=EnsureRules(s,out file);
                        bool web=grantAction=="web.fetch";
                        if(!Ask(web ? "Claude Desktop에게 "+hours+"시간 동안 웹 페이지 읽기를 허락할까요?\n모든 사이트의 정적 HTML만 받고, 민감 자료를 읽은 세션은 웹으로 나가지 못합니다." :
                            "AI에게 "+hours+"시간 동안 메모 제안 권한을 줄까요?\n제안한 메모는 연구 보드에서 사람이 확정해야 기억이 됩니다.")) return;
                        var leases=((Get(rules,"leases") as object[]) ?? new object[0]).ToList();
                        int next=1;
                        foreach(var item in leases) {
                            var l=item as Dictionary<string,object>; int n;
                            string id=l==null ? null : Get(l,"id") as string;
                            if(id!=null && id.Length>1 && Int32.TryParse(id.Substring(1),NumberStyles.None,CultureInfo.InvariantCulture,out n) && n>=next) next=n+1;
                        }
                        var now=DateTime.UtcNow;
                        leases.Add(new Dictionary<string,object> {{"id","l"+next},{"action",grantAction},
                            {"until",now.AddHours(hours).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",CultureInfo.InvariantCulture)},
                            {"cleanOnly",false},{"granted",now.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",CultureInfo.InvariantCulture)},{"note","설정 화면에서 허락"}});
                        rules["leases"]=leases.ToArray();
                        SaveJson(file,rules,false);
                        status.Text=(web ? "웹 읽기를 " : "메모 제안을 ")+hours+"시간 동안 허락했습니다. 언제든 거둘 수 있습니다.";
                        break;
                    }
                    case "revoke-all": {
                        string file=RulesFile(s);
                        var rules=file==null ? null : ReadJsonObject(file);
                        if(rules==null) return;
                        string only; args.TryGetValue("action",out only);
                        rules["leases"]=only==null ? new object[0] : ((Get(rules,"leases") as object[]) ?? new object[0])
                            .Where(l=>{var d=l as Dictionary<string,object>; return d==null || (Get(d,"action") as string)!=only;}).ToArray();
                        SaveJson(file,rules,false);
                        status.Text="모든 권한을 거뒀습니다. AI의 다음 요청부터 적용됩니다.";
                        break;
                    }
                    case "probe-mcp": ProbeDesktopServer(); return;
                    case "provider-key":
                    case "provider-clear":
                    case "assign-key": {
                        string provider;
                        if(!args.TryGetValue("provider",out provider) || (provider!="OpenAI" && provider!="Anthropic" && provider!="Gemini")) return;
                        string dest=ProviderKey(provider);
                        if(action=="provider-clear") {
                            if(Ask(provider+" 키를 지울까요?")) File.Delete(dest);
                        } else if(action=="assign-key") {
                            if(!File.Exists(KeyFile) || !Ask("기존 키를 "+provider+"에 지정할까요? 이 공급자의 기존 키를 대체합니다.")) return;
                            SaveSecret(dest,ReadSecret(KeyFile)); File.Delete(KeyFile);
                        } else {
                            string secret=AskForKey(provider);
                            if(String.IsNullOrWhiteSpace(secret)) return;
                            SaveSecret(dest,secret.Trim());
                        }
                        break;
                    }
                    case "api-key": {
                        string key=AskForKey();
                        if(key==null) return;
                        key=key.Trim();
                        if(key.Length<8) { status.Text="키가 너무 짧습니다."; return; }
                        Directory.CreateDirectory(HistoryFolder);
                        File.WriteAllBytes(KeyFile,ProtectedData.Protect(Encoding.UTF8.GetBytes(key),KeyEntropy,DataProtectionScope.CurrentUser));
                        status.Text="키를 암호화해 이 PC에 저장했습니다.";
                        break;
                    }
                    case "api-key-clear":
                        if(!File.Exists(KeyFile) || !Ask("저장한 API 키를 지울까요?")) return;
                        File.Delete(KeyFile); status.Text="API 키를 지웠습니다.";
                        break;
                    default: status.Text="알 수 없는 설정 링크입니다: "+action; return;
                }
            } catch(Exception e) { status.Text="설정을 바꾸지 못했습니다: "+e.Message; return; }
            ShowSettings();
        }
    }
}
