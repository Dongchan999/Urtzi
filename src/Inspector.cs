using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace Urtzi {
    // F12: the layout inspector. Outlines over the page (blue blocks, orange floats, green flex,
    // purple pictures, teal tables; yellow lines), the box under the mouse marked, and a click
    // shows in a panel under the page the boxes there from the page down (place, size, margins,
    // padding, widths, float or flex, font) and the line (its source range, width against the
    // room, and why it ends there). "JSON 복사" copies the same data as engine/inspect.js gives it
    // (also `node cli/urtzi.js query <file> --inspect x,y`).
    sealed partial class Reader {
        Border inspectPanel;
        TextBox inspectText;
        string inspectJson;
        internal string InspectText {get{return inspectText==null ? null : inspectText.Text;}}
        internal bool InspectorShown {get{return view.Inspecting;}}

        void InitInspector(DockPanel frame) {
            var head=new DockPanel {Margin=new Thickness(8,4,8,4)};
            var close=new Button {Content="닫기 (F12)",Padding=new Thickness(8,0,8,0),Margin=new Thickness(4,0,0,0)};
            close.Click+=delegate { ToggleInspector(); };
            DockPanel.SetDock(close,Dock.Right); head.Children.Add(close);
            var copy=new Button {Content="JSON 복사",Padding=new Thickness(8,0,8,0),ToolTip="누른 자리의 상자와 줄을 JSON으로 (명령줄 query --inspect x,y와 같은 형식)"};
            copy.Click+=delegate { if(!String.IsNullOrEmpty(inspectJson)) { try { Clipboard.SetText(inspectJson); status.Text="배치 정보를 JSON으로 복사했습니다."; } catch(Exception) {} } };
            DockPanel.SetDock(copy,Dock.Right); head.Children.Add(copy);
            head.Children.Add(new TextBlock {Text="배치 들여다보기",FontWeight=FontWeights.Bold,Foreground=Hex("#204b4a"),VerticalAlignment=VerticalAlignment.Center});
            inspectText=new TextBox {IsReadOnly=true,BorderThickness=new Thickness(0),Background=Hex("#fbfaf6"),FontFamily=new FontFamily("Consolas, Malgun Gothic"),FontSize=12,
                TextWrapping=TextWrapping.NoWrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,Padding=new Thickness(8,2,8,6)};
            var dock=new DockPanel();
            DockPanel.SetDock(head,Dock.Top); dock.Children.Add(head); dock.Children.Add(inspectText);
            inspectPanel=new Border {Child=dock,Height=210,BorderBrush=Hex("#c9d2ce"),BorderThickness=new Thickness(0,1,0,0),Background=Hex("#f3f5f2"),Visibility=Visibility.Collapsed};
            DockPanel.SetDock(inspectPanel,Dock.Bottom); frame.Children.Add(inspectPanel);
            view.Inspected=json=>ShowInspected(json);
        }
        internal void ToggleInspector() {
            if(editing) { status.Text="편집 중에는 배치 들여다보기를 쓸 수 없습니다. 읽기로 돌아간 뒤 F12."; return; }
            bool on=!view.Inspecting;
            view.SetInspecting(on);
            inspectPanel.Visibility=on ? Visibility.Visible : Visibility.Collapsed;
            if(on) { inspectJson=null; inspectText.Text=Legend(); }
            status.Text=on ? "배치 들여다보기: 상자를 누르면 아래에 자세히 나옵니다. F12로 닫습니다." : "배치 들여다보기를 닫았습니다.";
        }
        static string Legend() {
            return "파란 테두리: 블록 · 주황: float · 초록: flex · 보라: 그림 · 청록: 표 · 노란 띠: 글줄\n"+
                   "누른 자리의 상자들(바깥 → 안)과 그 줄이 여기 나옵니다. 좌표는 페이지 기준 px입니다.";
        }
        static string N(object v) { return v==null ? "" : Convert.ToString(v is double || v is decimal ? (object)Math.Round(Convert.ToDouble(v,CultureInfo.InvariantCulture),1) : v,CultureInfo.InvariantCulture); }
        static string Sides(object v) { var a=v as object[]; return a==null ? "" : String.Join(" ",a.Select(N)); }
        static object G(Dictionary<string,object> d,string k) { object v; return d!=null && d.TryGetValue(k,out v) ? v : null; }

        void ShowInspected(string json) {
            inspectJson=json;
            if(json==null) { inspectText.Text=Legend(); return; }
            Dictionary<string,object> data;
            try { data=new JavaScriptSerializer {MaxJsonLength=int.MaxValue}.DeserializeObject(json) as Dictionary<string,object>; } catch(Exception e) { inspectText.Text="읽지 못했습니다: "+e.Message; return; }
            if(data==null) return;
            if(G(data,"error")!=null) { inspectText.Text="이 문서는 들여다볼 수 없습니다: Word 문서는 쪽 배치가 따로입니다."; return; }
            var b=new StringBuilder();
            b.Append("누른 자리 ").Append(N(G(data,"x"))).Append(", ").Append(N(G(data,"y"))).Append('\n');
            var line=G(data,"line") as Dictionary<string,object>;
            if(line!=null) {
                b.Append("줄 ").Append(N(G(line,"index"))).Append(" · 원문 ").Append(N(G(line,"start"))).Append("–").Append(N(G(line,"end")))
                 .Append(" · 줄 폭 ").Append(N(G(line,"w"))).Append(" / 칸 ").Append(N(G(line,"room"))).Append("px\n");
                b.Append("  “").Append(Convert.ToString(G(line,"text"))).Append("”\n");
                var why=G(line,"breaks") as Dictionary<string,object>;
                string kind=Convert.ToString(G(why,"kind"));
                b.Append("  여기서 줄이 끝난 까닭: ").Append(kind=="newline" ? "원문에 줄바꿈이 있음" : kind=="end" ? "문단의 마지막 줄" :
                    kind=="width" ? "다음 낱말 “"+Convert.ToString(G(why,"next"))+"”이(가) 남은 폭 "+N(G(why,"free"))+"px에 들어가지 않음" : "-").Append('\n');
            } else b.Append("(글줄 밖)\n");
            b.Append("상자 (바깥 → 안)\n");
            var boxes=(G(data,"boxes") as object[] ?? new object[0]).OfType<Dictionary<string,object>>().ToList();
            for(int i=0;i<boxes.Count;i++) {
                var x=boxes[i];
                b.Append(new string(' ',2+Math.Min(i,12)*2)).Append(Convert.ToString(G(x,"tag")));
                if(G(x,"id")!=null) b.Append('#').Append(G(x,"id"));
                if(G(x,"class")!=null) b.Append('.').Append(Convert.ToString(G(x,"class")).Trim().Replace(' ','.'));
                b.Append("  ").Append(N(G(x,"x"))).Append(',').Append(N(G(x,"y"))).Append(' ').Append(N(G(x,"w"))).Append('×').Append(N(G(x,"h")));
                string kind=Convert.ToString(G(x,"kind"));
                if(kind=="float") b.Append(" · float ").Append(G(x,"float"));
                var flex=G(x,"flex") as Dictionary<string,object>;
                if(flex!=null) b.Append(" · flex").Append(Object.Equals(G(flex,"wrap"),true) ? " 줄바꿈" : "").Append(" 간격 ").Append(N(G(flex,"gap")));
                if(G(x,"layout")!=null) b.Append(" · layout:").Append(G(x,"layout"));
                if(G(x,"margin")!=null) b.Append(" · 바깥 여백 ").Append(Sides(G(x,"margin")));
                if(G(x,"marginAuto")!=null) b.Append(" (auto ").Append(G(x,"marginAuto")).Append(')');
                if(G(x,"padding")!=null) b.Append(" · 안쪽 여백 ").Append(Sides(G(x,"padding")));
                if(G(x,"border")!=null) b.Append(" · 테두리 ").Append(N(G(x,"border")));
                foreach(var pair in new[]{new[]{"width","폭"},new[]{"minWidth","최소 폭"},new[]{"maxWidth","최대 폭"},new[]{"height","높이"}})
                    if(G(x,pair[0])!=null) b.Append(" · ").Append(pair[1]).Append(' ').Append(N(G(x,pair[0])));
                if(i==boxes.Count-1) {
                    b.Append("\n").Append(new string(' ',4+Math.Min(i,12)*2)).Append("글꼴 ").Append(G(x,"font")).Append(" · 줄 높이 ").Append(N(G(x,"lineHeight")));
                    if(G(x,"color")!=null) b.Append(" · 글자색 ").Append(G(x,"color"));
                    if(G(x,"background")!=null) b.Append(" · 배경 ").Append(G(x,"background"));
                }
                b.Append('\n');
            }
            inspectText.Text=b.ToString().TrimEnd();
        }
    }
}
