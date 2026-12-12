using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;

namespace Urtzi {
    // The top bar: one look for every button, and the 단축키 button (F1) that lists the keys.
    sealed partial class Reader {
        Button keysButton;
        Popup keysPopup;
        internal static readonly string[][] Shortcuts={
            new[]{"Ctrl+O","문서 열기 (창에 끌어다 놓아도 됨)"},
            new[]{"Ctrl+F","본문 찾기 · Enter/F3 다음 · Shift+Enter 이전"},
            new[]{"Ctrl+휠 · Ctrl+0","확대·축소 · 100%로"},
            new[]{"가운데 버튼","자동 스크롤 (누른 채 움직이거나 한 번 누르고 움직임)"},
            new[]{"Alt+← · Alt+→","뒤로 · 앞으로 (마우스 뒤로·앞으로 버튼도)"},
            new[]{"Alt+Home","시작 화면"},
            new[]{"Ctrl+A · Ctrl+C","모두 선택 · 복사"},
            new[]{"Ctrl+Shift+C · Ctrl+Shift+V","고른 글의 글자 주소 복사 · 복사한 글자 주소 열기"},
            new[]{"Ctrl+E","TXT 편집 ↔ 읽기"},
            new[]{"Ctrl+S (편집 중)","저장 · 자동 저장은 설정 → 편집에서 켜고 끔"},
            new[]{"Ctrl+F · Ctrl+H (편집 중)","찾기 · 찾아 바꾸기 — Enter·F3 다음, Shift+Enter 이전, 바꿀 칸에서 Enter 하나 바꾸기, Ctrl+Shift+Enter 모두 바꾸기 (Ctrl+Z 한 번에 되돌림)"},
            new[]{"Ctrl+Shift+A","AI 대화"},
            new[]{"Ctrl+Shift+D","일정 · 할 일"},
            new[]{"Ctrl+Shift+L","곁 칸 (문서 목록·목차, AI 칸)"},
            new[]{"Ctrl+Shift+O","왼쪽 칸: 문서 목록 ↔ 목차"},
            new[]{"Ctrl+Shift+E","열린 파일을 탐색기에서 보기"},
            new[]{"Ctrl+Shift+M","문서 지도 (실험, 설정에서 끔)"},
            new[]{"←/→ · PgUp/PgDn","PDF 원본 지면에서 쪽 넘기기"},
            new[]{"Ctrl+G · Home/End","PDF 쪽 번호 칸(적고 Enter, 본문 보기에서도) · 원본 지면 첫 쪽·마지막 쪽"},
            new[]{"Esc","찾기 닫기 · 자동 스크롤 멈춤 · 읽기 작업 취소"},
            new[]{"F12","배치 들여다보기 (상자·줄·여백, 누르면 자세히)"},
            new[]{"F1","이 목록"},
        };
        Button examplesButton;
        // 예제: the examples as a menu under the button (titles and what each shows).
        void AddExamplesButton(DockPanel tools) {
            examplesButton=Tool("예제",delegate { ShowExamples(); });
            examplesButton.ToolTip="예제 문서: 기사, 표와 차트, Word, Excel, 한글, 연구 보드";
            DockPanel.SetDock(examplesButton,Dock.Right); tools.Children.Add(examplesButton);
        }
        internal int ShowExamples(bool open=true) {
            var menu=new ContextMenu {PlacementTarget=Anchor(examplesButton),Placement=PlacementMode.Bottom};
            try {
                var list=(object[])new System.Web.Script.Serialization.JavaScriptSerializer().DeserializeObject(engine.Examples());
                foreach(var e in list.OfType<System.Collections.Generic.Dictionary<string,object>>()) {
                    string file=Convert.ToString(e["file"]);
                    var head=new StackPanel();
                    head.Children.Add(new TextBlock {Text=Convert.ToString(e["title"]),FontWeight=FontWeights.SemiBold});
                    head.Children.Add(new TextBlock {Text=Convert.ToString(e["note"]),FontSize=11.5,Foreground=Hex("#5c6a66")});
                    var item=new MenuItem {Header=head};
                    item.Click+=delegate { OpenExample(file); };
                    menu.Items.Add(item);
                }
            } catch(Exception x) { status.Text="예제 목록을 읽지 못했습니다: "+x.Message; return 0; }
            if(open && examplesButton!=null && PresentationSource.FromVisual(examplesButton)!=null) menu.IsOpen=true;
            return menu.Items.Count;
        }
        void AddKeysButton(DockPanel tools) {
            keysButton=Tool("단축키",delegate { ToggleKeys(); });
            keysButton.ToolTip="단축키 목록 (F1)";
            DockPanel.SetDock(keysButton,Dock.Right); tools.Children.Add(keysButton);
        }
        internal bool KeysShown {get{return keysPopup!=null && keysPopup.IsOpen;}}
        internal void ToggleKeys() {
            if(keysPopup==null) {
                var grid=new Grid {Margin=new Thickness(16,12,16,14)};
                grid.ColumnDefinitions.Add(new ColumnDefinition {Width=GridLength.Auto});
                grid.ColumnDefinitions.Add(new ColumnDefinition {Width=new GridLength(1,GridUnitType.Star)});
                var title=new TextBlock {Text="단축키",FontSize=14,FontWeight=FontWeights.Bold,Foreground=Hex("#204b4a"),Margin=new Thickness(0,0,0,8)};
                grid.RowDefinitions.Add(new RowDefinition {Height=GridLength.Auto});
                Grid.SetColumnSpan(title,2); grid.Children.Add(title);
                for(int i=0;i<Shortcuts.Length;i++) {
                    grid.RowDefinitions.Add(new RowDefinition {Height=GridLength.Auto});
                    var key=new TextBlock {Text=Shortcuts[i][0],FontWeight=FontWeights.SemiBold,FontSize=12.5,Foreground=Hex("#1f2b2a"),Margin=new Thickness(0,2,18,2)};
                    var what=new TextBlock {Text=Shortcuts[i][1],FontSize=12.5,Foreground=Hex("#3d4a45"),Margin=new Thickness(0,2,0,2),TextWrapping=TextWrapping.Wrap,MaxWidth=330};
                    Grid.SetRow(key,i+1); Grid.SetRow(what,i+1); Grid.SetColumn(what,1);
                    grid.Children.Add(key); grid.Children.Add(what);
                }
                var card=new Border {Child=grid,Background=Hex("#fbfaf6"),BorderBrush=Hex("#9fb3ad"),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(6)};
                keysPopup=new Popup {Child=card,StaysOpen=false,PlacementTarget=keysButton,Placement=PlacementMode.Bottom,AllowsTransparency=true};
            }
            keysPopup.PlacementTarget=Anchor(keysButton);
            keysPopup.IsOpen=!keysPopup.IsOpen;
        }
        // Same height, padding, spacing and type for every button on the top bar.
        static void StyleToolbar(DockPanel tools) {
            foreach(var b in tools.Children.OfType<Button>()) {
                b.Height=28; b.MinWidth=56; b.FontSize=12.5;
                b.Padding=new Thickness(10,0,10,0); b.Margin=new Thickness(0,0,6,0);
                b.VerticalAlignment=VerticalAlignment.Center; b.VerticalContentAlignment=VerticalAlignment.Center;
            }
        }
    }
}
