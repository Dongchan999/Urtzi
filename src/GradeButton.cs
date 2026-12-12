using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;

namespace Urtzi {
    // "AI: 보통" on the toolbar: what the person's rules say about the open file, and a
    // menu to change it for this file or its whole folder. The rules are written as
    // absolute path patterns into the memory folder's rules.json (cli/rules.js reads them),
    // so every AI path - the chat, Claude Desktop - sees the same answer.
    sealed partial class Reader {
        Button gradeButton;
        string gradeShownFor;
        int gradeRequest;
        static readonly Dictionary<string,string> GradeNames=new Dictionary<string,string> {
            {"public","공개"},{"normal","보통"},{"sensitive","민감"},{"blocked","차단"}};
        internal string GradeText {get{return gradeButton==null ? null : Convert.ToString(gradeButton.Content);}}

        void InitGrade(DockPanel tools) {
            gradeButton=new Button {Content="AI: 보통",Visibility=Visibility.Collapsed,Margin=new Thickness(4),Padding=new Thickness(8,2,8,2),
                ToolTip="AI가 이 문서를 어떻게 다룰지: 보통은 읽을 수 있음, 민감은 읽기 전에 물음, 차단은 읽지 못함"};
            var menu=new ContextMenu();
            foreach(bool folder in new[]{false,true}) {
                var head=new MenuItem {Header=folder ? "이 폴더 전체" : "이 파일"};
                foreach(var g in new[]{"public","normal","sensitive","blocked"}) {
                    string grade=g; bool whole=folder;
                    var item=new MenuItem {Header=GradeNames[g]+(g=="normal" || g=="public" ? " — AI가 읽을 수 있음" : g=="sensitive" ? " — 읽기 전에 물음" : " — AI가 읽지 못함")};
                    item.Click+=delegate { SetGrade(grade,whole); };
                    head.Items.Add(item);
                }
                menu.Items.Add(head);
            }
            menu.Items.Add(new Separator());
            // 글자 단위: hide only parts of this file (HiddenRanges.cs); rebuilt when the menu opens.
            var hidden=new MenuItem {Header="일부만 가리기"};
            menu.Items.Add(hidden);
            hidden.Items.Add(new MenuItem {Header="…",IsEnabled=false});
            menu.Opened+=delegate { FillHiddenMenu(hidden); };
            menu.Items.Add(new Separator());
            var show=new MenuItem {Header="설정에서 모두 보기"};
            show.Click+=delegate { GoSettings(); };
            menu.Items.Add(show);
            gradeButton.Click+=delegate { menu.PlacementTarget=gradeButton; menu.Placement=PlacementMode.Bottom; menu.IsOpen=true; };
            DockPanel.SetDock(gradeButton,Dock.Right); tools.Children.Add(gradeButton);
        }

        // Grade of a file under the person's rules, or null with the reason. No rules file:
        // "normal". A rules file that cannot be checked: null, and nothing is sent.
        internal static string GradeFor(string file,out string problem) {
            problem=null;
            var s=LoadSettings();
            string rules=Path.Combine(s.memory,"rules.json");
            if(!File.Exists(rules)) return "normal";
            if(!File.Exists(McpExecutable) || !File.Exists(Path.Combine(AppFolder,"mcp","chakra-host.js"))) { problem="규칙 파일이 있지만 mcp 폴더가 없어 공개 범위를 확인할 수 없습니다."; return null; }
            try {
                using(var p=Process.Start(new ProcessStartInfo(McpExecutable,McpArgs("--attach-grade")) {UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8})) {
                    var bytes=new UTF8Encoding(false).GetBytes(new JavaScriptSerializer().Serialize(new Dictionary<string,object>{{"file",file},{"memory",s.memory}}));
                    p.StandardInput.BaseStream.Write(bytes,0,bytes.Length); p.StandardInput.Close();
                    var read=p.StandardOutput.ReadToEndAsync();
                    if(!read.Wait(5000)) { try { p.Kill(); } catch(InvalidOperationException) {} problem="공개 범위 확인 시간이 지났습니다."; return null; }
                    string grade=read.Result.Trim();
                    if(!p.WaitForExit(5000)) { try { p.Kill(); } catch(InvalidOperationException) {} }
                    if(p.ExitCode==0 && GradeNames.ContainsKey(grade)) return grade;
                }
            } catch(Exception e) { problem="공개 범위를 확인하지 못했습니다: "+e.Message; return null; }
            problem="규칙 파일을 읽지 못했습니다. 설정의 AI 권한과 공개 범위를 확인하세요."; return null;
        }

        // Called whenever the view changes (from UpdateEditButton); asks again only for a new file.
        async void RefreshGrade(bool force=false) {
            if(gradeButton==null) return;
            string file=currentPath;
            if(file==null || onStart || onSettings || boardLog!=null) { gradeButton.Visibility=Visibility.Collapsed; gradeShownFor=null; return; }
            gradeButton.Visibility=Visibility.Visible;
            if(!force && String.Equals(file,gradeShownFor,StringComparison.OrdinalIgnoreCase)) return;
            gradeShownFor=file; int request=++gradeRequest;
            gradeButton.Content="AI: …";
            string problem=null;
            string grade=await Task.Run(()=>GradeFor(file,out problem));
            if(request!=gradeRequest) return;
            gradeButton.Content="AI: "+(grade==null ? "확인 불가" : GradeNames[grade]);
            gradeButton.ToolTip=grade==null ? problem : "AI가 이 문서를 어떻게 다룰지 · 눌러서 바꾸기 · 선택한 글만 가릴 수도 있음";
            RefreshHidden(true);
        }

        internal void SetGrade(string grade,bool folder) {
            if(currentPath==null || !GradeNames.ContainsKey(grade)) return;
            string target=folder ? Path.GetDirectoryName(currentPath) : currentPath;
            string pattern=target.Replace('\\','/').TrimEnd('/')+(folder ? "/" : "");
            if(grade=="blocked" && !Ask((folder ? "이 폴더 전체를" : "이 파일을")+" 차단할까요?\n\n대화창 AI와 Claude Desktop 모두 읽지 못하게 됩니다.\n"+target)) return;
            try {
                var s=LoadSettings(); string file;
                var rules=EnsureRules(s,out file);
                var kept=((rules.ContainsKey("grades") ? rules["grades"] as object[] : null) ?? new object[0])
                    .Where(g=>{var d=g as Dictionary<string,object>; return d==null || !String.Equals(d.ContainsKey("path") ? d["path"] as string : null,pattern,StringComparison.OrdinalIgnoreCase);}).ToList();
                kept.Add(new Dictionary<string,object> {{"path",pattern},{"grade",grade}});
                rules["grades"]=kept.ToArray();
                SaveJson(file,rules,false);
                status.Text=(folder ? "이 폴더" : "이 파일")+"의 공개 범위를 "+GradeNames[grade]+"(으)로 정했습니다.";
            } catch(Exception e) { status.Text="공개 범위를 바꾸지 못했습니다: "+e.Message; return; }
            RefreshGrade(true);
        }
    }
}
