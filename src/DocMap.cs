using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Urtzi {
    // Document map (experimental, engine/doc-map.js): the open document's chapters as columns of
    // boxes, with lines for the order of chapters, shared words and the same figure. The engine
    // places everything; this window only draws it. Clicking a box or a line's label shows the
    // text it stands for. It can be turned off in 설정 → 실험 기능.
    sealed partial class Reader {
        Button mapButton;
        internal Window MapView;
        internal Dictionary<string,object> LastMap;
        internal bool MapEnabled {get{return !LoadSettings().mapOff;}}
        static double PaneNum(Dictionary<string,object> d,string key) { object v; return d!=null && d.TryGetValue(key,out v) && v!=null ? Convert.ToDouble(v,CultureInfo.InvariantCulture) : 0; }

        internal void OpenMap() {
            if(panes==null || panesFile==null) { status.Text="문서를 연 뒤에 지도를 볼 수 있습니다."; return; }
            if(!MapEnabled) { status.Text="문서 지도는 꺼져 있습니다. 설정 → 실험 기능에서 켤 수 있습니다."; return; }
            Dictionary<string,object> map;
            try { map=(Dictionary<string,object>)PanesJson.DeserializeObject(engine.DocMap(aiSummary==null ? "" : PanesJson.Serialize(aiSummary))); }
            catch(Exception e) { status.Text="지도를 만들지 못했습니다: "+e.Message; return; }
            var nodes=PaneList(map,"nodes").OfType<Dictionary<string,object>>().ToList();
            if(nodes.Count==0) { status.Text="지도로 그릴 장이 없습니다."; return; }
            LastMap=map;
            var byId=new Dictionary<string,Dictionary<string,object>>();
            foreach(var n in nodes) byId[PaneText(n,"id")]=n;
            var canvas=new Canvas {Width=PaneNum(map,"width")+40,Height=PaneNum(map,"height")+40,Background=Hex("#f7f6f1")};

            // lines first, under the boxes; their labels last, on top
            var tags=new List<UIElement>();
            foreach(var edge in PaneList(map,"edges").OfType<Dictionary<string,object>>()) {
                Dictionary<string,object> a, b;
                if(!byId.TryGetValue(PaneText(edge,"from"),out a) || !byId.TryGetValue(PaneText(edge,"to"),out b)) continue;
                string kind=PaneText(edge,"kind"), label=PaneText(edge,"label");
                // the engine routes each line around the boxes (through the gutters between columns
                // and the gaps between boxes) and gives its label a free place in a gutter
                var pts=PaneList(edge,"points").OfType<object[]>().Select(p=>new Point(Convert.ToDouble(p[0],CultureInfo.InvariantCulture),Convert.ToDouble(p[1],CultureInfo.InvariantCulture))).ToList();
                if(pts.Count<2) continue;
                var figure=new PathFigure {StartPoint=pts[0]};
                for(int i=1;i<pts.Count;i++) figure.Segments.Add(new LineSegment(pts[i],true));
                var geometry=new PathGeometry(); geometry.Figures.Add(figure);
                string tip=kind=="same" ? "같은 숫자 "+label.TrimStart('=',' ')+" · 누르면 첫 자리가 선택됩니다." : kind=="related" ? "두 장이 함께 쓰는 낱말: "+label : "장 순서";
                var line=new System.Windows.Shapes.Path {Data=geometry,StrokeThickness=kind=="next" ? 2.2 : 1.6,StrokeLineJoin=PenLineJoin.Round,
                    Stroke=Hex(kind=="next" ? "#204b4a" : kind=="same" ? "#b5832a" : "#8aa6a0")};
                if(kind=="related") line.StrokeDashArray=new DoubleCollection(new[]{4.0,3.0});
                canvas.Children.Add(line);
                // a wider, invisible copy to point at: the line's tooltip (its full label)
                var hit=new System.Windows.Shapes.Path {Data=geometry,StrokeThickness=9,Stroke=Brushes.Transparent,ToolTip=tip};
                canvas.Children.Add(hit);
                var place=edge.ContainsKey("a") ? edge["a"] as Dictionary<string,object> : null;
                if(place!=null) {
                    int s=PaneInt(place,"start"), e=PaneInt(place,"end");
                    hit.Cursor=Cursors.Hand;
                    hit.MouseLeftButtonUp+=delegate { view.ShowRange(s,e,null); Activate(); };
                }
                if(kind=="next") {
                    var p2=pts[pts.Count-1];
                    var arrow=new System.Windows.Shapes.Polygon {Fill=Hex("#204b4a"),Points=new PointCollection(new[]{p2,new Point(p2.X-9,p2.Y-5),new Point(p2.X-9,p2.Y+5)})};
                    canvas.Children.Add(arrow);
                }
                var spot=edge.ContainsKey("tag") ? edge["tag"] as Dictionary<string,object> : null;
                if(spot!=null) {
                    var tag=new TextBlock {Text=PaneText(spot,"text"),FontSize=11,Foreground=Hex(kind=="same" ? "#7a5514" : "#4c6a63"),Background=Hex("#f7f6f1"),
                        Padding=new Thickness(4,1,4,1),Width=PaneNum(spot,"w"),TextTrimming=TextTrimming.CharacterEllipsis,ToolTip=tip};
                    Canvas.SetLeft(tag,PaneNum(spot,"x")); Canvas.SetTop(tag,PaneNum(spot,"y"));
                    if(place!=null) {
                        int s=PaneInt(place,"start"), e=PaneInt(place,"end");
                        tag.Cursor=Cursors.Hand;
                        tag.MouseLeftButtonUp+=delegate { view.ShowRange(s,e,null); Activate(); };
                    }
                    tags.Add(tag);
                }
            }
            // boxes
            foreach(var n in nodes) {
                bool head=Object.Equals(n["head"],true), ai=PaneText(n,"by")=="ai";
                var stack=new StackPanel();
                foreach(var t in PaneList(n,"title")) stack.Children.Add(new TextBlock {Text=Convert.ToString(t),FontSize=14,FontWeight=FontWeights.Bold,Foreground=Hex("#1f2b2a"),TextTrimming=TextTrimming.CharacterEllipsis});
                var body=PaneList(n,"text");
                if(body.Length>0) stack.Children.Add(new Border {Height=4});
                foreach(var t in body) stack.Children.Add(new TextBlock {Text=Convert.ToString(t),FontSize=12.5,Foreground=Hex("#3d4a45"),TextTrimming=TextTrimming.CharacterEllipsis});
                int start=PaneInt(n,"start");
                var box=new Border {Child=stack,Width=PaneNum(n,"w"),Height=PaneNum(n,"h"),Padding=new Thickness(10),CornerRadius=new CornerRadius(6),
                    Background=Hex(head ? "#e3eeea" : ai ? "#eef3fa" : "#ffffff"),BorderBrush=Hex(head ? "#204b4a" : ai ? "#a9bfdc" : "#c9d2ce"),
                    BorderThickness=new Thickness(head ? 1.6 : 1),Cursor=Cursors.Hand,ToolTip=(ai ? "AI 요약의 첫 줄" : "이 PC의 읽기 일꾼이 고른 문장")+" · 누르면 문서의 그 자리로"};
                box.MouseLeftButtonUp+=delegate { view.ScrollToOffset(start); Activate(); };
                Canvas.SetLeft(box,PaneNum(n,"x")); Canvas.SetTop(box,PaneNum(n,"y"));
                canvas.Children.Add(box);
            }
            foreach(var tag in tags) canvas.Children.Add(tag);

            var scale=new ScaleTransform(1,1);
            canvas.LayoutTransform=scale;
            var scroll=new ScrollViewer {Content=canvas,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
            scroll.PreviewMouseWheel+=delegate(object sender,MouseWheelEventArgs e) {
                if((Keyboard.Modifiers & ModifierKeys.Control)==0) return;
                double next=Math.Max(0.4,Math.Min(2.5,scale.ScaleX*(e.Delta>0 ? 1.1 : 1/1.1)));
                scale.ScaleX=scale.ScaleY=next; e.Handled=true;
            };
            var legend=new TextBlock {TextWrapping=TextWrapping.Wrap,FontSize=12,Foreground=Hex("#4c5a55"),Margin=new Thickness(12,8,12,8),
                Text="실험 기능 · 장(굵은 테두리)마다 한 열, 그 아래에 작은 장. 진한 화살표: 장 순서 · 점선: 같은 낱말을 쓰는 장 · 노란 선: 같은 날짜·숫자가 나오는 곳(눌러서 확인). 선은 상자 사이로 지나가고, 이름이 안 보이는 선은 마우스를 올리면 나옵니다. "+
                    (PaneText(map,"by")=="ai" ? "상자의 글은 AI 요약의 첫 줄입니다." : "상자의 글은 이 PC가 고른 문장입니다(AI 요약을 만들면 그 첫 줄로 바뀝니다).")+" Ctrl+휠로 확대·축소."};
            var dock=new DockPanel();
            DockPanel.SetDock(legend,Dock.Top); dock.Children.Add(legend); dock.Children.Add(scroll);
            if(MapView!=null) { try { MapView.Close(); } catch(Exception) {} }
            MapView=new Window {Title="문서 지도 · "+Path.GetFileName(panesFile),Owner=this,Content=dock,
                Width=Math.Min(1500,canvas.Width+60),Height=Math.Min(950,canvas.Height+130),Background=Hex("#f7f6f1")};
            try { MapView.Icon=Icon; } catch(Exception) {}
            MapView.Closed+=delegate { MapView=null; };
            MapView.Show();
            status.Text="문서 지도: 장 "+PaneInt(map,"columns")+"열, 상자 "+nodes.Count+"개, 선 "+PaneList(map,"edges").Length+"개.";
        }
    }
}
