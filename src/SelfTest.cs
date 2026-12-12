using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;

namespace Urtzi {
    static class SelfTest {
        static void Require(bool condition,string name) { if(!condition) throw new Exception(name); }
        static void SizeView(DocumentView v,int width,int height) {
            var s=new Size(width,height);v.Measure(s);v.Arrange(new Rect(s));v.UpdateLayout();
        }
        static Point At(Command c,double dx) { return new Point(c.x+dx,c.y); }
        static void VerifyCenteredReading(DocumentView view, Engine engine) {
            view.Open("<style>body{max-width:760px;padding:40px;margin:0}main{background:#f1eee8}p{margin:0}</style><body><main><p>가운데 본문</p></main></body>");
            foreach(int width in new int[]{1902,1054,320,1902}) {
                SizeView(view,width,300);view.RemeasureNow();
                Frame frame=engine.Layout(width);
                var column=frame.commands.First(c=>c.fill=="#f1eee8");
                double right=width-column.x-column.w;
                Require(Math.Abs(column.x-right)<0.01 && Math.Abs(column.w-(Math.Min(760,width)-80))<0.01,"본문 좌우 여백 "+width);
                view.Begin(new Point(column.x,column.y),false);
                view.UpdateLayout();
                var bitmap=new RenderTargetBitmap(width,300,96,96,PixelFormats.Pbgra32);
                bitmap.Render(view);
                byte[] row=new byte[width*4];
                bitmap.CopyPixels(new Int32Rect(0,(int)column.y+1,width,1),row,width*4,0);
                int leftEdge=width,rightEdge=-1;
                for(int x=0;x<width;x++) {
                    if(row[x*4]!=232 || row[x*4+1]!=238 || row[x*4+2]!=241) continue;
                    leftEdge=Math.Min(leftEdge,x);rightEdge=x;
                }
                Require(Math.Abs(leftEdge-column.x)<=1 && Math.Abs(rightEdge+1-column.x-column.w)<=1,"Rendered edges "+width+" got "+leftEdge+".."+rightEdge+" expected "+column.x+" w "+column.w+" actual "+view.ActualWidth);
                var first=frame.commands.First(c=>c.text=="가운데");
                var last=frame.commands.First(c=>c.text=="본문");
                view.Begin(At(first,0),false);view.Drag(At(last,last.width));
                Require(view.Selected=="가운데 본문","이동한 본문에서 드래그 "+width);
            }
            engine.Open("<style>main{max-width:600px;margin:0 auto;background:#f1eee8}</style><main>가운데</main>");
            var inner=engine.Layout(1054).commands.First(c=>c.fill=="#f1eee8");
            Require(inner.w==600 && inner.x==227,"기본 읽기 폭과 내부 자동 여백");
        }
        public static void Run(string log) {
            System.Threading.SynchronizationContext.SetSynchronizationContext(new System.Windows.Threading.DispatcherSynchronizationContext());
            string output=Path.GetDirectoryName(Path.GetFullPath(log));
            Reader.HistoryFolder=Path.Combine(output,"h"+Guid.NewGuid().ToString("N").Substring(0,6));
            Reader.NoFit=true;   // tests set their own window sizes
            // Never touch the person's real Documents\Urtzi from a test.
            Reader.DefaultMemoryOverride=Path.Combine(output,"m"+Guid.NewGuid().ToString("N").Substring(0,6));
            // Never show a real notification or make a Start menu shortcut from a test.
            Reader.ReminderSinkOverride=new FakeReminders();
            VerifyReadingTools(output);
            var fonts=new FontBook();
            using(var engine=new Engine(fonts)) {
                var json=new JavaScriptSerializer();
                string html="<style>body{padding:14px;font-family:Malgun Gothic;font-size:18px}p{margin:5px}</style><body><p>처음 한국어 <b>문장</b>을 이어서 읽는다. 좁은 창에서 자연스럽게 개행되는 문장이다. &amp; 끝.</p><p>다음 단락은 <i>여기</i>까지.</p><script>throw Error('must not run');</script></body>";
                string expected="처음 한국어 문장을 이어서 읽는다. 좁은 창에서 자연스럽게 개행되는 문장이다. & 끝.\n\n다음 단락은 여기까지.";
                var view=new DocumentView(engine,fonts);
                VerifyWrap(view,engine,fonts);
                VerifyCenteredReading(view,engine);
                VerifyVector(view,engine);
                var tableView=new DocumentView(engine,fonts);
                try { VerifyHtmlTable(tableView,engine,output); }
                finally { tableView.Stop(); }
                SizeView(view,800,420); view.Open(html);
                Require(expected==engine.Plain,"문서 순서와 엔티티");
                VerifyAddress(engine,json);
                Frame a=engine.Layout(800),b=engine.Layout(320),c=engine.Layout(800);
                Require(b.height>a.height,"좁은 폭의 줄바꿈 "+a.height+" / "+b.height+" : "+json.Serialize(a.commands.Take(5)));
                Require(json.Serialize(a)==json.Serialize(c),"800-320-800 좌표 왕복");
                SizeView(view,320,420); view.Open(html);
                var start=b.commands.First(i=>i.text=="한국어");
                var end=b.commands.First(i=>i.text=="여기");
                Point first=At(start,fonts.Prefix(start,1)),last=At(end,end.width-.01);
                view.Begin(first,false);view.Drag(last);
                string part=expected.Substring(expected.IndexOf("국어"),expected.IndexOf("까지.")-expected.IndexOf("국어"));
                Require(view.Selected==part,"한글 두 문단 드래그");
                view.Begin(last,false);view.Drag(first); Require(view.Selected==part,"역방향 드래그");
                string clipboard=null; view.Copy(delegate(string s){clipboard=s;});
                Require(clipboard==part.Replace("\n","\r\n"),"Ctrl+C 경로 줄바꿈");
                SizeView(view,800,420);
                view.RemeasureNow();
                Require(view.Selected==part,"폭 변경 시 선택 보존");
                view.SelectAll();Require(view.Selected==expected,"전체 선택");
                view.Open("<p>첫째<br>둘째 줄</p><p>e\u0301 😀 한글</p>");
                Require(engine.Plain=="첫째\n둘째 줄\n\ne\u0301 😀 한글","명시적 줄바꿈 및 유니코드");
                Frame symbols=engine.Layout(320);
                var emoji=symbols.commands.First(i=>i.text=="😀");
                Require(view.Hit(At(emoji,emoji.width*0.49))!=emoji.offset.Value+1,"서로게이트 쌍 내부 선택 방지");
                string sample=Engine.Resource("first-light.html");
                SizeView(view,728,810);view.Open(sample);
                var narrow=engine.Layout(320);var wide=engine.Layout(728);
                Func<Frame,string,Command> find=(f,t)=>f.commands.First(i=>i.text==t);
                Require(find(wide,"06시").x<wide.commands.Last(i=>i.text=="06시").x && find(narrow,"06시").y<narrow.commands.Last(i=>i.text=="06시").y,"field 2열과 1열");
                view.RemeasureNow(); view.UpdateLayout();
                var dpi=VisualTreeHelper.GetDpi(view);
                int bitmapWidth=(int)Math.Ceiling(728*dpi.DpiScaleX);
                int bitmapHeight=(int)Math.Ceiling(810*dpi.DpiScaleY);
                var image=new RenderTargetBitmap(bitmapWidth,bitmapHeight,dpi.PixelsPerInchX,dpi.PixelsPerInchY,PixelFormats.Pbgra32);
                image.Render(view);
                var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(image));
                using(var f=File.Create(Path.Combine(output,"native-preview.png"))) png.Save(f);
                var pixels=new byte[bitmapWidth*bitmapHeight*4];image.CopyPixels(pixels,bitmapWidth*4,0);
                int painted=0;
                for(int i=3;i<pixels.Length;i+=4) if(pixels[i]>0) painted++;
                string previewReport=String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    "WPF preview: {0}/{1} pixels, bitmap={2}x{3}, view={4}x{5} DIP, DPI={6}x{7}, commands={8}",
                    painted,bitmapWidth*bitmapHeight,bitmapWidth,bitmapHeight,view.ActualWidth,view.ActualHeight,
                    dpi.PixelsPerInchX,dpi.PixelsPerInchY,view.CurrentFrame.commands.Length);
                File.WriteAllText(Path.Combine(output,"wpf-preview.txt"),previewReport,Encoding.UTF8);
                Require((long)painted*728*810>300000L*bitmapWidth*bitmapHeight,previewReport);
                view.Open("<p>"+String.Concat(Enumerable.Repeat("한글 문단 테스트 ",500))+"</p>");
                Require(DocumentView.AutoScrollSpeed(DocumentView.AutoDeadZone)==0 && DocumentView.AutoScrollSpeed(-5)==0,"자동 스크롤: 시작점 근처는 멈춤");
                Require(DocumentView.AutoScrollSpeed(100)>0 && DocumentView.AutoScrollSpeed(-100)<0 && DocumentView.AutoScrollSpeed(300)>DocumentView.AutoScrollSpeed(100),"자동 스크롤: 방향과 거리에 따른 속도");
                Require(DocumentView.AutoScrollSpeed(5000)==6000,"자동 스크롤: 최고 속도");
                view.SetScroll(0); view.StartAutoScroll(new Point(100,100)); view.AutoScrollStep(new Point(100,300),0.2);
                Require(view.Scroll>0 && view.AutoScrolling,"자동 스크롤: 아래로 움직임 "+view.Scroll);
                double down=view.Scroll; view.AutoScrollStep(new Point(100,40),0.05);
                Require(view.Scroll<down,"자동 스크롤: 위로 움직임");
                view.StopAutoScroll(); Require(!view.AutoScrolling,"자동 스크롤: 멈춤");
                view.SetScroll(500); Require(view.Scroll==500,"긴 문서 스크롤: "+view.Scroll+" / "+engine.Layout(728).height+" / "+engine.Plain.Length);
                view.Open("<div style='layout:field;kin-pull:1'><p style='kin:a'>가</p><p style='kin:b'>나</p><p style='kin:a'>다</p></div>");
                int steps=0;while((engine.Step()&2)!=0 && steps++<200) {}
                Require(steps<200,"증분 배치 수렴");
                int visits=0;
                foreach(int count in new int[]{100,1000}) {
                    engine.Open("<main>"+String.Concat(Enumerable.Repeat("<p>같은 높이의 문단</p>",count))+"</main>");
                    var firstFrame=engine.VisibleLayout(320,0,480);
                    int visible=firstFrame.commands.Length;
                    if(count==100) visits=visible;
                    else Require(visits==visible,"화면 밖 문서 길이와 출력 명령 수");
                    var tail=engine.Viewport(firstFrame.height,480);
                    Require(tail.commands.Any(cmd=>cmd.offset.HasValue && cmd.offset.Value>engine.Plain.Length-20),"맨 아래 부분 전송");
                    Require(tail.commands.Length<firstFrame.commands.Length*3,"짧은 화면 전송");
                }
                view.Open("<p></p>");view.SelectAll();Require(view.Selected=="","빈 문서");
                VerifyPlainText(output,view);
                view.Stop();
            }
            // Exercise the normal window startup and the file-path entry point.
            string article=Path.Combine(output,"startup-test-"+Guid.NewGuid().ToString("N")+".html");
            File.WriteAllText(article,"<h1>로컬 문서</h1><p>창으로 읽는 글.</p>");
            try {
                var reader=new Reader(article) {ShowActivated=false,ShowInTaskbar=false,
                    WindowStartupLocation=WindowStartupLocation.Manual,Left=-24000,Top=-24000};
                reader.Show();
                try {
                    reader.Dispatcher.Invoke(System.Windows.Threading.DispatcherPriority.ApplicationIdle,new Action(delegate {}));
                    Require(reader.Title==Path.GetFileName(article)+" · Urtzi","독립 창에서 로컬 HTML 열기");
                } finally { reader.Close(); }
            } finally {File.Delete(article);}
            VerifyStartScreen(output);
            VerifyEditing(output);
            VerifyBoard(output);
            System.Threading.Tasks.Task.Run((Action)VerifyProviderRequests).GetAwaiter().GetResult();
            VerifySettings(output);
            VerifyChat(output);
            VerifyLocalAi(output);
            VerifyMcpExe(output);
            VerifyPlan(output);
            VerifyFont(output);
            VerifyFormats(output);
            string imports="DOCX/PDF fixtures unavailable; import checks skipped.";
            string fixtures=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"tests","fixtures");
            if(Directory.Exists(fixtures)) {
                VerifyImports(fixtures);
                VerifyWordLayout(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"examples","reading-layout.docx"));
                VerifyFigures(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"examples","table-chart-image.docx"));
                VerifyPdfWorker(fixtures);
                imports="PASS: DOCX figures, chart, table scroll, selection and pagination; PDF original pages, page resume, text view, bounded workers and failure handling; search, zoom and reading-position restore.";
            }
            VerifyPanes(output);
            VerifyChrome(output);
            File.WriteAllText(log,"PASS: native file open; start screen, links, recent list, back/forward; TXT editing and saving in the original encoding; research board decisions and evidence links; side panes (outline, topics, the AI's column: section summaries checked against the document and kept on this PC, ask about a section, keep a summary as a note, citations, notes to confirm, upcoming dates beside their paragraphs); settings, Claude Desktop connection, leases and API key; AI chat with attachments, grades, tools, reader worker, static web pages and Excel; schedule, tasks, reminders (once, only confirmed, Windows schedule kept), dates from documents, today on the start screen, folder search; a chosen font file measures and draws (= its own advance widths, also in Urtzi.exe --mcp --font); file kinds from bytes (renamed files, old .hwp refused with a reason), Hangul HWPX with the parts not read listed; Chrome/Edge connection (native messaging only for Urtzi's extension, pages saved without scripts); Urtzi.exe --mcp without Node (same line breaks as Node, sheets, report/resolve, root jail); WPF bitmap; centered reading; width round trip; field columns; Korean drag and copy; Unicode; scroll; incremental solve; viewport; empty document; TXT decoding and literal text."+Environment.NewLine+imports,Encoding.UTF8);
        }
        static void VerifyWrap(DocumentView view,Engine engine,FontBook fonts) {
            const string prefix="가나다라마바", tail="끝", address="host/abcdefghijklmno";
            string text=prefix+"  "+tail+"\n"+address;
            foreach(bool word in new[]{false,true}) {
                SizeView(view,700,550);
                if(word) {
                    var section=new WordSection {left=0,right=0};
                    section.paragraphs.Add(new WordParagraph {text=text});
                    view.OpenWord(new System.Collections.Generic.List<WordSection>{section});
                } else view.Open(text,true);
                var first=engine.Layout(700).commands.First(c=>c.text==prefix);
                int width=(int)Math.Ceiling(first.width)+(word ? 16 : 48);
                SizeView(view,width,550);view.RemeasureNow();
                var cmds=engine.Layout(width).commands.Where(c=>c.offset.HasValue).ToArray();
                var end=cmds.First(c=>c.text==tail);
                Require(!cmds.Any(c=>c.text==" " && c.y==end.y),"자동 줄 맨 앞 공백");
                var addr=cmds.First(c=>c.offset==text.IndexOf(address,StringComparison.Ordinal));
                Require(addr.text=="host/","주소 구분자 줄바꿈");
                view.Begin(At(cmds.First(c=>c.text==prefix),0),false);view.Drag(At(end,end.width));
                Require(view.Selected==prefix+"  "+tail,"표시에서 생략한 공백을 포함해 선택");
                view.SelectAll();string copied=null;view.Copy(s=>copied=s);
                Require(copied==text.Replace("\n","\r\n"),"TXT·DOCX 원문 복사");
            }
        }
        static void VerifyWordLayout(string path) {
            var sections=WordText.Read(path);
            var rows=sections.SelectMany(s=>s.paragraphs).ToArray();
            string plain=String.Join("\n",rows.Select(p=>p.text));
            var fonts=new FontBook();
            using(var engine=new Engine(fonts)) {
                var view=new DocumentView(engine,fonts);
                SizeView(view,1100,800); view.OpenWord(sections);
                foreach(int width in new[]{1100,320,1100}) {
                    SizeView(view,width,800); view.RemeasureNow();
                    var frame=engine.Layout(width);
                    var cmds=frame.commands;
                    var numbers=new[]{"1","103","12"}.Select(t=>cmds.Single(c=>c.text==t && c.offset.HasValue)).ToArray();
                    double right=numbers[0].x+numbers[0].width;
                    Require(numbers.All(c=>Math.Abs(c.x+c.width-right)<0.02),"목차 우측 탭 "+width);
                    Require(cmds.Count(c=>c.t=="leader")==3,"목차 채움선");
                    var lastWord=cmds.First(c=>c.text=="이야기");
                    Require(lastWord.y==numbers[1].y && lastWord.x+lastWord.width<numbers[1].x,"목차 번호 겹침");
                    if(width==320) Require(lastWord.y>cmds.First(c=>c.text=="골목길을").y,"좁은 창 목차 줄바꿈");
                    Require(cmds.First(c=>c.text=="도시를").font.Contains("700 32px") &&
                        cmds.First(c=>c.text=="발췌").font.Contains("700 26px") &&
                        cmds.First(c=>c.text=="방법").font.Contains("700 22px"),"제목 스타일 상속과 개요 수준");
                    var sheets=cmds.Where(c=>c.t=="rect").ToArray();
                    Require(sheets.First().h>sheets.First().w && sheets.Last().h<sheets.Last().w &&
                        cmds.Any(c=>c.text=="A4 · 1") && cmds.Any(c=> !c.offset.HasValue && c.text!=null && c.text.StartsWith("Letter ·")),"구역 용지 크기");
                    if(width==1100) Require(sheets.Length==4,"구역과 강제 쪽 나눔");
                    Require(sheets.Skip(1).Select((s,i)=>s.y>sheets[i].y+sheets[i].h).All(ok=>ok),"용지 간격");
                    view.Begin(At(numbers[1],0),false); view.Drag(At(numbers[1],numbers[1].width));
                    Require(view.Selected=="103","우측 탭 위치 선택");
                    view.SelectAll();
                    string copied=null; view.Copy(s=>copied=s);
                    Require(copied==plain.Replace("\n","\r\n"),"쪽 경계를 넘는 원문 복사");
                }
                var custom=new WordSection {width=7200,height=8640,left=600,right=600,top=600,bottom=600};
                custom.paragraphs.Add(new WordParagraph {text=String.Join("\n",Enumerable.Repeat("이어지는 본문",65))});
                sections.Clear(); sections.Add(custom); view.OpenWord(sections);
                var flowing=engine.Layout(900).commands;
                var paper=flowing.Where(c=>c.t=="rect").ToArray();
                Require(paper.Length>1 && flowing.Any(c=>c.text=="127 × 152 mm · 1"),"사용자 지정 용지와 자동 쪽 나눔");
                Require(flowing.Count(c=>c.text=="이어지는")==65 &&
                    flowing.Where(c=>c.offset.HasValue).All(c=>paper.Any(p=>c.y-c.lineHeight/2>=p.y+40 &&
                    c.y+c.lineHeight/2<=p.y+p.h-40)),"쪽 여백 내 모든 본문 줄 배치");
                view.Stop();
            }
        }
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint="SendMessageW")]
        static extern IntPtr SendAutomationMessage(IntPtr handle,uint message,IntPtr wParam,IntPtr lParam);

        static void VerifyHtmlTable(DocumentView view,Engine engine,string output) {
            var name=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"examples","chart-table.html");
            SizeView(view,620,600);view.Open(File.ReadAllText(name));view.RemeasureNow();
            Require(engine.Plain.Contains("4월\t12\t17"),"HTML 셀 복사 순서");
            var settings=new System.Windows.Interop.HwndSourceParameters("Urtzi table automation test"){Width=620,Height=600,WindowStyle=0};
            using(var window=new System.Windows.Interop.HwndSource(settings)){
                window.RootVisual=view;
                view.UpdateLayout();
                // Let WPF publish this HWND's root provider, as it does for an accessibility client.
                SendAutomationMessage(window.Handle,0x003D,IntPtr.Zero,
                    new IntPtr(System.Windows.Automation.Provider.AutomationInteropProvider.RootObjectId));
                var reader=(ReaderPeer)System.Windows.Automation.Peers.UIElementAutomationPeer.CreatePeerForElement(view);
                var report=new StringBuilder("UIA table · expected / actual");
                bool passed=true;
                Action<string,string,Func<string>> check=(field,expected,read)=>{
                    string actual;
                    try { actual=read() ?? "<null>"; }
                    catch(Exception ex) { actual=ex.GetType().Name+" ("+ex.Message+")"; }
                    bool ok=actual==expected;
                    if(!ok) passed=false;
                    report.AppendLine().Append(ok ? "OK   " : "FAIL ").Append(field).Append("   ").Append(expected).Append(" / ").Append(actual);
                };
                var children=reader.GetChildren();
                var peer=children==null ? null : children.FirstOrDefault() as GridPeer;
                if(peer==null) {
                    check("first table peer","GridPeer",()=>children==null || children.Count==0 ? "<missing>" : children[0].GetType().Name);
                } else {
                    var cells=peer.GetChildren();
                    check("rows","5",()=>peer.RowCount.ToString());
                    check("columns","3",()=>peer.ColumnCount.ToString());
                    check("column headers","3",()=>peer.GetColumnHeaders().Length.ToString());
                    check("row headers","4",()=>peer.GetRowHeaders().Length.ToString());
                    var target=cells==null ? null : cells.OfType<CellPeer>().FirstOrDefault(c=>c.Row==4 && c.Column==2);
                    check("cell at (4,2) name","17",()=>target==null ? "<missing>" : target.GetName());
                    check("cell spans","1 x 1",()=>target==null ? "<missing>" : target.RowSpan+" x "+target.ColumnSpan);
                    check("column header providers","3",()=>peer.GetColumnHeaders().Count(h=>h!=null).ToString());
                    check("row header providers","4",()=>peer.GetRowHeaders().Count(h=>h!=null).ToString());
                    check("GetItem(4,2)","present",()=>peer.GetItem(4,2)==null ? "<null>" : "present");
                    check("last cell name","17",()=>cells==null || cells.Count==0 ? "<missing>" : cells.Last().GetName());
                }
                File.WriteAllText(Path.Combine(output,"uia-table.txt"),report.ToString(),Encoding.UTF8);
                Require(passed,report.ToString());
                window.RootVisual=null;
            }
            Require(view.FindText("17",false,true) && view.Selected=="17","HTML 차트 원본 검색");
            foreach(int width in new[]{250,620}){
                SizeView(view,width,600);view.RemeasureNow();
                var cmds=engine.Layout(width).commands;
                Require(cmds.Any(c=>c.t=="rect" && c.fill=="#266b61"),"HTML 차트 공통 명령");
                Require(cmds.Any(c=>c.t=="text" && c.text=="17" && c.offset.HasValue),"셀 선택 오프셋");
                if(width==250)Require(cmds.Any(c=>c.fill=="#f3f6f4"),"좁은 창 카드");
            }
        }
        static void VerifyVector(DocumentView view,Engine engine) {
            var html=File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"examples","vector-study.html"));
            SizeView(view,740,580);view.Open(html);view.RemeasureNow();view.UpdateLayout();
            var commands=engine.Layout(740).commands;
            var dot=commands.First(c=>c.t=="arc");
            Require(commands.Any(c=>c.t=="path" && c.d.Any(op=>(string)op[0]=="C")),"SVG cubic");
            Require(commands.Any(c=>c.t=="text" && c.text.Contains("SVG 경고")),"SVG warning");
            Require(commands.Any(c=>c.t=="image" && engine.Images.ContainsKey(c.@ref)),"Image reference");
            var bitmap=new RenderTargetBitmap(740,580,96,96,PixelFormats.Pbgra32);bitmap.Render(view);
            var px=new byte[4];bitmap.CopyPixels(new Int32Rect((int)dot.cx,(int)dot.cy,1,1),px,4,0);
            Require(px[2]==249 && px[1]==221 && px[0]==166,"WPF circle pixels");
        }
        static void VerifyFigures(string path) {
            var sections=System.Threading.Tasks.Task.Run(()=>WordText.Read(path)).GetAwaiter().GetResult();
            var rows=sections.SelectMany(s=>s.paragraphs).ToList();
            var media=rows.Where(p=>p.visuals!=null).SelectMany(p=>p.visuals).ToList();
            Require(media.Count==2 && media.Any(v=>v.bitmap!=null && v.bitmap.IsFrozen) && media.Any(v=>v.chart!=null),"그림 및 차트 데이터 디코딩");
            var table=rows.Where(p=>p.cells!=null).ToList();
            Require(table[0].cells[1].span==3 && table[3].cells[0].merge=="continue","가로·세로 병합");
            var fonts=new FontBook();
            using(var engine=new Engine(fonts)) {
                var view=new DocumentView(engine,fonts); SizeView(view,850,800);view.OpenWord(sections);
                var wide=engine.Layout(850).commands;
                Require(wide.Count(c=>c.t=="image")==1 && wide.Any(c=>c.t=="arc") && engine.Plain.Contains("1월\t5\t7\t15") && wide.Any(c=>c.t=="rect" && c.fill=="#D9E9EE"),"공유 차트와 원본 수치");
                SizeView(view,320,800);view.RemeasureNow();
                var narrow=engine.Layout(320).commands;
                var bar=narrow.First(c=>c.t=="tableBar");
                Require(!narrow.Any(c=>c.text=="31"),"숨겨진 마지막 열");
                Require(view.FindText("31",false,true) && view.Selected=="31" &&
                    engine.Viewport(0,800).commands.Any(c=>c.text=="31"),"검색한 셀의 가로 위치 표시");
                view.MoveTable(bar,bar.range);
                var frame=engine.Viewport(0,800);
                var last=frame.commands.First(c=>c.text=="31");
                view.Begin(At(last,0),false);view.Drag(At(last,last.width));Require(view.Selected=="31","가로 이동 후 숫자 선택");
                view.SelectAll(); Require(view.Selected.Contains("관찰 수\t12\t17\t18\t24\t25\t31"),"표 원문 순서");
                view.Stop();
            }
        }
        static void VerifyPdfWorker(string fixtures) {
            var token=System.Threading.CancellationToken.None;
            var shell=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
            Func<string,System.Diagnostics.ProcessStartInfo> child=cmd=>new System.Diagnostics.ProcessStartInfo(shell,"-NoProfile -NonInteractive -Command "+cmd);
            bool timeout=false,cancelled=false,crashed=false;
            var elapsed=System.Diagnostics.Stopwatch.StartNew();
            try {PdfWorker.Run(child("Start-Sleep -Seconds 8"),350,token);} catch(TimeoutException){timeout=true;}
            Require(elapsed.Elapsed.TotalSeconds<5,"응답 없는 추출 즉시 정리");
            elapsed.Restart();
            using(var stop=new System.Threading.CancellationTokenSource(350)) {
                try {PdfWorker.Run(child("Start-Sleep -Seconds 8"),8000,stop.Token);} catch(OperationCanceledException){cancelled=true;}
            }
            Require(elapsed.Elapsed.TotalSeconds<5,"취소된 추출 즉시 정리");
            try {PdfWorker.Run(child("exit 19"),10000,token);} catch(InvalidDataException e){crashed=e.Message.Contains("비정상");}
            Require(timeout && cancelled && crashed,"PDF 작업자 제한 시간·취소·비정상 종료");
            Require(PdfWorker.Read(Path.Combine(fixtures,"korean-pages.pdf"),token).Contains("한글"),"실패 후 PDF 다시 열기");
            // Where each page starts in the text view (PdfPages.cs): a form feed per page break from the filter.
            var marks=PdfPages.From("one\r\ntwo\fthree\f\ffour"); double within;
            Require(marks.Text=="one\ntwo\nthree\n\nfour" && marks.Count==4 && marks.Exact && marks.Start(1)==8 && marks.Start(2)==14 && marks.Start(3)==15,"PDF 쪽 시작 위치");
            Require(marks.PageAt(0,out within)==0 && marks.PageAt(7,out within)==0 && marks.PageAt(10,out within)==1 && within==.4 &&
                marks.PageAt(14,out within)==2 && marks.PageAt(17,out within)==3 && within==.5,"본문 위치의 쪽");
            Require(marks.OffsetAt(1,0)==8 && marks.OffsetAt(1,.4)==10 && marks.OffsetAt(3,0)==15 && marks.OffsetAt(9,0)==15 && marks.OffsetAt(-2,0)==0,"쪽의 본문 위치");
            marks.UsePageCount(8);
            Require(!marks.Exact && marks.PageAt(0,out within)==0 && marks.PageAt(marks.Text.Length,out within)==7 && marks.OffsetAt(7,1)==marks.Text.Length,"쪽 수가 다르면 고르게 나눔");
            var korean=PdfWorker.ReadPages(Path.Combine(fixtures,"korean-pages.pdf"),token);
            Require(korean.Count==2 && korean.Exact && korean.Text.Substring(korean.Start(1)).StartsWith("다음 페이지",StringComparison.Ordinal),"PDF 본문의 쪽 나눔");
            // Pages without text (blank, or only drawings) still count as pages.
            var blank=PdfWorker.ReadPages(Path.Combine(fixtures,"blank-pages.pdf"),token);
            Require(blank.Count==4 && blank.Text.Substring(blank.Start(3)).StartsWith("Fourth page",StringComparison.Ordinal) &&
                blank.PageAt(blank.Text.IndexOf("Fourth",StringComparison.Ordinal),out within)==3,"글 없는 쪽도 쪽으로 셈");
            var scan=PdfSheet.Read(Path.Combine(fixtures,"image-only.pdf"),0,token);
            Require(scan.Count==1 && scan.Image.PixelWidth>0 && scan.Image.IsFrozen,"그림만 있는 PDF의 원본 지면");
        }
        static void VerifyImports(string fixtures) {
            string word=Path.Combine(fixtures,"paragraph-table.docx"), pdf=Path.Combine(fixtures,"korean-pages.pdf");
            string expected="한글 본문\n<끝>\n\n항목\t수량\n사과\t두 개\n마지막 문단";
            Require(String.Join("\n",WordText.Read(word).SelectMany(s=>s.paragraphs).Select(p=>p.text))==expected,"DOCX 문단과 표 읽기 순서");
            string extracted=PdfWorker.Read(pdf,System.Threading.CancellationToken.None);
            Require(System.Text.RegularExpressions.Regex.Replace(extracted.Trim(),@"\s+"," ")=="한글 본문 다음 페이지","PDF 한글과 쪽 순서");
            bool noText=false;
            try { PdfWorker.Read(Path.Combine(fixtures,"image-only.pdf"),System.Threading.CancellationToken.None); }
            catch(InvalidDataException e) { noText=e.Message.Contains("OCR"); }
            Require(noText,"이미지 PDF 판별");
            foreach(string file in new[]{word,pdf}) {
                var window=new Reader(file){ShowActivated=false,ShowInTaskbar=false, WindowStartupLocation=WindowStartupLocation.Manual,Left=-24000,Top=-24000};
                window.Show();
                try {
                    string title=Path.GetFileName(file)+" · Urtzi";
                    var watch=System.Diagnostics.Stopwatch.StartNew();
                    while(window.Title!=title && watch.Elapsed.TotalSeconds<10) {
                        window.Dispatcher.Invoke(System.Windows.Threading.DispatcherPriority.ApplicationIdle,new Action(delegate{}));
                        System.Threading.Thread.Sleep(5);
                    }
                    Require(window.Title==title,"문서 경로로 창 열기 "+file);
                    if(file==pdf) {
                        Require(window.DisplayedPage==0,"PDF 기본 원본 지면");
                        window.TurnPage(1);WaitFor(window,()=>window.DisplayedPage==1);
                        window.ChangeZoom(1.5);
                        window.Close();window=TestReader(pdf);window.Show();
                        WaitFor(window,()=>window.DisplayedPage==1);
                        // 본문 보기 ↔ 원본 지면 keep the page; the page box goes straight to a page in either view.
                        window.SwitchSurface(false);WaitFor(window,()=>window.DisplayedPage==-1 && window.TextPage>=0);
                        Require(window.TextPage==1,"원본 지면에서 본문 보기로 같은 쪽");
                        window.GoToPage(0);Require(window.TextPage==0,"본문 보기에서 쪽 바로 가기");
                        window.SwitchSurface(false);WaitFor(window,()=>window.DisplayedPage==0);
                        window.GoToPage(1);WaitFor(window,()=>window.DisplayedPage==1);
                        window.GoToPage(99);Require(window.DisplayedPage==1,"마지막 쪽 너머는 마지막 쪽");
                        window.ShowFind();WaitFor(window,()=>window.DisplayedPage==-1 && window.TextPage>=0);
                        Require(window.TextPage==1,"찾기로 본문 보기에 갈 때 같은 쪽");
                        Require(window.TextView.FindText("페이지",false,true) && window.TextView.Selected=="페이지","PDF 본문 검색");
                    }
                    var view=window.TextView;
                    view.SelectAll();
                    string plain=(file==pdf ? extracted : expected).Replace("\r\n","\n").Replace('\r','\n');
                    foreach(int width in new[]{320,800}) {
                        window.Width=width; window.UpdateLayout(); view.RemeasureNow();
                        string copied=null; view.Copy(s=>copied=s);
                        Require(copied==plain.Replace("\n","\r\n"),"창 너비 변경 뒤 복사 "+file);
                    }
                } finally {window.Close();}
            }
        }
        static Reader TestReader(string path) {
            return new Reader(path){ShowActivated=false,ShowInTaskbar=false,WindowStartupLocation=WindowStartupLocation.Manual,Left=-24000,Top=-24000};
        }
        static void WaitFor(Reader window,Func<bool> ready,[System.Runtime.CompilerServices.CallerLineNumber] int line=0) {
            var timer=System.Diagnostics.Stopwatch.StartNew();
            while(!ready() && timer.Elapsed.TotalSeconds<20) {
                window.Dispatcher.Invoke(System.Windows.Threading.DispatcherPriority.ApplicationIdle,new Action(delegate{}));
                System.Threading.Thread.Sleep(8);
            }
            Require(ready(),"읽기 창 비동기 작업 완료 (SelfTest.cs "+line+")");
        }
        static void VerifyReadingTools(string output) {
            string path=Path.Combine(output,"위치 검색 검사.txt");
            File.WriteAllText(path,String.Join("\n",Enumerable.Range(1,180).Select(i=>"본문 "+i+" 읽는 위치")),Encoding.UTF8);
            try {
                var window=TestReader(path);window.Show();
                double width=window.TextView.ActualWidth,scroll;
                try {
                    window.ChangeZoom(1.5);
                    Require(window.TextView.ActualWidth<width*.8,"확대 시 논리 폭 변경");
                    var view=window.TextView;
                    Require(view.FindText("본문 150 ",false,true) && view.Selected=="본문 150 " && view.Scroll>1000,"화면 밖 검색");
                    Require(view.FindText("위치",false,true) && view.FindText("위치",true,false) && view.Scroll>1000,"이전 검색 끝에서 순환");
                    Require(!view.FindText("없는검색어",false,true),"검색 결과 없음");
                    view.SetScroll(2400);scroll=view.Scroll;
                } finally {window.Close();}
                window=TestReader(path);window.Show();
                try {
                    Require(window.TextView.ActualWidth<width*.8 && Math.Abs(window.TextView.Scroll-scroll)<4,"다시 열어 확대와 위치 복원 "+window.TextView.Scroll);
                } finally {window.Close();}
            } finally {File.Delete(path);}
        }
        // Start screen, recent list, links between local files, urtzi: guard and back/forward.
        static void VerifyStartScreen(string output) {
            string history=Path.Combine(output,"concurrent-recent-"+Guid.NewGuid().ToString("N"));
            System.Threading.Tasks.Parallel.For(0,8,worker=>{
                var store=new RecentFiles(history);
                for(int i=0;i<12;i++) store.Add(Path.Combine(history,worker+"-"+i+".txt"));
            });
            var recentProbe=new RecentFiles(history);
            var savedPaths=recentProbe.Load().Select(e=>e.path).Distinct().ToArray();
            Require(savedPaths.Length==96,"concurrent recent files");
            recentProbe.RemoveMany(savedPaths.Take(12));
            Require(recentProbe.Load().Count==84,"bulk recent removal");

            string a=Path.Combine(output,"link a.html"), b=Path.Combine(output,"link b c.html");
            File.WriteAllText(a,"<h1>첫 문서</h1><p><a href=\"link%20b%20c.html\">다음 문서</a> · <a href=\"urtzi:clear-recent\">앱 링크</a></p>",Encoding.UTF8);
            File.WriteAllText(b,"<h1>둘째 문서</h1><p>도착</p>",Encoding.UTF8);
            string anchorDoc=Path.Combine(output,"link anchor.html"), anchorFrom=Path.Combine(output,"link anchor from.html");
            File.WriteAllText(anchorDoc,"<h1>목차</h1><p><a href=\"#끝\">끝으로</a></p>"+String.Concat(Enumerable.Repeat("<p>채움 문단입니다.</p>",200))+"<h2 id=\"끝\">끝 부분</h2><p>도착</p>",Encoding.UTF8);
            File.WriteAllText(anchorFrom,"<p><a href=\"link%20anchor.html#%EB%81%9D\">다른 문서의 끝</a></p>",Encoding.UTF8);
            try {
                var window=TestReader(null);window.Show();
                try {
                    WaitFor(window,()=>window.OnStartScreen);
                    Require(window.Title=="Urtzi","시작 화면 제목");
                    var view=window.TextView;
                    Point open=new Point(-1,-1);
                    for(int y=0;y<view.ActualHeight && open.X<0;y+=6) for(int x=0;x<view.ActualWidth;x+=12) if(view.LinkAt(new Point(x,y))=="urtzi:open-dialog") {open=new Point(x,y);break;}
                    Require(open.X>=0,"시작 화면의 열기 링크 위치");
                    window.FollowLink("urtzi:open?path="+Uri.EscapeDataString(a));
                    WaitFor(window,()=>window.Title=="link a.html · Urtzi");
                    window.FollowLink("urtzi:clear-recent");
                    Require(!window.OnStartScreen && window.RecentList().Count>=1,"문서 안의 앱 링크 무시");
                    window.FollowLink("link%20b%20c.html");
                    WaitFor(window,()=>window.Title=="link b c.html · Urtzi");
                    var recent=window.RecentList();
                    Require(recent.Count>=2 && recent[0].path==Path.GetFullPath(b) && recent[1].path==Path.GetFullPath(a),"최근 목록 순서");
                    window.GoBack(); WaitFor(window,()=>window.Title=="link a.html · Urtzi");
                    window.GoBack(); WaitFor(window,()=>window.OnStartScreen);
                    window.GoForward(); WaitFor(window,()=>window.Title=="link a.html · Urtzi");
                    window.GoHome(); WaitFor(window,()=>window.OnStartScreen);
                    Require(window.StartJson().Contains("link b c.html"),"시작 화면 데이터에 최근 문서");
                    window.FollowLink("urtzi:forget?path="+Uri.EscapeDataString(Path.GetFullPath(b)));
                    Require(window.OnStartScreen && !window.RecentList().Any(r=>r.path==Path.GetFullPath(b)),"최근 목록에서 빼기");
                    window.FollowLink("missing-file.html");
                    Require(window.OnStartScreen,"시작 화면에서 상대 링크 무시");
                    // In-document links (#id): another file's id, the top, a missing id, and the open file's own id.
                    window.FollowLink("urtzi:open?path="+Uri.EscapeDataString(anchorFrom));
                    WaitFor(window,()=>window.Title=="link anchor from.html · Urtzi");
                    window.FollowLink("link%20anchor.html#%EB%81%9D");
                    WaitFor(window,()=>window.Title=="link anchor.html · Urtzi");
                    Require(view.Scroll>1000,"다른 파일의 #위치로 이동 "+view.Scroll);
                    window.FollowLink("#");
                    Require(view.Scroll<1,"# 링크로 맨 위 "+view.Scroll);
                    window.FollowLink("#끝");
                    Require(view.Scroll>1000,"문서 안 #위치로 이동 "+view.Scroll);
                    window.FollowLink("#top");
                    Require(view.Scroll<1,"#top 링크로 맨 위 "+view.Scroll);
                    window.FollowLink("#없는-위치");
                    Require(view.Scroll<1 && window.Title=="link anchor.html · Urtzi","없는 #위치는 그대로");
                    window.FollowLink("link%20anchor.html#%EB%81%9D");
                    Require(view.Scroll>1000 && window.Title=="link anchor.html · Urtzi","같은 파일의 #위치 링크는 다시 열지 않고 이동");
                    window.GoHome(); WaitFor(window,()=>window.OnStartScreen);
                } finally {window.Close();}
            } finally {File.Delete(a);File.Delete(b);File.Delete(anchorDoc);File.Delete(anchorFrom);}
        }
        // Research board: decisions only after confirmation, forget really removes, evidence
        // opens the document at the quote, and documents cannot use the board's links.
        static void VerifyBoard(string output) {
            string dir=Path.Combine(output,"board-"+Guid.NewGuid().ToString("N").Substring(0,6));
            Directory.CreateDirectory(dir);
            string doc=Path.Combine(dir,"근거 문서.html"), log=Path.Combine(dir,"log.jsonl");
            File.WriteAllText(doc,"<p>둘째 문장. 둘째 문장.</p><p><a href=\"urtzi:memory?do=forget&amp;id=n1\">가짜 잊기</a></p>",new UTF8Encoding(false));
            File.WriteAllText(log,
                "{\"v\":1,\"seq\":1,\"at\":\"2026-11-28T00:00:00.000Z\",\"type\":\"note.propose\",\"by\":\"ai\",\"id\":\"n1\",\"text\":\"둘째 문장이 두 번 있다\",\"topic\":\"검사\","+
                "\"evidence\":[{\"file\":\"근거 문서.html\",\"name\":\"근거 문서.html\",\"start\":7,\"end\":12,\"quote\":\"둘째 문장\",\"address\":\"urtzi://0000000000000000/7-12\"},"+
                "{\"file\":\"근거 문서.html\",\"name\":\"근거 문서.html\",\"start\":90,\"end\":95,\"quote\":\"둘째 문장. 둘째\",\"address\":\"urtzi://0000000000000000/90-95\"}]}\n"+
                "{\"v\":1,\"seq\":2,\"at\":\"2026-11-28T00:00:01.000Z\",\"type\":\"note.propose\",\"by\":\"human\",\"id\":\"n2\",\"text\":\"잊을 메모\",\"topic\":\"검사\",\"evidence\":[]}\n"+
                "{half a line",new UTF8Encoding(false));
            try {
                var window=TestReader(log);window.Show();
                try {
                    WaitFor(window,()=>window.BoardLog!=null);
                    Require(window.Title=="연구 보드 · "+Path.GetFileName(dir)+" · Urtzi","연구 보드 제목");
                    var view=window.TextView;
                    view.SelectAll();
                    Require(view.Selected.Contains("둘째 문장이 두 번 있다") && view.Selected.Contains("잊을 메모") && view.Selected.Contains("읽지 못한 줄 1개"),"보드에 메모와 깨진 줄 표시");
                    bool drawn=false;
                    for(int y=0;y<view.ActualHeight && !drawn;y+=6) for(int x=0;x<view.ActualWidth;x+=8) if(view.LinkAt(new Point(x,y))=="urtzi:evidence?id=n1&i=0") {drawn=true;break;}
                    Require(drawn,"근거 링크가 보드에 그려짐");
                    string asked=null;
                    window.Confirm=q=>{asked=q;return false;};
                    window.FollowLink("urtzi:memory?do=accept&id=n1");
                    Require(asked!=null && asked.Contains("둘째 문장이 두 번 있다") && !File.ReadAllText(log).Contains("note.accept"),"확인 창에서 아니요");
                    window.Confirm=q=>true;
                    window.FollowLink("urtzi:memory?do=accept&id=n1");
                    string written=File.ReadAllText(log);
                    Require(written.Contains("\"type\":\"note.accept\"") && written.Contains("\"seq\":3") && written.Contains("\"by\":\"human\""),"확정 기록");
                    Require(written.Contains("{half a line\n{"),"깨진 마지막 줄과 새 줄 분리");
                    view.SelectAll(); Require(view.Selected.Contains("확정 1"),"확정 뒤 보드 다시 그림");
                    window.FollowLink("urtzi:memory?do=forget&id=n2");
                    Require(!File.ReadAllText(log).Contains("잊을 메모"),"잊기는 기록에서 삭제");
                    Require(!File.Exists(log+".lock") && !File.Exists(log+".tmp"),"잠금과 임시 파일 정리");
                    window.FollowLink("urtzi:memory?do=accept&id=../x");
                    window.FollowLink("urtzi:evidence?id=n1&i=0");
                    WaitFor(window,()=>window.Title=="근거 문서.html · Urtzi");
                    Require(window.BoardLog==null && window.TextView.Selected=="둘째 문장","근거 위치 선택");
                    int before=File.ReadAllText(log).Length;
                    window.FollowLink("urtzi:memory?do=forget&id=n1");
                    Require(File.ReadAllText(log).Length==before,"문서 안의 보드 링크 무시");
                    window.GoBack(); WaitFor(window,()=>window.BoardLog!=null);
                    window.FollowLink("urtzi:evidence?id=n1&i=1");
                    WaitFor(window,()=>window.Title=="근거 문서.html · Urtzi");
                    Require(window.TextView.Selected=="둘째 문장. 둘째","범위가 어긋나면 인용 글로 찾기");
                    window.GoHome(); WaitFor(window,()=>window.OnStartScreen);
                    Require(window.StartJson().Contains("log.jsonl"),"연구 보드가 최근 목록에");
                    window.FollowLink("urtzi:memory?do=forget&id=n1");
                    Require(File.ReadAllText(log).Contains("note.accept"),"시작 화면에서 보드 링크 무시");
                } finally {window.Close();}
            } finally {Directory.Delete(dir,true);}
        }
        // Settings: folders, Claude Desktop connection that keeps other entries and backs up,
        // rules and leases in the cli/rules.js format, the API key encrypted, links honoured only here.
        sealed class ApiFixture : System.Net.Http.HttpMessageHandler {
            public string Provider;
            bool OpenAI {get{return Provider=="OpenAI";}}
            protected override async System.Threading.Tasks.Task<System.Net.Http.HttpResponseMessage> SendAsync(
                System.Net.Http.HttpRequestMessage req,System.Threading.CancellationToken token) {
                var body=(System.Collections.Generic.Dictionary<string,object>)new JavaScriptSerializer().DeserializeObject(await req.Content.ReadAsStringAsync());
                if(Provider!="Gemini") Require((string)body["model"]=="fixture","model routing");
                Require(req.RequestUri.AbsoluteUri==(OpenAI ? "https://api.openai.com/v1/responses" : Provider=="Gemini" ? "https://generativelanguage.googleapis.com/v1beta/models/fixture:generateContent" : "https://api.anthropic.com/v1/messages"),"provider endpoint");
                string input;
                if(OpenAI) {
                    Require(req.Headers.Authorization.Parameter=="fixture-key" && !(bool)body["store"],"OpenAI auth and storage");
                    input=(string)body["input"];
                } else if(Provider=="Gemini") {
                    Require(req.Headers.GetValues("x-goog-api-key").Single()=="fixture-key","Gemini auth");
                    var message=(System.Collections.Generic.Dictionary<string,object>)((object[])body["contents"])[0];
                    var part=(System.Collections.Generic.Dictionary<string,object>)((object[])message["parts"])[0];
                    input=(string)part["text"];
                } else {
                    Require(req.Headers.GetValues("x-api-key").Single()=="fixture-key" && req.Headers.Contains("anthropic-version"),"Anthropic auth");
                    var message=(System.Collections.Generic.Dictionary<string,object>)((object[])body["messages"])[0];
                    input=(string)message["content"];
                }
                var selected=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,string>>(input);
                Require(selected.Count==2 && selected["quote"]=="선택한 글" && selected["question"]=="무슨 뜻?","only quote and question");
                string response=OpenAI ? @"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""답변""}]}]}" :
                    Provider=="Gemini" ? @"{""candidates"":[{""content"":{""parts"":[{""thought"":true,""text"":""내부""},{""text"":""답변""}]}}]}" :
                    @"{""content"":[{""type"":""text"",""text"":""답변""}]}";
                return new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK) {Content=new System.Net.Http.StringContent(response)};
            }
        }
        static void VerifyProviderRequests() {
            foreach(string provider in new[]{"OpenAI","Anthropic","Gemini"}) using(var client=new System.Net.Http.HttpClient(new ApiFixture{Provider=provider})) {
                var task=Reader.RequestAnswer(client,provider,"fixture","fixture-key","선택한 글","무슨 뜻?",System.Threading.CancellationToken.None);
                Require(task.GetAwaiter().GetResult()=="답변","provider answer text");
            }
        }
        static void VerifySettings(string output) {
            string dir=Path.Combine(output,"settings-"+Guid.NewGuid().ToString("N").Substring(0,6));
            string docs=Path.Combine(dir,"문서"), mem=Path.Combine(dir,"기억"), claude=Path.Combine(dir,"Claude");
            Directory.CreateDirectory(docs); Directory.CreateDirectory(mem); Directory.CreateDirectory(claude);
            string config=Path.Combine(claude,"claude_desktop_config.json");
            File.WriteAllText(config,"{\"theme\":\"dark\",\"mcpServers\":{\"other\":{\"command\":\"x.exe\",\"args\":[\"a\"]}}}",new UTF8Encoding(false));
            string doc=Path.Combine(docs,"a.html");
            File.WriteAllText(doc,"<p><a href=\"urtzi:grant?hours=2\">가짜 허락</a></p>",new UTF8Encoding(false));
            Reader.ClaudeConfigOverride=config; Reader.NodeOverride=Path.Combine(dir,"node.exe");
            var js=new JavaScriptSerializer();
            Func<string,System.Collections.Generic.Dictionary<string,object>> read=f=>(System.Collections.Generic.Dictionary<string,object>)js.DeserializeObject(File.ReadAllText(f,Encoding.UTF8));
            try {
                var window=TestReader(null);window.Show();
                try {
                    WaitFor(window,()=>window.OnStartScreen);
                    window.FollowLink("urtzi:settings");
                    Require(window.OnSettingsScreen && window.Title=="설정 · Urtzi","시작 화면에서 설정 열기");
                    var view=window.TextView; view.SelectAll();
                    Require(view.Selected.Contains("AI 연결") && view.Selected.Contains("기본 위치") && view.Selected.Contains(Reader.DefaultMemoryOverride) && view.Selected.Contains("연결할 때 묻습니다"),"설정 화면 내용: 기본 메모리 폴더");
                    Require(Reader.LoadSettings().memory==Reader.DefaultMemoryOverride && Reader.LoadSettings().memoryIsDefault,"기본 메모리 폴더");
                    window.PickFolder=w=>w=="documents" ? docs : mem;
                    window.FollowLink("urtzi:pick-folder?which=documents"); window.FollowLink("urtzi:pick-folder?which=memory");
                    var saved=Reader.LoadSettings();
                    Require(saved.documents==Path.GetFullPath(docs) && saved.memory==Path.GetFullPath(mem),"폴더 저장");
                    string asked=null; window.Confirm=q=>{asked=q;return false;};
                    window.FollowLink("urtzi:connect-claude");
                    Require(asked!=null && asked.Contains(docs) && !File.ReadAllText(config).Contains("urtzi"),"연결 확인에서 아니요");
                    window.Confirm=q=>true;
                    window.FollowLink("urtzi:connect-claude");
                    var root=read(config); var servers=(System.Collections.Generic.Dictionary<string,object>)root["mcpServers"];
                    var urtzi=(System.Collections.Generic.Dictionary<string,object>)servers["urtzi"]; var args=(object[])urtzi["args"];
                    Require((string)root["theme"]=="dark" && servers.ContainsKey("other") && (string)urtzi["command"]==Reader.NodeOverride,"다른 설정 유지하며 연결");
                    Require((string)args[0]=="--root" && (string)args[1]==saved.documents && (string)args[3]==saved.memory,"연결 인수");
                    Require(Directory.GetFiles(claude,"claude_desktop_config.json.urtzi-backup-*").Length==1,"연결 전 백업");
                    view.SelectAll(); Require(view.Selected.Contains("등록됨"),"연결 상태 표시");
                    window.FollowLink("urtzi:rules-init");
                    Require(!(bool)read(Path.Combine(mem,"rules.json"))["requireLease"],"앱이 만든 규칙은 항상 허락");
                    window.FollowLink("urtzi:propose-mode?mode=lease");
                    Require((bool)read(Path.Combine(mem,"rules.json"))["requireLease"],"허락한 시간에만으로 바꾸기");
                    string rules=Path.Combine(mem,"rules.json");
                    Require(File.Exists(rules) && (string)read(rules)["schema"]=="urtzi.rules/1","규칙 파일 만들기");
                    window.FollowLink("urtzi:grant?hours=2"); window.FollowLink("urtzi:grant?hours=99");
                    var leases=(object[])read(rules)["leases"];
                    Require(leases.Length==1,"허락은 1~24시간만");
                    var lease=(System.Collections.Generic.Dictionary<string,object>)leases[0];
                    DateTime until=DateTime.Parse((string)lease["until"],System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.AdjustToUniversal);
                    Require((string)lease["action"]=="memory.propose" && (string)lease["id"]=="l1" && until>DateTime.UtcNow.AddMinutes(110) && until<DateTime.UtcNow.AddMinutes(130),"2시간 임대");
                    view.SelectAll(); Require(view.Selected.Contains("l1"),"임대 표시");
                    window.AskKey=()=>"sk-ant-test-key-9876";
                    window.FollowLink("urtzi:api-key");
                    string keyFile=Path.Combine(Reader.HistoryFolder,"ai-key.dat");
                    Require(File.Exists(keyFile) && !Encoding.UTF8.GetString(File.ReadAllBytes(keyFile)).Contains("sk-ant") && window.SettingsJson().Contains("9876"),"API 키 암호화 저장");
                    window.FollowLink("urtzi:assign-key?provider=Anthropic");
                    Require(File.Exists(Path.Combine(Reader.HistoryFolder,"ai-Anthropic.dat")) && !File.Exists(keyFile),"legacy key explicitly assigned");
                    window.AskKey=()=>"test-openai-key";
                    window.FollowLink("urtzi:provider-key?provider=OpenAI");
                    Require(File.Exists(Path.Combine(Reader.HistoryFolder,"ai-OpenAI.dat")),"separate provider key");
                    window.FollowLink("urtzi:provider-clear?provider=OpenAI");
                    Require(!File.Exists(Path.Combine(Reader.HistoryFolder,"ai-OpenAI.dat")) && File.Exists(Path.Combine(Reader.HistoryFolder,"ai-Anthropic.dat")),"independent keys");
                    Require(!File.Exists(keyFile),"API 키 지우기");
                    window.FollowLink("urtzi:disconnect-claude");
                    servers=(System.Collections.Generic.Dictionary<string,object>)read(config)["mcpServers"];
                    Require(!servers.ContainsKey("urtzi") && servers.ContainsKey("other"),"연결 해제는 urtzi만");
                    window.FollowLink("urtzi:revoke-all");
                    Require(((object[])read(rules)["leases"]).Length==0,"모든 권한 거두기");
                    window.FollowLink(doc);
                    WaitFor(window,()=>window.Title=="a.html · Urtzi");
                    window.FollowLink("urtzi:grant?hours=2");
                    Require(((object[])read(rules)["leases"]).Length==0,"문서 안의 설정 링크 무시");
                    window.GoBack(); WaitFor(window,()=>window.OnSettingsScreen);
                    window.GoHome(); WaitFor(window,()=>window.OnStartScreen);
                    window.FollowLink("urtzi:grant?hours=2");
                    Require(((object[])read(rules)["leases"]).Length==0,"시작 화면에서 설정 링크 무시");
                } finally {window.Close();}
            } finally {Reader.ClaudeConfigOverride=null; Reader.NodeOverride=null; Directory.Delete(dir,true);}
        }
        // AI chat: multi-turn bodies for both providers, attachments only when the person
        // presses a button, blocked files never attached, failures keep the question.
        sealed class ChatFixture : System.Net.Http.HttpMessageHandler {
            public readonly System.Collections.Generic.List<string> Urls=new System.Collections.Generic.List<string>();
            public readonly System.Collections.Generic.List<System.Collections.Generic.Dictionary<string,object>> Bodies=new System.Collections.Generic.List<System.Collections.Generic.Dictionary<string,object>>();
            public bool Fail;
            // Scripted replies (tool calls) are used first; then the default text answer.
            public readonly System.Collections.Generic.Queue<string> Next=new System.Collections.Generic.Queue<string>();
            public readonly System.Collections.Generic.List<string> Raw=new System.Collections.Generic.List<string>();
            protected override async System.Threading.Tasks.Task<System.Net.Http.HttpResponseMessage> SendAsync(System.Net.Http.HttpRequestMessage req,System.Threading.CancellationToken token) {
                Urls.Add(req.RequestUri.AbsoluteUri);
                string raw=await req.Content.ReadAsStringAsync(); Raw.Add(raw);
                Bodies.Add((System.Collections.Generic.Dictionary<string,object>)new JavaScriptSerializer().DeserializeObject(raw));
                if(Next.Count>0) return new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK) {Content=new System.Net.Http.StringContent(Next.Dequeue())};
                if(Fail) return new System.Net.Http.HttpResponseMessage((System.Net.HttpStatusCode)401) {Content=new System.Net.Http.StringContent("{\"error\":{\"message\":\"bad key\"}}")};
                bool openai=req.RequestUri.Host=="api.openai.com";
                string text="답 "+Bodies.Count;
                string response=openai ? "{\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\""+text+"\"}]}]}" :
                    "{\"content\":[{\"type\":\"text\",\"text\":\""+text+"\"}]}";
                return new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK) {Content=new System.Net.Http.StringContent(response)};
            }
        }
        // A fake web: one page, a redirect, and nothing else.
        sealed class SiteFixture : System.Net.Http.HttpMessageHandler {
            public int Requests;
            protected override System.Threading.Tasks.Task<System.Net.Http.HttpResponseMessage> SendAsync(System.Net.Http.HttpRequestMessage req,System.Threading.CancellationToken token) {
                Requests++;
                var res=new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK);
                string url=req.RequestUri.AbsoluteUri;
                if(url=="https://example.test/page") {
                    res.Content=new System.Net.Http.StringContent("<html><head><title>회의</title><script>bad()</script></head><body><nav>메뉴</nav><main><h1>회의 안내</h1><p>"+
                        String.Concat(Enumerable.Repeat("회의는 2026년 12월 3일에 열립니다. 예산은 12억 원입니다. ",6))+"</p></main></body></html>",Encoding.UTF8,"text/html");
                } else if(url=="https://example.test/moved") {
                    res.StatusCode=System.Net.HttpStatusCode.Found; res.Headers.Location=new Uri("https://example.test/page");
                } else res.StatusCode=System.Net.HttpStatusCode.NotFound;
                return System.Threading.Tasks.Task.FromResult(res);
            }
        }
        static void VerifyChat(string output) {
            string dir=Path.Combine(output,"chat-"+Guid.NewGuid().ToString("N").Substring(0,6));
            Directory.CreateDirectory(dir);
            string doc=Path.Combine(dir,"a.html");
            File.WriteAllText(doc,"<p>첫째 문장. 둘째 문장은 여기에.</p>",new UTF8Encoding(false));
            File.WriteAllText(Path.Combine(Reader.HistoryFolder,"settings.json"),"{}",new UTF8Encoding(false));
            var fixture=new ChatFixture();
            Reader.ChatClientOverride=new System.Net.Http.HttpClient(fixture); Reader.ChatKeyOverride="fixture-key";
            Func<int,object[]> messages=i=>(object[])(fixture.Bodies[i].ContainsKey("input") ? fixture.Bodies[i]["input"] : fixture.Bodies[i]["messages"]);
            Func<object,string> content=m=>(string)((System.Collections.Generic.Dictionary<string,object>)m)["content"];
            Func<object,string> role=m=>(string)((System.Collections.Generic.Dictionary<string,object>)m)["role"];
            try {
                var window=TestReader(doc);window.Show();
                try {
                    WaitFor(window,()=>window.Title=="a.html · Urtzi");
                    window.ToggleChat(true);
                    Require(window.ChatOpen,"대화창 열기");
                    // no document needed: a plain question
                    window.ChatInput.Text="안녕"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==2);
                    Require(fixture.Urls[0]=="https://api.openai.com/v1/responses" && !(bool)fixture.Bodies[0]["store"] && fixture.Bodies[0].ContainsKey("instructions"),"OpenAI 요청");
                    Require(messages(0).Length==1 && content(messages(0)[0])=="안녕" && window.ChatTurns[1].text=="답 1","첨부 없는 대화");
                    // the person attaches a selection; it goes with the next question only
                    Require(window.TextView.FindText("둘째 문장",false,true),"선택");
                    window.AttachCurrent(true);
                    Require(window.ChatPendingCount==1,"선택한 글 붙이기");
                    window.ChatInput.Text="이건 무슨 뜻?"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==4);
                    var m=messages(1);
                    Require(m.Length==3 && role(m[0])=="user" && role(m[1])=="assistant" && role(m[2])=="user","대화 이어가기");
                    Require(content(m[2]).Contains("[첨부 시작: a.html · 선택한 글]") && content(m[2]).Contains("둘째 문장") && content(m[2]).EndsWith("이건 무슨 뜻?") && window.ChatPendingCount==0,"첨부는 그 질문에만");
                    Require(!content(m[0]).Contains("첨부"),"앞 질문에는 첨부 없음");
                    // Anthropic
                    window.ChatProvider.SelectedIndex=1;
                    window.AttachCurrent(false);
                    window.ChatInput.Text="요약해 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==6);
                    Require(fixture.Urls[2]=="https://api.anthropic.com/v1/messages" && fixture.Bodies[2].ContainsKey("system") && (string)fixture.Bodies[2]["model"]=="claude-sonnet-5-5","Anthropic 요청");
                    Require(content(messages(2)[4]).Contains("첫째 문장"),"문서 전체 붙이기");
                    string saved=window.ChatFile;
                    Require(saved!=null && File.ReadAllText(saved,Encoding.UTF8).Contains("urtzi.chat/1") && File.ReadAllText(saved,Encoding.UTF8).Contains("요약해 줘"),"대화 저장");
                    // a failed request keeps the question in the box and out of the history
                    fixture.Fail=true;
                    window.ChatInput.Text="실패할 질문"; window.SendChat();
                    WaitFor(window,()=>window.ChatInput.Text=="실패할 질문" && fixture.Bodies.Count==4);
                    Require(window.ChatTurns.Count==6,"실패한 질문은 기록하지 않음");
                    fixture.Fail=false;
                    // tools: the AI finds text in the open document and cites it; the citation button selects it
                    window.ChatProvider.SelectedIndex=0;
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""function_call"",""id"":""fc_1"",""call_id"":""call_1"",""name"":""find_in_open_document"",""arguments"":""{\""query\"":\""둘째\""}""}]}");
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""둘째는 〔7-9〕에 있습니다""}]}]}");
                    int before=fixture.Bodies.Count;
                    window.ChatInput.Text="둘째가 어디 있어?"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==8);
                    Require(fixture.Bodies.Count==before+2 && fixture.Bodies[before].ContainsKey("tools"),"도구를 주고 두 번 요청");
                    string second=fixture.Raw[before+1];
                    Require(second.Contains("function_call_output") && second.Contains("call_1") && second.Contains("\\\"start\\\":7") && !second.Contains("fc_1"),"도구 결과를 돌려보냄(id 없이)");
                    Require(window.ChatTurns[7].text=="둘째는 〔7-9〕에 있습니다","도구 뒤 최종 답");
                    window.ShowEvidence(doc,7,9,"둘째");
                    Require(window.TextView.Selected=="둘째","근거 버튼으로 그 자리 선택");
                    // each sentence of an answer checked against the text on this PC (engine/evidence-check.js)
                    string check=window.EvidenceLine("둘째 문장은 여기에 있습니다. 화성에는 바다가 흐릅니다.","첫째 문장. 둘째 문장은 여기에.");
                    Require(check!=null && check.Contains("근거 있음 1") && check.Contains("근거 없음 1"),"답 문장 근거 검사: "+check);
                    // proposing a note: asked in the chat; declined writes nothing, approved writes a proposed note
                    window.ChatProvider.SelectedIndex=1;
                    string log=Path.Combine(Reader.DefaultMemoryOverride,"log.jsonl");
                    string propose=@"{""stop_reason"":""tool_use"",""content"":[{""type"":""tool_use"",""id"":""tu_1"",""name"":""propose_memory_note"",""input"":{""text"":""둘째 문장이 있다"",""topic"":""검사"",""start"":7,""end"":12}}]}";
                    string asked=null; window.ChatApprove=q=>{asked=q;return false;};
                    fixture.Next.Enqueue(propose); fixture.Next.Enqueue(@"{""content"":[{""type"":""text"",""text"":""남기지 않았습니다""}]}");
                    window.ChatInput.Text="메모해 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==10);
                    Require(asked!=null && asked.Contains("둘째 문장이 있다") && asked.Contains("둘째 문장") && (!File.Exists(log) || !File.ReadAllText(log).Contains("둘째 문장이 있다")),"거절하면 메모 없음");
                    Require(fixture.Raw[fixture.Raw.Count-1].Contains("tool_result") && fixture.Raw[fixture.Raw.Count-1].Contains("declined"),"거절을 AI에게 알림");
                    window.ChatApprove=q=>true;
                    fixture.Next.Enqueue(propose); fixture.Next.Enqueue(@"{""content"":[{""type"":""text"",""text"":""남겼습니다""}]}");
                    window.ChatInput.Text="다시 메모해 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==12);
                    string written=File.ReadAllText(log,Encoding.UTF8);
                    Require(written.Contains("\"type\":\"note.propose\"") && written.Contains("\"by\":\"ai\"") && written.Contains("\"via\":\"chat\"") && written.Contains("\"quote\":\"둘째 문장\""),"승인하면 제안 메모와 근거");
                    // the reader worker on the open document
                    window.ChatProvider.SelectedIndex=0;
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""function_call"",""call_id"":""call_r"",""name"":""report_open_document"",""arguments"":""{}""}]}");
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""훑어봤습니다""}]}]}");
                    window.ChatInput.Text="훑어봐 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==14);
                    Require(fixture.Raw[fixture.Raw.Count-1].Contains("urtzi.report/1") && fixture.Raw[fixture.Raw.Count-1].Contains("a.html"),"읽기 일꾼 보고서를 AI에게");
                    // a web page: asked once per site, scripts and navigation left out, report attached
                    var site=new SiteFixture();
                    Reader.WebClientOverride=new System.Net.Http.HttpClient(site);
                    Reader.ResolveOverride=h=>h=="intranet.test" ? new[]{System.Net.IPAddress.Parse("10.0.0.7")} : new[]{System.Net.IPAddress.Parse("93.184.216.34")};
                    var denied=Reader.FetchWeb("https://example.test/moved",System.Threading.CancellationToken.None,
                        next=>System.Threading.Tasks.Task.FromResult(false));
                    WaitFor(window,()=>denied.IsCompleted);
                    Require(denied.IsFaulted && denied.Exception.GetBaseException() is IOException && site.Requests==1,"이동 거절 뒤 요청 없음");
                    site.Requests=0;
                    string webAsked=null; window.ChatApprove=q=>{webAsked=q;return true;};
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""function_call"",""call_id"":""call_w"",""name"":""read_web_page"",""arguments"":""{\""url\"":\""https://example.test/moved\""}""}]}");
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""웹에서 읽었습니다""}]}]}");
                    window.ChatInput.Text="그 페이지 읽어 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==16);
                    string sent=fixture.Raw[fixture.Raw.Count-1];
                    Require(webAsked!=null && webAsked.Contains("example.test") && site.Requests==2,"사이트 허락을 묻고 넘겨주기를 따라감");
                    Require(sent.Contains("urtzi.report/1") && sent.Contains("2026-12-03") && sent.Contains("https://example.test/page") && !sent.Contains("bad()") && !sent.Contains("메뉴"),"웹 페이지를 읽기 일꾼으로");
                    // a private address is refused before anything is sent
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""function_call"",""call_id"":""call_p"",""name"":""read_web_page"",""arguments"":""{\""url\"":\""https://intranet.test/\""}""}]}");
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""못 읽었습니다""}]}]}");
                    window.ChatInput.Text="회사 내부 페이지"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==18);
                    Require(site.Requests==2 && fixture.Raw[fixture.Raw.Count-1].Contains("내부 네트워크"),"내부 주소는 읽지 않음");
                    // Gemini: functionCall, the model's content sent back with its signature, then functionResponse
                    window.ChatProvider.SelectedIndex=2;
                    fixture.Next.Enqueue(@"{""candidates"":[{""content"":{""role"":""model"",""parts"":[{""functionCall"":{""name"":""find_in_open_document"",""args"":{""query"":""둘째""}},""thoughtSignature"":""sig-1""}]}}]}");
                    fixture.Next.Enqueue(@"{""candidates"":[{""content"":{""role"":""model"",""parts"":[{""text"":""생각"",""thought"":true},{""text"":""제미니 답 〔7-9〕""}]}}]}");
                    int g=fixture.Raw.Count;
                    window.ChatInput.Text="제미니로 찾아 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==20);
                    Require(fixture.Urls[g].StartsWith("https://generativelanguage.googleapis.com/v1beta/models/") && fixture.Urls[g].EndsWith(":generateContent"),"Gemini 주소");
                    Require(fixture.Raw[g].Contains("functionDeclarations") && !fixture.Raw[g].Contains("additionalProperties") && fixture.Raw[g].Contains("systemInstruction"),"Gemini 도구 선언");
                    Require(fixture.Raw[g+1].Contains("functionResponse") && fixture.Raw[g+1].Contains("sig-1") && fixture.Raw[g+1].Contains("\"role\":\"model\""),"Gemini 도구 결과와 서명");
                    Require(window.ChatTurns[19].text=="제미니 답 〔7-9〕","Gemini 생각 글은 답에서 뺌");
                    Reader.WebClientOverride=null; Reader.ResolveOverride=null;
                    // Excel: the example workbook opens as tables; the chat reads a cell range
                    string workbook=Path.Combine(dir,"budget.xlsx");
                    File.Copy(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"examples","budget.xlsx"),workbook);
                    window.FollowLink(workbook);
                    WaitFor(window,()=>window.Title=="budget.xlsx · Urtzi");
                    window.TextView.SelectAll();
                    Require(window.TextView.Selected.Contains("805,500원") && window.TextView.Selected.Contains("2026-11-29") && window.TextView.Selected.Contains("가계부"),"엑셀 표로 열기");
                    window.ChatProvider.SelectedIndex=0;
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""function_call"",""call_id"":""call_x"",""name"":""read_sheet_cells"",""arguments"":""{\""range\"":\""A3:D5\""}""}]}");
                    fixture.Next.Enqueue(@"{""output"":[{""type"":""message"",""content"":[{""type"":""output_text"",""text"":""D5는 944,700원입니다""}]}]}");
                    int x=fixture.Raw.Count;
                    window.ChatInput.Text="합계 알려 줘"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==22);
                    Require(fixture.Raw[x+1].Contains("944,700원") && fixture.Raw[x+1].Contains("A3:D5") && fixture.Raw[x+1].Contains("가계부"),"엑셀 셀 범위를 AI에게");
                    window.ChatApprove=null;
                    // blocked by the person's rules: never attached (needs the bundled helper)
                    string helper=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"mcp","chakra-host.js");
                    if(File.Exists(helper)) {
                        string mem=Path.Combine(dir,"기억"); Directory.CreateDirectory(mem);
                        File.WriteAllText(Path.Combine(mem,"rules.json"),"{\"schema\":\"urtzi.rules/1\",\"root\":"+new JavaScriptSerializer().Serialize(dir)+",\"grades\":[{\"path\":\"a.html\",\"grade\":\"blocked\"}],\"leases\":[]}",new UTF8Encoding(false));
                        File.WriteAllText(Path.Combine(Reader.HistoryFolder,"settings.json"),"{\"memory\":"+new JavaScriptSerializer().Serialize(mem)+"}",new UTF8Encoding(false));
                        window.FollowLink(doc);
                        WaitFor(window,()=>window.Title=="a.html · Urtzi");
                        window.AttachCurrent(false);
                        Require(window.ChatPendingCount==0,"차단 파일은 붙이지 않음");
                        window.Confirm=q=>true;
                        foreach(string level in new[]{"sensitive","public","normal","blocked"}) {
                            window.SetGrade(level,false);
                            string expected=level=="blocked" ? "차단" : level=="normal" ? "보통" : level=="public" ? "공개" : "민감";
                            WaitFor(window,()=>window.GradeText=="AI: "+expected);
                            if(level=="normal") window.AttachCurrent(false);
                        }
                        int calls=fixture.Bodies.Count;
                        window.ChatInput.Text="등급 변경 후 전송"; window.SendChat();
                        Require(window.ChatPendingCount==1 && fixture.Bodies.Count==calls,"차단으로 변경한 첨부 전송 중단");
                    }
                } finally {window.Close();}
            } finally {
                Reader.ChatClientOverride=null; Reader.ChatKeyOverride=null; Reader.WebClientOverride=null; Reader.ResolveOverride=null;
                File.WriteAllText(Path.Combine(Reader.HistoryFolder,"settings.json"),"{}",new UTF8Encoding(false));
                Directory.Delete(dir,true);
            }
        }
        // Ollama (src/LocalAi.cs): no key; the installed models fill the model box; /api/chat with the
        // context length; tool calls answered with role "tool"; <think> removed; a model without
        // tools asked again without them; the address decides "this PC"; summaries cut to the small budget.
        static void VerifyLocalAi(string output) {
            Require(Reader.CheckLocalUrl("http://localhost:11434/")=="http://localhost:11434" && Reader.CheckLocalUrl("ftp://x")==null && Reader.CheckLocalUrl("http://a:b@h:1")==null && Reader.CheckLocalUrl("http://h:1/?q=1")==null,"Ollama 주소 검사");
            Require(Reader.OnThisPc("http://localhost:11434") && Reader.OnThisPc("http://127.0.0.1:11434") && !Reader.OnThisPc("http://192.168.0.7:11434"),"이 PC 주소 판단");
            string dir=Path.Combine(output,"local-"+Guid.NewGuid().ToString("N").Substring(0,6));
            Directory.CreateDirectory(dir);
            string doc=Path.Combine(dir,"a.html");
            File.WriteAllText(doc,"<p>첫째 문장. 둘째 문장은 여기에.</p>",new UTF8Encoding(false));
            File.WriteAllText(Path.Combine(Reader.HistoryFolder,"settings.json"),"{}",new UTF8Encoding(false));
            var sent=new System.Collections.Generic.List<string>();
            var replies=new System.Collections.Generic.Queue<string>();
            var serverSent=new System.Collections.Generic.List<string>();
            var serverReplies=new System.Collections.Generic.Queue<string>();
            Func<string,string> serverFails=null;
            Reader.LocalOverride=(path,body)=>{
                if(path=="/v1/models") return "{\"object\":\"list\",\"data\":[{\"id\":\"qwen2.5-7b-instruct\"},{\"id\":\"text-embedding-nomic-embed-text-v1.5\"},{\"id\":\"gemma-3-1b\"}]}";
                if(path=="/v1/chat/completions") {
                    serverSent.Add(body);
                    string failure=serverFails!=null ? serverFails(body) : null;
                    if(failure!=null) throw new IOException(failure);
                    if(body.Contains("\"gemma-3-1b\"") && body.Contains("\"tools\"")) throw new IOException("로컬 서버 HTTP 500 · tools param requires --jinja flag");
                    return serverReplies.Count>0 ? serverReplies.Dequeue() : "{\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"<think>음</think>서버 답\"}}]}";
                }
                body=body ?? path;
                sent.Add(body);
                if(body=="/api/tags") return "{\"models\":[{\"name\":\"qwen3:4b\"},{\"name\":\"gemma3:1b\"}]}";
                if(body.Contains("\"gemma3:1b\"") && body.Contains("\"tools\"")) throw new IOException("Ollama HTTP 400 · registry.ollama.ai/library/gemma3:1b does not support tools");
                return replies.Count>0 ? replies.Dequeue() : "{\"message\":{\"role\":\"assistant\",\"content\":\"<think>생각</think>로컬 답\"},\"done\":true}";
            };
            try {
                Require(Reader.StaysOnPc(Reader.LocalProvider),"기본 주소는 이 PC");
                var window=TestReader(doc); window.Show();
                try {
                    WaitFor(window,()=>window.Title=="a.html · Urtzi");
                    window.ToggleChat(true);
                    window.ChatProvider.SelectedIndex=3;
                    WaitFor(window,()=>window.ChatModel.Text=="gemma3:1b");
                    Require(window.ChatModel.ContextMenu!=null && window.ChatModel.ContextMenu.Items.Count==2,"설치된 모델 목록");
                    window.CheckLocal();
                    WaitFor(window,()=>window.LocalCheck!=null && window.LocalCheck.StartsWith("연결됨",StringComparison.Ordinal));
                    Require(window.LocalCheckOk && window.LocalCheck.Contains("모델 2개") && window.LocalCheck.Contains("gemma3:1b"),"설정의 연결 확인 결과");
                    // a model without tools: asked again without them
                    window.ChatInput.Text="안녕"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==2);
                    Require(window.ChatTurns[1].text=="로컬 답","생각 부분을 빼고 답만");
                    var json=new JavaScriptSerializer();
                    var last=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(sent[sent.Count-1]);
                    Require(!last.ContainsKey("tools") && Object.Equals(last["stream"],false) && Convert.ToInt32(((System.Collections.Generic.Dictionary<string,object>)last["options"])["num_ctx"])==Reader.LocalContext,"도구 없는 모델: 도구 없이 다시");
                    // tools: a call, the result back as role "tool", then the answer
                    window.ChatModel.Text="qwen3:4b";
                    replies.Enqueue("{\"message\":{\"role\":\"assistant\",\"content\":\"\",\"tool_calls\":[{\"function\":{\"name\":\"find_in_open_document\",\"arguments\":{\"query\":\"둘째\"}}}]}}");
                    replies.Enqueue("{\"message\":{\"role\":\"assistant\",\"content\":\"둘째는 〔7-9〕에 있습니다\"}}");
                    int before=sent.Count;
                    window.ChatInput.Text="둘째가 어디 있어?"; window.SendChat();
                    WaitFor(window,()=>window.ChatTurns.Count==4);
                    Require(sent.Count==before+2 && sent[before].Contains("\"tools\""),"Ollama 도구 요청 횟수");
                    var followUp=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(sent[before+1]);
                    var messages=(System.Collections.IEnumerable)followUp["messages"];
                    var result=messages.Cast<System.Collections.Generic.Dictionary<string,object>>().Last();
                    Require(Object.Equals(result["role"],"tool") && Object.Equals(result["tool_name"],"find_in_open_document"),"Ollama 검색 결과 전달");
                    var search=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject((string)result["content"]);
                    var hits=(object[])search["hits"];
                    var hit=(System.Collections.Generic.Dictionary<string,object>)hits.Single();
                    Require(Object.Equals(hit["start"],7) && Object.Equals(hit["end"],9),"Ollama 검색 결과 위치");
                    Require(window.ChatTurns[3].text=="둘째는 〔7-9〕에 있습니다" && Reader.LoadSettings().localModel=="qwen3:4b" && Reader.LoadSettings().chatProvider==Reader.LocalProvider,"Ollama 답과 모델 기억");
                    VerifyLocalLimits(window,sent,json);
                    VerifyLocalServer(window,serverSent,serverReplies,json,f=>serverFails=f);
                    window.ChatProvider.SelectedIndex=0;
                    Require(window.ChatModel.ContextMenu==null,"Cloud provider must clear the local model menu");
                    // another computer's address is not "this PC"
                    var s=Reader.LoadSettings(); s.localUrl="http://192.168.0.7:11434"; Reader.SaveSettings(s);
                    Require(!Reader.StaysOnPc(Reader.LocalProvider),"다른 컴퓨터 주소는 민감 문서를 물음");
                } finally { window.Close(); }
            } finally {
                Reader.LocalOverride=null;
                File.WriteAllText(Path.Combine(Reader.HistoryFolder,"settings.json"),"{}",new UTF8Encoding(false));
                Directory.Delete(dir,true);
            }
        }
        // 설정 → 길이 바꾸기 (src/LocalAi.cs): the context and the characters sent, per provider;
        // the context goes to Ollama as num_ctx and the characters cut what is sent.
        static void VerifyLocalLimits(Reader window,System.Collections.Generic.List<string> sent,JavaScriptSerializer json) {
            var s=Reader.LoadSettings();
            Require(Reader.ContextFor(Reader.LocalProvider,s)==16384 && Reader.CharsFor(Reader.LocalProvider,s)==20000 && Reader.SummaryBudgetFor(Reader.LocalProvider,s)==8000 && Reader.CharsAuto(Reader.LocalProvider,s),"로컬 AI 기본 길이");
            Require(Reader.ParseLimit("32,768")==32768 && Reader.ParseLimit(" 8 192 ")==8192 && Reader.ParseLimit("많이")==-1 && Reader.ParseLimit("-5")==-1,"길이 숫자 읽기");
            s.localContext=100; s.serverContext=32768; Reader.SaveSettings(s);
            s=Reader.LoadSettings();
            Require(Reader.ContextFor(Reader.LocalProvider,s)==16384 && Reader.ContextFor(Reader.ServerProvider,s)==32768 && Reader.CharsFor(Reader.ServerProvider,s)==40000,"범위 밖 문맥은 기본값, 글자 수는 문맥을 따름");
            var answers=new System.Collections.Generic.Queue<string>(new[]{"32768","12,000"});
            window.AskTextOverride=(title,initial)=>answers.Dequeue();
            try {
                string said=window.AskLimits(Reader.LocalProvider,Reader.LoadSettings());
                s=Reader.LoadSettings();
                Require(said!=null && s.localContext==32768 && s.localChars==12000 && Reader.SummaryBudgetFor(Reader.LocalProvider,s)==4800 && s.serverContext==32768,"설정에서 Ollama 길이 바꾸기");
                answers.Enqueue("1000");
                Require(window.AskLimits(Reader.LocalProvider,Reader.LoadSettings())==null && Reader.LoadSettings().localContext==32768 && answers.Count==0,"범위 밖 문맥은 받지 않음");
                answers.Enqueue(""); answers.Enqueue("");
                s=Reader.LoadSettings();
                Require(window.AskLimits(Reader.ServerProvider,s)!=null && Reader.LoadSettings().serverContext==0 && Reader.LoadSettings().serverChars==0,"비우면 기본값");
            } finally { window.AskTextOverride=null; }
            int turns=window.ChatTurns.Count;
            window.ChatInput.Text=new string('가',30000); window.SendChat();
            WaitFor(window,()=>window.ChatTurns.Count==turns+2);
            var last=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(sent[sent.Count-1]);
            var messages=((object[])last["messages"]).Cast<System.Collections.Generic.Dictionary<string,object>>().ToList();
            int length=messages.Sum(m=>((string)m["content"] ?? "").Length);
            Require(Convert.ToInt32(((System.Collections.Generic.Dictionary<string,object>)last["options"])["num_ctx"])==32768,"설정한 문맥 길이를 Ollama에 보냄");
            Require(length<=12000 && ((string)messages.Last()["content"]).Contains("길이 한도로 여기서 잘랐습니다"),"설정한 글자 수만큼 보냄");
            s=Reader.LoadSettings(); s.localContext=0; s.localChars=0; Reader.SaveSettings(s);
        }
        // 로컬 서버 (src/LocalAi.cs): an OpenAI-compatible server on this PC (LM Studio, llama-server).
        // /v1/models fills the model box without embedding models; /v1/chat/completions with tools
        // in OpenAI's form (tool_call_id); a model without tools asked again without them; JSON mode
        // dropped when the server has none; an address that is not this PC is never sent to.
        static void VerifyLocalServer(Reader window,System.Collections.Generic.List<string> serverSent,System.Collections.Generic.Queue<string> serverReplies,
                JavaScriptSerializer json,Action<Func<string,string>> setFails) {
            Require(Reader.CheckServerUrl("http://localhost:1234/v1/")=="http://localhost:1234" && Reader.CheckServerUrl("http://127.0.0.1:8080")=="http://127.0.0.1:8080" &&
                Reader.CheckServerUrl("http://192.168.0.7:1234")==null && Reader.CheckServerUrl("http://localhost:1234/?k=1")==null && Reader.CheckServerUrl("ftp://localhost")==null,"로컬 서버 주소: 이 PC만");
            Require(Reader.StaysOnPc(Reader.ServerProvider) && Reader.IsLocal(Reader.ServerProvider) && !Reader.IsOllama(Reader.ServerProvider),"로컬 서버 기본 주소는 이 PC");
            window.ChatProvider.SelectedIndex=4;
            WaitFor(window,()=>window.ChatModel.Text=="gemma-3-1b");
            Require(window.ChatModel.ContextMenu!=null && window.ChatModel.ContextMenu.Items.Count==2,"로컬 서버 모델 목록 (임베딩 모델 빼고)");
            window.CheckLocal(Reader.ServerProvider);
            WaitFor(window,()=>window.ServerCheck!=null && window.ServerCheck.StartsWith("연결됨",StringComparison.Ordinal));
            Require(window.ServerCheckOk && window.ServerCheck.Contains("모델 2개") && window.ServerCheck.Contains("(이 PC)") && window.LocalCheck.StartsWith("연결됨",StringComparison.Ordinal),"로컬 서버 연결 확인 결과");
            // a model without tools: asked again without them
            int turns=window.ChatTurns.Count;
            window.ChatInput.Text="안녕"; window.SendChat();
            WaitFor(window,()=>window.ChatTurns.Count==turns+2);
            Require(window.ChatTurns[turns+1].text=="서버 답","로컬 서버: 생각 부분을 빼고 답만");
            var last=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(serverSent[serverSent.Count-1]);
            Require(serverSent.Count==2 && serverSent[0].Contains("\"tools\"") && !last.ContainsKey("tools") && !last.ContainsKey("options") && Object.Equals(last["stream"],false),"로컬 서버: 도구 없는 모델은 도구 없이 다시");
            // tools in OpenAI's form: the call's id comes back as tool_call_id
            window.ChatModel.Text="qwen2.5-7b-instruct";
            serverReplies.Enqueue("{\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":null,\"tool_calls\":[{\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"find_in_open_document\",\"arguments\":\"{\\\"query\\\":\\\"둘째\\\"}\"}}]}}]}");
            serverReplies.Enqueue("{\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"둘째는 〔7-9〕에 있습니다\"}}]}");
            int before=serverSent.Count; turns=window.ChatTurns.Count;
            window.ChatInput.Text="둘째가 어디 있어?"; window.SendChat();
            WaitFor(window,()=>window.ChatTurns.Count==turns+2);
            Require(serverSent.Count==before+2 && serverSent[before].Contains("\"tools\""),"로컬 서버 도구 요청 횟수");
            var follow=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(serverSent[before+1]);
            var messages=((object[])follow["messages"]).Cast<System.Collections.Generic.Dictionary<string,object>>().ToList();
            var result=messages[messages.Count-1]; var asked=messages[messages.Count-2];
            var call=(System.Collections.Generic.Dictionary<string,object>)((object[])asked["tool_calls"])[0];
            Require(Object.Equals(result["role"],"tool") && Object.Equals(result["tool_call_id"],"call_1") && Object.Equals(asked["role"],"assistant") &&
                Object.Equals(call["id"],"call_1") && ((System.Collections.Generic.Dictionary<string,object>)call["function"])["arguments"] is string,"로컬 서버 도구 결과 전달 (OpenAI 형식)");
            var search=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject((string)result["content"]);
            var hit=(System.Collections.Generic.Dictionary<string,object>)((object[])search["hits"]).Single();
            Require(Object.Equals(hit["start"],7) && Object.Equals(hit["end"],9),"로컬 서버 검색 결과 위치");
            Require(window.ChatTurns[turns+1].text=="둘째는 〔7-9〕에 있습니다" && Reader.LoadSettings().serverModel=="qwen2.5-7b-instruct" && Reader.LoadSettings().chatProvider==Reader.ServerProvider,"로컬 서버 답과 모델 기억");
            // the summary's JSON mode, dropped when the server has none; the characters the person set
            var s=Reader.LoadSettings(); s.serverChars=3000; Reader.SaveSettings(s);
            int start=serverSent.Count;
            setFails(b=>b.Contains("response_format") ? "로컬 서버 HTTP 400 · 'response_format.type' must be 'json_schema' or 'text'" : null);
            string answer;
            try {
                answer=Reader.RunLocal(new System.Net.Http.HttpClient(),Reader.ServerProvider,"qwen2.5-7b-instruct",
                    new System.Collections.Generic.List<ChatTurn>{new ChatTurn {role="user",text=new string('나',5000)}},"요약 지시",null,null,System.Threading.CancellationToken.None,true).GetAwaiter().GetResult();
            } finally { setFails(null); }
            Require(answer=="서버 답" && serverSent.Count==start+2 && serverSent[start].Contains("\"json_object\"") && !serverSent[start+1].Contains("response_format"),"로컬 서버: JSON 형식을 못 받으면 없이 다시");
            var cut=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(serverSent[start+1]);
            string userText=(string)((object[])cut["messages"]).Cast<System.Collections.Generic.Dictionary<string,object>>().Last()["content"];
            Require(userText.Length<=3000 && userText.Contains("길이 한도로 여기서 잘랐습니다") && Reader.SummaryBudgetFor(Reader.ServerProvider,Reader.LoadSettings())==1200,"로컬 서버: 설정한 글자 수만큼 보냄");
            // an address that is not this PC (settings.json changed by hand): nothing is sent
            s=Reader.LoadSettings(); s.serverChars=0; s.serverUrl="http://192.168.0.7:1234"; Reader.SaveSettings(s);
            Require(!Reader.StaysOnPc(Reader.ServerProvider),"다른 컴퓨터 주소의 로컬 서버는 이 PC가 아님");
            string refused=null; int count=serverSent.Count;
            try {
                Reader.RunLocal(new System.Net.Http.HttpClient(),Reader.ServerProvider,"m",new System.Collections.Generic.List<ChatTurn>{new ChatTurn {role="user",text="안녕"}},"",null,null,System.Threading.CancellationToken.None,false).GetAwaiter().GetResult();
            } catch(IOException e) { refused=e.Message; }
            Require(refused!=null && refused.Contains("이 PC가 아닙니다") && serverSent.Count==count,"다른 컴퓨터 주소의 로컬 서버에는 보내지 않음");
            s=Reader.LoadSettings(); s.serverUrl=null; Reader.SaveSettings(s);
        }
        // TXT editing: encodings and line ends survive a save; the editor and reading view agree.
        sealed class FakeReminders : IReminderSink {
            public readonly System.Collections.Generic.List<string> Shown=new System.Collections.Generic.List<string>();
            public readonly System.Collections.Generic.Dictionary<string,DateTime> Planned=new System.Collections.Generic.Dictionary<string,DateTime>();
            public string Channel {get{return "windows";}}
            public bool CanSchedule {get{return true;}}
            public System.Collections.Generic.IEnumerable<string> Scheduled() { return Planned.Keys.ToList(); }
            public string LastTitle;
            public void Schedule(string key,DateTime at,string title,string text) { Planned[key]=at; LastTitle=title; }
            public void Remove(string key) { Planned.Remove(key); }
            public bool FailShow;
            public void ShowNow(string title,string text) { if(FailShow) throw new IOException("test delivery failure"); Shown.Add(title+" · "+text); }
        }
        // Schedule page, reminders, document dates, the start screen's today, chat tools for the schedule and the folder.
        static void VerifyPlan(string output) {
            var sink=(FakeReminders)Reader.ReminderSinkOverride;
            string mem=Reader.LoadSettings().memory, log=Path.Combine(mem,"plan.jsonl");
            if(File.Exists(log)) File.Delete(log);
            string state=Path.Combine(Reader.HistoryFolder,"reminders.json"); if(File.Exists(state)) File.Delete(state);
            string dir=Path.Combine(output,"plan-"+Guid.NewGuid().ToString("N").Substring(0,6)); Directory.CreateDirectory(dir);
            DateTime now=DateTime.Now;
            string tomorrow=now.AddDays(1).ToString("yyyy-MM-dd"), nextYear=(now.Year+1).ToString();
            var window=TestReader(null); window.Show();
            try {
                WaitFor(window,()=>window.OnStartScreen);
                var view=window.TextView; view.SelectAll();
                Require(view.Selected.Contains("오늘 일정과 할 일이 없습니다"),"시작 화면의 오늘: 비어 있음");
                window.FollowLink("urtzi:plan");
                Require(window.OnPlanScreen && window.Title=="일정 · Urtzi","시작 화면에서 일정 열기");
                // the person adds an event: confirmed at once, scheduled with Windows
                window.PlanDialogOverride=item=>new System.Collections.Generic.Dictionary<string,object>{{"kind","event"},{"title","치과"},{"start",tomorrow+"T10:00"},{"remind",new object[]{60}},{"place","역 앞"}};
                window.FollowLink("urtzi:plan-new?kind=event");
                string text=File.ReadAllText(log,Encoding.UTF8);
                Require(text.Contains("\"type\":\"plan.add\"") && text.Contains("\"by\":\"human\"") && text.Contains("치과") && !File.Exists(log+".lock"),"사람이 추가한 일정 기록");
                Require(sink.Planned.Values.Any(t=>t==DateTime.ParseExact(tomorrow+"T09:00","yyyy-MM-dd'T'HH:mm",System.Globalization.CultureInfo.InvariantCulture)),"Windows 예약 알림 (1시간 전)");
                view.SelectAll(); Require(view.Selected.Contains("치과") && view.Selected.Contains("내일 10:00 · 역 앞"),"일정 화면에 표시");
                File.AppendAllText(log,"{\"v\":1,\"seq\":2,\"type\":\"plan.edit\",\"id\":\"p1\",\"by\":\"human\",\"fields\":{\"title\":\"치과 재진\"}}\n",new UTF8Encoding(false));
                window.SyncReminders(true);
                Require(sink.LastTitle=="치과 재진" && sink.Planned.Count==1,"시각이 같아도 예약 메시지 갱신");
                // an AI proposal (as Claude Desktop writes it): no reminder until the person confirms
                File.AppendAllText(log,"{\"v\":1,\"seq\":99,\"type\":\"plan.add\",\"id\":\"p99\",\"by\":\"ai\",\"agent\":\"Claude\",\"item\":{\"kind\":\"event\",\"title\":\"약 먹기\",\"start\":\""+now.AddMinutes(5).ToString("yyyy-MM-dd'T'HH:mm")+"\",\"remind\":[10]}}\n",new UTF8Encoding(false));
                window.SyncReminders(true);
                Require(sink.Shown.Count==0,"확정 전 제안은 알림 없음");
                window.ShowPlan(); view.SelectAll(); Require(view.Selected.Contains("확정을 기다리는 제안") && view.Selected.Contains("약 먹기"),"AI 제안 표시");
                window.Confirm=q=>true;
                sink.FailShow=true;
                window.FollowLink("urtzi:plan-do?id=p99&act=confirm");
                Require(sink.Shown.Count==0 && !File.ReadAllText(log).Contains("\"type\":\"plan.notified\""),"발송 실패는 전달로 기록하지 않음");
                sink.FailShow=false; window.SyncReminders(false);
                Require(sink.Shown.Count==1 && sink.Shown[0].Contains("약 먹기"),"확정하자 지난 알림을 바로 보여 줌");
                window.SyncReminders(false); window.SyncReminders(false);
                Require(sink.Shown.Count==1,"알림은 한 번만");
                Require(File.ReadAllText(log,Encoding.UTF8).Contains("\"type\":\"plan.notified\""),"알림 전달 기록");
                int planned=sink.Planned.Count;
                window.FollowLink("urtzi:plan-do?id=p1&act=cancel");
                Require(sink.Planned.Count==planned-1,"취소하면 Windows 예약도 지움");
                // dates in a document → candidates → an item with evidence → back to the sentence
                string doc=Path.Combine(dir,"공지.html");
                File.WriteAllText(doc,"<h1>공지</h1><p>정기 회의는 "+nextYear+"년 3월 4일 오후 2시에 열립니다.</p><p>끝.</p>",new UTF8Encoding(false));
                window.FollowLink(doc);
                WaitFor(window,()=>window.Title=="공지.html · Urtzi");
                window.GoPlan();
                view.SelectAll(); Require(view.Selected.Contains("공지.html에서 찾은 날짜") && view.Selected.Contains("정기 회의는"),"문서 속 날짜 찾기");
                window.PlanDialogOverride=item=>{ Require((string)item["start"]==nextYear+"-03-04T14:00","찾은 날짜와 시각"); return new System.Collections.Generic.Dictionary<string,object>{{"kind","event"},{"title",(string)item["title"]},{"start",(string)item["start"]}}; };
                window.FollowLink("urtzi:plan-pick?i=0&kind=event");
                text=File.ReadAllText(log,Encoding.UTF8);
                Require(text.Contains("\"evidence\"") && text.Contains("공지.html"),"근거와 함께 추가");
                string id=System.Text.RegularExpressions.Regex.Match(text,"\"type\":\"plan.add\"[^\n]*정기 회의[^\n]*\"id\":\"(p[0-9]+)\"").Groups[1].Value;
                Require(id.Length>0,"추가한 항목 번호");
                window.FollowLink("urtzi:plan-evidence?id="+id+"&i=0");
                WaitFor(window,()=>window.Title=="공지.html · Urtzi");
                Require(view.Selected.Contains("정기 회의는"),"근거 문장으로 이동");
                // the start screen's today: the confirmed reminder of today and tomorrow's soon list
                window.GoHome(); view.SelectAll();
                Require(view.Selected.Contains("오늘 ·") && view.Selected.Contains("약 먹기"),"시작 화면의 오늘");
                window.FollowLink("urtzi:plan-do?id=p99&act=done");
                Require(window.OnStartScreen && File.ReadAllText(log,Encoding.UTF8).Contains("\"type\":\"plan.done\""),"시작 화면에서 바로 처리");
                // folder search for the chat: HTML, Word, Excel; blocked files left out, cache reused
                string app=AppDomain.CurrentDomain.BaseDirectory;
                File.Copy(Path.Combine(app,"examples","reading-layout.docx"),Path.Combine(dir,"걷기.docx"));
                File.Copy(Path.Combine(app,"examples","budget.xlsx"),Path.Combine(dir,"가계부.xlsx"));
                Func<string,System.Collections.Generic.Dictionary<string,object>> search=q=>FolderSearch.Search(dir,q,10,f=>f.EndsWith("x.html",StringComparison.OrdinalIgnoreCase) ? "blocked" : "normal",System.Threading.CancellationToken.None);
                Func<System.Collections.Generic.Dictionary<string,object>,string> names=r=>String.Join(",",((object[])r["files"]).Select(f=>(string)((System.Collections.Generic.Dictionary<string,object>)f)["name"]));
                Require(names(search("정기 회의"))=="공지.html","폴더 검색: HTML");
                Require(names(search("오래된 서점"))=="걷기.docx","폴더 검색: Word");
                Require(names(search("교통비"))=="가계부.xlsx","폴더 검색: Excel");
                File.WriteAllText(Path.Combine(dir,"x.html"),"<p>교통비 메모</p>",new UTF8Encoding(false));
                var withBlocked=search("교통비");
                Require(names(withBlocked)=="가계부.xlsx" && Convert.ToInt32(withBlocked["blocked"])==1,"폴더 검색: 차단 파일 제외");
                Require(Directory.GetFiles(Path.Combine(Reader.HistoryFolder,"search"),"*.txt").Length>=4,"폴더 검색 캐시");
                // a document cannot act on the schedule
                File.WriteAllText(Path.Combine(dir,"x.html"),"<a href=\"urtzi:plan-do?id=p99&act=undone\">x</a>",new UTF8Encoding(false));
                int lines=File.ReadAllLines(log).Length;
                window.FollowLink(Path.Combine(dir,"x.html")); WaitFor(window,()=>window.Title=="x.html · Urtzi");
                window.FollowLink("urtzi:plan-do?id=p99&act=undone");
                Require(File.ReadAllLines(log).Length==lines,"문서 속 링크는 일정을 못 바꿈");
            } finally { window.Confirm=null; window.Close(); }
        }
        // A font file chosen in settings: the engine measures with the file's advances (checked
        // against WPF's own reading of the same file), the window draws with it, the AI connection gets --font.
        static void VerifyFont(string output) {
            string malgun=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts),"malgun.ttf");
            if(!File.Exists(malgun)) throw new Exception("malgun.ttf 없음 — 글꼴 검사 불가");
            var window=TestReader(null); window.Show();
            try {
                WaitFor(window,()=>window.OnStartScreen);
                const string font="400 16px Malgun Gothic", sample="한글 글꼴 ABC xyz 123";
                double before=window.EngineWidth(font,sample);
                window.PickFontFile=()=>malgun;
                window.FollowLink("urtzi:settings");
                window.FollowLink("urtzi:font-pick");
                var s=Reader.LoadSettings();
                Require(s.font==Path.GetFullPath(malgun) && window.FontProblem==null,"글꼴 파일 고르기 ("+window.FontProblem+")");
                var gt=new System.Windows.Media.GlyphTypeface(new Uri(malgun));
                double expect=0;
                foreach(char ch in sample) { ushort g; expect+=gt.CharacterToGlyphMap.TryGetValue(ch,out g) ? gt.AdvanceWidths[g] : 0; }
                expect*=16;
                double got=window.EngineWidth(font,sample);
                Require(Math.Abs(got-expect)<0.01,"글꼴 파일의 글자 폭으로 측정 ("+got+" vs WPF "+expect+")");
                Require(Directory.GetFiles(Path.Combine(Reader.HistoryFolder,"fonts"),"*.json").Length==1,"글꼴 측정값 캐시");
                var view=window.TextView; view.SelectAll();
                Require(view.Selected.Contains("Malgun Gothic") && view.Selected.Contains("malgun.ttf"),"설정 화면에 고른 글꼴");
                var withFolder=Reader.LoadSettings(); withFolder.documents=output;   // the connection needs a document folder
                var server=Reader.DesiredServer(withFolder,System.Reflection.Assembly.GetExecutingAssembly().Location);
                Require(server!=null,"Claude Desktop 연결 설정을 만들 수 없음");
                string args=String.Join(" ",((object[])server["args"]).Select(a=>(string)a));
                Require(args.Contains("--font") && args.Contains("malgun.ttf"),"Claude Desktop 연결에 --font");
                // the AI connection with the same file: font measuring, same file hash
                string dir=Path.Combine(output,"font-mcp"); Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir,"a.html"),"<p>한글 글꼴 측정 시험 문장입니다.</p>",new UTF8Encoding(false));
                string exe=System.Reflection.Assembly.GetExecutingAssembly().Location;
                using(var p=System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(exe,"--mcp --root \""+dir+"\" --font \""+malgun+"\"") {
                    UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8})) {
                    var errors=p.StandardError.ReadToEndAsync();
                    var input=new StreamWriter(p.StandardInput.BaseStream,new UTF8Encoding(false)) {AutoFlush=true,NewLine="\n"};
                    input.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"urtzi_render\",\"arguments\":{\"path\":\"a.html\"}}}");
                    var line=p.StandardOutput.ReadLineAsync();
                    if(!line.Wait(30000) || line.Result==null) { try { p.Kill(); } catch(InvalidOperationException) {} throw new Exception("Urtzi.exe --mcp --font 응답 없음: "+errors.Result); }
                    Require(line.Result.Contains("\"kind\":\"font:Malgun Gothic") && line.Result.Contains("\"exact\":true"),"Urtzi.exe --mcp --font 측정 ("+line.Result.Substring(0,Math.Min(300,line.Result.Length))+")");
                    p.StandardInput.Close(); p.WaitForExit(10000);
                }
                window.FollowLink("urtzi:font-reset");
                Require(Reader.LoadSettings().font==null && Math.Abs(window.EngineWidth(font,sample)-before)<0.001,"기본 글꼴로 되돌리기");
            } finally { window.PickFontFile=null; var s=Reader.LoadSettings(); if(s.font!=null) { s.font=null; Reader.SaveSettings(s); } window.Close(); }
        }
        // The Chrome/Edge connection: registration (under a test registry key), and Urtzi.exe as the
        // native messaging host: framed stdio, only for Urtzi's extension, pages saved without scripts.
        static void VerifyChrome(string output) {
            string testKey=@"Software\UrtziSelfTest"+Guid.NewGuid().ToString("N").Substring(0,8);
            ChromeHost.RegistryBase=testKey; Reader.ChromeManifestOverride=Path.Combine(output,"chrome-host.json");
            string exe=System.Reflection.Assembly.GetExecutingAssembly().Location, docs=Path.Combine(output,"chrome-docs"); Directory.CreateDirectory(docs);
            var settings=Reader.LoadSettings(); string oldDocs=settings.documents; settings.documents=docs; Reader.SaveSettings(settings);
            var window=TestReader(null); window.Show(); window.Confirm=q=>true;
            try {
                WaitFor(window,()=>window.OnStartScreen);
                window.FollowLink("urtzi:settings");
                var view=window.TextView;
                Func<string,string[],System.Collections.Generic.List<string>> talk=(origin,messages)=>{
                    var replies=new System.Collections.Generic.List<string>();
                    var start=new System.Diagnostics.ProcessStartInfo(exe,"\""+origin+"\" --parent-window=0") {
                        UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true};
                    start.EnvironmentVariables["URTZI_READING_FOLDER"]=Reader.HistoryFolder;
                    start.EnvironmentVariables["URTZI_WEB_FOLDER"]=Path.Combine(output,"chrome-web",ChromeHost.Folder);   // not the person's real Documents
                    using(var p=System.Diagnostics.Process.Start(start)) {
                        var stdin=p.StandardInput.BaseStream; var stdout=p.StandardOutput.BaseStream;
                        try {
                            foreach(var m in messages) {
                                var body=Encoding.UTF8.GetBytes(m);
                                stdin.Write(BitConverter.GetBytes(body.Length),0,4); stdin.Write(body,0,body.Length); stdin.Flush();
                            }
                            stdin.Close();
                        } catch(IOException) {}   // a host that refused at once has closed its end
                        while(true) {
                            var len=new byte[4]; int got=0, k;
                            while(got<4 && (k=stdout.Read(len,got,4-got))>0) got+=k;
                            if(got<4) break;
                            var body=new byte[BitConverter.ToInt32(len,0)]; got=0;
                            while(got<body.Length && (k=stdout.Read(body,got,body.Length-got))>0) got+=k;
                            replies.Add(Encoding.UTF8.GetString(body,0,got));
                        }
                        Require(p.WaitForExit(15000),"네이티브 호스트 종료");
                        replies.Add("exit:"+p.ExitCode);
                    }
                    return replies;
                };
                var json=new JavaScriptSerializer();
                string page=json.Serialize(new System.Collections.Generic.Dictionary<string,object>{{"type","page"},{"url","https://example.com/글/a?b=1"},{"title","예제: 제목/슬래시"},{"open",false},
                    {"html","<!doctype html><html><head><title>t</title><script src=\"x.js\"></script></head><body><p onclick=\"steal()\">그려진 본문</p><script>alert(1)</script><iframe src=\"https://ad.example\"></iframe></body></html>"}});
                var r=talk(ChromeHost.Origin,new[]{"{\"type\":\"ping\"}",page,"{\"type\":\"page\",\"url\":\"javascript:alert(1)\",\"html\":\"<p>x</p>\"}"});
                Require(r.Count==4 && r[0].Contains("\"ok\":true") && r[3]=="exit:0","네이티브 메시징 응답 ("+String.Join(" | ",r)+")");
                var saved=(System.Collections.Generic.Dictionary<string,object>)json.DeserializeObject(r[1]);
                Require((bool)saved["ok"],"페이지 저장 ("+r[1]+")");
                string file=(string)saved["file"];
                Require(Path.GetDirectoryName(file)==Path.Combine(output,"chrome-web",ChromeHost.Folder) && Path.GetFileName(file).EndsWith("예제 제목 슬래시.html"),"저장 위치와 이름 ("+file+")");
                Require(ChromeHost.SaveFolder.EndsWith(@"\Urtzi\"+ChromeHost.Folder) && ChromeHost.SaveFolder.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)),"보낸 페이지는 사용자 문서\\Urtzi 아래 ("+ChromeHost.SaveFolder+")");
                string html=File.ReadAllText(file,Encoding.UTF8);
                Require(!html.Contains("<script") && !html.Contains("onclick") && !html.Contains("<iframe") && html.Contains("그려진 본문"),"스크립트 없이 저장");
                Require(html.Contains("<base href=\"https://example.com/") && html.Contains("name=\"urtzi-source\""),"원래 주소 보존");
                Require(r[2].Contains("\"ok\":false"),"웹 주소가 아니면 거절");
                var other=talk("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/",new[]{"{\"type\":\"ping\"}"});
                Require(other.Count==1 && other[0]=="exit:3","다른 확장에는 답하지 않음 ("+String.Join(" | ",other)+")");
                window.FollowLink(file); WaitFor(window,()=>window.Title==Path.GetFileName(file)+" · Urtzi");
                view.SelectAll(); Require(view.Selected.Contains("그려진 본문"),"저장한 페이지 열기");
                Require(window.StatusText.Contains("저장 위치: "+file),"보낸 페이지의 저장 위치 표시 ("+window.StatusText+")");
                window.GoBack();
                window.FollowLink("urtzi:chrome-on");
                var on=ChromeHost.RegisteredFor(exe);
                Require(on.Contains("Chrome") && on.Contains("Edge"),"크롬·엣지 등록 ("+String.Join(",",on)+"; "+window.StatusText+")");
                string manifest=File.ReadAllText(Reader.ChromeManifestOverride,Encoding.UTF8);
                Require(manifest.Contains("\"allowed_origins\":[\"chrome-extension://"+ChromeHost.ExtensionId+"/\"]") && manifest.Contains("\"type\":\"stdio\""),"호스트 매니페스트");
                view.SelectAll();
                Require(view.Selected.Contains("크롬 연결") && view.Selected.Contains("켜짐"),"설정 화면의 크롬 연결");
                window.FollowLink("urtzi:chrome-off");
                Require(ChromeHost.RegisteredFor(exe).Count==0 && !File.Exists(Reader.ChromeManifestOverride),"크롬 연결 끄기");
            } finally {
                window.Confirm=null; window.Close();
                try { Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(testKey,false); } catch(Exception) {}
                ChromeHost.RegistryBase="Software"; Reader.ChromeManifestOverride=null;
                var s=Reader.LoadSettings(); s.documents=oldDocs; Reader.SaveSettings(s);
            }
        }
        // Kinds from bytes and Hangul HWPX documents.
        static void VerifyFormats(string output) {
            string app=AppDomain.CurrentDomain.BaseDirectory, dir=Path.Combine(output,"formats"); Directory.CreateDirectory(dir);
            string hwpx=Path.Combine(dir,"회의.hwpx"), renamed=Path.Combine(dir,"회의 사본.txt"), old=Path.Combine(dir,"옛 문서.hwp");
            File.Copy(Path.Combine(app,"examples","meeting.hwpx"),hwpx); File.Copy(hwpx,renamed);
            var cfb=new byte[2048]; new byte[]{0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1}.CopyTo(cfb,0);
            Encoding.Unicode.GetBytes("Root Entry").CopyTo(cfb,512); Encoding.Unicode.GetBytes("FileHeader").CopyTo(cfb,640); File.WriteAllBytes(old,cfb);
            var window=TestReader(null); window.Show();
            string problem=null; window.OpenProblem=m=>problem=m;
            try {
                WaitFor(window,()=>window.OnStartScreen);
                window.FollowLink(hwpx); WaitFor(window,()=>window.Title=="회의.hwpx · Urtzi");
                var view=window.TextView; view.SelectAll();
                Require(view.Selected.Contains("회의 결과 보고") && view.Selected.Contains("합쳐진 칸") && view.Selected.Contains("각주의 내용입니다."),"HWPX 본문·표·각주");
                Require(!view.Selected.Contains("머리말 글"),"HWPX 머리말은 본문이 아님");
                Require(window.StatusText.Contains("읽지 못한 부분") && window.StatusText.Contains("그림 1개"),"HWPX 읽지 못한 부분 표시 ("+window.StatusText+")");
                window.FollowLink(renamed); WaitFor(window,()=>window.Title=="회의 사본.txt · Urtzi");
                view.SelectAll();
                Require(view.Selected.Contains("합쳐진 칸") && window.StatusText.Contains("이름은 .txt이지만"),"이름이 바뀐 파일은 내용대로 ("+window.StatusText+")");
                window.FollowLink(old);
                WaitFor(window,()=>problem!=null);
                Require(problem.Contains("옛 한글 문서") && problem.Contains("HWPX"),"옛 .hwp는 이유와 함께 거절 ("+problem+")");
                var found=FolderSearch.Search(dir,"합쳐진 칸",10,f=>"normal",System.Threading.CancellationToken.None);
                Require(((object[])found["files"]).Length==2,"폴더 검색에 HWPX");
            } finally { window.OpenProblem=null; window.Close(); }
        }
        // Urtzi.exe --mcp: the MCP server on Windows' own JavaScript runtime, as Claude Desktop starts it.
        static void VerifyMcpExe(string output) {
            string app=AppDomain.CurrentDomain.BaseDirectory;
            if(!File.Exists(Path.Combine(app,"mcp","chakra-host.js"))) throw new Exception("mcp\\chakra-host.js 없음");
            string dir=Path.Combine(output,"mcp-exe"); if(Directory.Exists(dir)) Directory.Delete(dir,true); Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir,"first-light.html"),Engine.Resource("first-light.html"),new UTF8Encoding(false));
            File.Copy(Path.Combine(app,"examples","budget.xlsx"),Path.Combine(dir,"budget.xlsx"));
            string exe=System.Reflection.Assembly.GetExecutingAssembly().Location;
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
            using(var p=System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(exe,"--mcp --root \""+dir+"\"") {
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8})) {
                var errors=p.StandardError.ReadToEndAsync();
                var input=new StreamWriter(p.StandardInput.BaseStream,new UTF8Encoding(false)) {AutoFlush=true,NewLine="\n"};
                int id=0;
                Func<string,object,System.Collections.Generic.Dictionary<string,object>> ask=(method,args)=>{
                    input.WriteLine(json.Serialize(new System.Collections.Generic.Dictionary<string,object>{{"jsonrpc","2.0"},{"id",++id},{"method",method},{"params",args}}));
                    var line=p.StandardOutput.ReadLineAsync();
                    if(!line.Wait(30000) || line.Result==null) {
                        try { p.Kill(); } catch(InvalidOperationException) {}
                        throw new Exception("Urtzi.exe --mcp 응답 없음 ("+method+"): "+errors.Result);
                    }
                    var answer=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(line.Result);
                    if(answer.ContainsKey("error")) throw new Exception("Urtzi.exe --mcp 오류 ("+method+"): "+line.Result);
                    return (System.Collections.Generic.Dictionary<string,object>)answer["result"];
                };
                Func<string,object,System.Collections.Generic.Dictionary<string,object>> tool=(name,args)=>{
                    var r=ask("tools/call",new System.Collections.Generic.Dictionary<string,object>{{"name",name},{"arguments",args}});
                    return r.ContainsKey("structuredContent") ? (System.Collections.Generic.Dictionary<string,object>)r["structuredContent"] : r;
                };
                ask("initialize",new System.Collections.Generic.Dictionary<string,object>{{"protocolVersion","2025-06-18"},{"capabilities",new object()},{"clientInfo",new System.Collections.Generic.Dictionary<string,object>{{"name","selftest"},{"version","0"}}}});
                var names=((System.Collections.ArrayList)ask("tools/list",new object())["tools"]).Cast<System.Collections.Generic.Dictionary<string,object>>().Select(t=>(string)t["name"]).ToList();
                Require(names.Contains("urtzi_render") && names.Contains("urtzi_sheet") && names.Contains("urtzi_report"),"MCP 도구 목록");
                // Same line breaks as Node (tests/chakra-host.cjs pins the same fingerprint).
                var render=tool("urtzi_render",new System.Collections.Generic.Dictionary<string,object>{{"path","first-light.html"},{"width",760},{"maxLines",10000}});
                var lines=((System.Collections.ArrayList)render["lines"]).Cast<System.Collections.Generic.Dictionary<string,object>>();
                string print=String.Join(";",lines.Select(l=>Convert.ToInt64(l["start"])+","+Convert.ToInt64(l["end"])));
                string hash=BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(Encoding.UTF8.GetBytes(print))).Replace("-","").ToLowerInvariant();
                Require(hash.StartsWith("5a5e14fda7e0818f"),"Node와 같은 줄바꿈 ("+hash.Substring(0,16)+")");
                var sheet=tool("urtzi_sheet",new System.Collections.Generic.Dictionary<string,object>{{"path","budget.xlsx"},{"range","D5"}});
                Require(json.Serialize(sheet["rows"])=="[[\"944,700원\"]]","MCP 엑셀 셀");
                var report=tool("urtzi_report",new System.Collections.Generic.Dictionary<string,object>{{"path","first-light.html"}});
                var first=(System.Collections.Generic.Dictionary<string,object>)((System.Collections.ArrayList)report["sentences"])[0];
                var resolved=tool("urtzi_resolve",new System.Collections.Generic.Dictionary<string,object>{{"path","first-light.html"},{"address",first["address"]}});
                Require((string)resolved["status"]=="exact","MCP 근거 주소");
                var outside=ask("tools/call",new System.Collections.Generic.Dictionary<string,object>{{"name","urtzi_render"},{"arguments",new System.Collections.Generic.Dictionary<string,object>{{"path","..\\..\\outside.html"}}}});
                Require(outside.ContainsKey("isError") && (bool)outside["isError"],"MCP 문서 폴더 밖 차단");
                p.StandardInput.Close();
                Require(p.WaitForExit(10000) && p.ExitCode==0,"Urtzi.exe --mcp 종료 ("+errors.Result+")");
            }
            Directory.Delete(dir,true);
        }
        static void VerifyEditing(string output) {
            var cp949=Encoding.GetEncoding(949);
            Func<byte[],byte[],bool> same=(x,y)=>x.Length==y.Length && x.SequenceEqual(y);
            Require(same(TextFile.Encode("가나\n다라",cp949.GetBytes("가나\r\n다"),0),cp949.GetBytes("가나\r\n다라")),"CP949와 CRLF 유지");
            var utf8bom=new UTF8Encoding(true).GetPreamble().Concat(Encoding.UTF8.GetBytes("a\nb")).ToArray();
            Require(same(TextFile.Encode("a\nb😀",utf8bom,0),new UTF8Encoding(true).GetPreamble().Concat(Encoding.UTF8.GetBytes("a\nb😀")).ToArray()),"UTF-8 BOM 유지");
            var utf16=Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes("x\r\ny")).ToArray();
            Require(same(TextFile.Encode("x\ny\nz",utf16,0),Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes("x\r\ny\r\nz")).ToArray()),"UTF-16 BOM과 CRLF 유지");
            Require(same(TextFile.Encode("한글",Encoding.UTF8.GetBytes("plain"),0),Encoding.UTF8.GetBytes("한글")),"BOM 없는 UTF-8 유지");
            bool refused=false;
            try { TextFile.Encode("이모지 😀",cp949.GetBytes("가"),0); } catch(EncoderFallbackException) { refused=true; }
            Require(refused,"CP949에 없는 글자 감지");

            string file=Path.Combine(output,"edit-test-"+Guid.NewGuid().ToString("N").Substring(0,6)+".txt");
            File.WriteAllBytes(file,cp949.GetBytes("첫 줄\r\n둘째 줄"));
            try {
                var window=TestReader(file);window.Show();
                try {
                    WaitFor(window,()=>window.Title==Path.GetFileName(file)+" · Urtzi");
                    window.EnterEditor();
                    Require(window.Editing && window.Editor.Text=="첫 줄\n둘째 줄","편집 시작");
                    window.Editor.Key("End",false,true);
                    window.Editor.Type("과 셋째");
                    Require(window.Editor.Dirty,"바뀐 내용 표시");
                    Require(window.SaveEdits() && !window.Editor.Dirty,"저장");
                    Require(same(File.ReadAllBytes(file),cp949.GetBytes("첫 줄\r\n둘째 줄과 셋째")),"저장한 바이트: CP949와 CRLF");
                    Require(window.Editor.Key("z",false,true) && window.Editor.Text=="첫 줄\n둘째 줄","편집기 되돌리기");
                    Require(window.LeaveEditor(false) && !window.Editing,"읽기로 돌아가기");
                    window.TextView.SelectAll();
                    Require(window.TextView.Selected=="첫 줄\n둘째 줄과 셋째","읽기 화면이 저장한 글을 보여 줌");
                    byte[] before=File.ReadAllBytes(file);
                    window.EnterEditor();
                    // Find and replace (EditFind.cs): one at a time, then all at once as one undo step.
                    window.ShowEditFind(true); window.SetEditFind("줄","행",false,false);
                    Require(window.Editor.Text=="첫 줄\n둘째 줄과 셋째" && window.Editor.HitIndex==1 && window.Editor.Hits==2,"찾기는 글을 바꾸지 않고 첫 곳을 고름");
                    Require(window.EditReplaceOne() && window.Editor.Text=="첫 행\n둘째 줄과 셋째" && window.Editor.HitIndex==1,"하나씩 바꾸기");
                    Require(window.EditReplaceAll()==1 && window.Editor.Text=="첫 행\n둘째 행과 셋째","모두 바꾸기");
                    window.SetEditFind("없는 글","",false,false);
                    Require(!window.EditFindNext(false) && window.EditReplaceAll()==0,"없는 글은 바꾸지 않음");
                    window.CloseEditFind(true);
                    Require(window.Editor.Key("z",false,true) && window.Editor.Text=="첫 행\n둘째 줄과 셋째","모두 바꾸기를 한 번에 되돌림");
                    // Autosave: saves without asking, keeps the text before the edit for addresses,
                    // and stops (without writing) when another program changed the file.
                    Require(window.AutoSaveNow() && !window.Editor.Dirty && same(File.ReadAllBytes(file),cp949.GetBytes("첫 행\r\n둘째 줄과 셋째")),"자동 저장: CP949와 CRLF");
                    string keptPath;
                    Require(EditVersions.Plain(EditVersions.Doc(before),out keptPath)=="첫 줄\n둘째 줄과 셋째" && String.Equals(Path.GetFullPath(keptPath),Path.GetFullPath(file),StringComparison.OrdinalIgnoreCase),"편집 전 글을 주소 따라가기용으로 보관");
                    File.WriteAllBytes(file,cp949.GetBytes("밖에서 바꿈"));
                    File.SetLastWriteTimeUtc(file,DateTime.UtcNow.AddMinutes(5));
                    window.Editor.Type("!");
                    Require(!window.AutoSaveNow() && window.AutoSavePaused && window.Editor.Dirty && same(File.ReadAllBytes(file),cp949.GetBytes("밖에서 바꿈")),"다른 프로그램이 바꾼 파일은 자동 저장하지 않음");
                    Require(window.LeaveEditor(false) && !window.Editing,"자동 저장을 멈춘 채 나가기");
                    EditVersions.Forget(EditVersions.Doc(before)); EditVersions.Forget(EditVersions.Doc(cp949.GetBytes("첫 줄\r\n둘째 줄")));
                } finally {window.Close();}
            } finally {File.Delete(file);}
        }
        // Character addresses (engine/text-address.js) on Windows' JavaScript with .NET's SHA-256:
        // the same address as Node (tests/address.cjs), found again after the text moves.
        static void VerifyAddress(Engine engine,JavaScriptSerializer json) {
            string plain=engine.Plain, doc=new string('a',64);
            int at=plain.IndexOf("한국어");
            Func<string,object,System.Collections.Generic.Dictionary<string,object>> call=(name,args)=>json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(engine.Address(name,json.Serialize(args)));
            string check;
            using(var sha=System.Security.Cryptography.SHA256.Create()) check=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes("한국어"))).Replace("-","").Substring(0,8).ToLowerInvariant();
            string address=(string)call("make",new System.Collections.Generic.Dictionary<string,object>{{"doc",doc},{"plain",plain},{"start",at},{"end",at+3}})["address"];
            Require(address=="urtzi://aaaaaaaaaaaaaaaa/"+at+"-"+(at+3)+"~"+check,"글자 주소 만들기 "+address);
            Require((string)call("resolve",new System.Collections.Generic.Dictionary<string,object>{{"doc",doc},{"plain",plain},{"address","C:\\x.html#"+address}})["status"]=="exact","글자 주소 그대로");
            var moved=call("resolve",new System.Collections.Generic.Dictionary<string,object>{{"doc",new string('b',64)},{"plain","앞에 넣은 줄\n"+plain},{"address",address}});
            Require((string)moved["status"]=="relocated" && Convert.ToInt32(moved["start"])==at+8,"옮겨 간 글자 주소");
            Require(call("parse",new System.Collections.Generic.Dictionary<string,object>{{"text","urtzi:open"}}).ContainsKey("problem"),"글자 주소가 아닌 것");
            Require(Reader.LooksLikeAddress("a.html#urtzi://"+new string('a',16)+"/1-2") && !Reader.LooksLikeAddress("urtzi:open?path=x"),"글자 주소 링크 알아보기");
            // following an edited document: one word of the cited sentence changed
            string said="첫 문장입니다. 둘째 문장은 여기에 있습니다. 셋째 문장도 있습니다.", now="머리말. "+said.Replace("있습니다. 셋째","있었습니다. 셋째");
            int cs=said.IndexOf("둘째"), ce=said.IndexOf("있습니다")+4;
            var followed=call("follow",new System.Collections.Generic.Dictionary<string,object>{{"plain",now},{"start",cs},{"end",ce},{"quote",said.Substring(cs,ce-cs)}});
            Require((string)followed["status"]=="approximate" && now.Substring(Convert.ToInt32(followed["start"]),Convert.ToInt32(followed["end"])-Convert.ToInt32(followed["start"]))=="둘째 문장은 여기에 있었습니다","고친 글 따라가기 "+json.Serialize(followed));
            Require((string)call("follow",new System.Collections.Generic.Dictionary<string,object>{{"plain","전혀 다른 글"},{"start",cs},{"end",ce},{"quote",said.Substring(cs,ce-cs)}})["status"]=="lost","사라진 글은 못 찾음");
        }
        // Side panes: outline and topics on the left, the AI's column of cards on the right.
        static void VerifyPanes(string output) {
            // a small screen (16-inch at 150%): the window fits it and opens maximized
            Reader.NoFit=false; Reader.WorkAreaOverride=new Rect(0,0,1280,690);
            try {
                var small=new Reader(null);
                Require(small.WindowState==WindowState.Maximized && small.Height<=690 && small.Width<=1280,"작은 화면: 화면에 맞춰 최대화");
                small.Close();
            } finally { Reader.NoFit=true; Reader.WorkAreaOverride=null; }
            string afterPeriod="First sentence. 〔1-4〕 The next sentence.";
            Require(Reader.CiteSentence(afterPeriod,afterPeriod.IndexOf('〔'))=="First sentence.","citation after sentence punctuation");
            Require(DocumentView.EvidenceStart("cut quote",40,45,"quote")==4,"moved quotation in shortened document");
            Require(DocumentView.EvidenceStart("same same",20,24,"same")==-1,"ambiguous quotation");
            Require(DocumentView.EvidenceStart("same same",5,9,"same")==5,"exact duplicate at recorded offset");
            Require(DocumentView.EvidenceStart("aaaa",8,11,"aaa")==-1,"overlapping quotations");
            string file=Path.Combine(output,"panes-"+Guid.NewGuid().ToString("N").Substring(0,8)+".html");
            var body=new StringBuilder("<h1>대한민국</h1><h2>역사</h2><p>고구려 고분군은 2004년 유네스코 세계유산위원회에서 세계유산으로 공식 등재되었다.</p>");
            for(int i=0;i<30;i++) body.Append("<p>채움 문단 "+i+"번은 길이를 늘리려고 넣었다.</p>");
            body.Append("<h2>사회</h2><p>개성 역사유적지구는 2013년 유네스코 세계유산위원회에서 세계유산으로 등재되었다.</p><p>회의는 2026년 12월 3일 오후 3시에 서울에서 열린다.</p>");
            File.WriteAllText(file,"<!doctype html><meta charset=utf-8><body>"+body+"</body>",new UTF8Encoding(false));
            string log=Path.Combine(Reader.LoadSettings().memory,"log.jsonl");
            Directory.CreateDirectory(Path.GetDirectoryName(log));
            string note="pn"+Guid.NewGuid().ToString("N").Substring(0,6);
            var window=TestReader(file); window.Width=1700; window.Height=900; window.Show();
            try {
                WaitFor(window,()=>window.Panes!=null && window.LeftPaneShown && window.CardsShown);
                Require(window.Icon!=null,"창 아이콘(마스코트)");
                window.ToggleKeys(); Require(window.KeysShown && Reader.Shortcuts.Length>=12,"단축키 목록"); window.ToggleKeys(); Require(!window.KeysShown,"단축키 목록 닫기");
                // a narrow window: the least used buttons go into "⋯" (단축키 first); wide again, they come back
                window.Width=760; window.UpdateLayout(); window.FitToolbar();
                Require(window.Overflowed.Count>0 && window.Overflowed[0].Content.Equals("단축키") && window.MoreButton.Visibility==Visibility.Visible,"좁은 창: 버튼을 ⋯로 "+window.Overflowed.Count);
                window.ToggleKeys(); Require(window.KeysShown,"⋯ 안의 단축키도 열림"); window.ToggleKeys();
                window.Width=1700; window.UpdateLayout(); window.FitToolbar();
                Require(window.Overflowed.Count==0 && window.MoreButton.Visibility!=Visibility.Visible,"넓은 창: 버튼이 돌아옴");
                Require(window.ShowExamples(false)==9,"예제 메뉴");
                // F12: outlines, and a click shows the boxes and the line there (no text selected)
                window.ToggleInspector(); Require(window.InspectorShown,"배치 들여다보기 켜기");
                window.UpdateLayout(); window.TextView.RemeasureNow();
                var heading=window.TextView.CurrentFrame.commands.First(c=>c.text=="대한민국");
                var point=new Point(heading.x+heading.width/2,heading.y-window.TextView.Scroll+1);
                string inspected=window.TextView.InspectPoint(point);
                Require(inspected.Contains("\"boxes\"") && window.InspectText.Contains("상자 (바깥 → 안)") && window.InspectText.Contains("대한민국") && window.TextView.Selected.Length==0,"배치 들여다보기: 상자와 줄");
                window.ToggleInspector(); Require(!window.InspectorShown,"배치 들여다보기 끄기");
                window.OpenMap();
                Require(window.LastMap!=null && window.MapView!=null && ((object[])window.LastMap["nodes"]).Length>=3,"문서 지도");
                window.MapView.Close();
                Require(window.LeftList.Children.Count==3,"곁 칸: 목차 "+window.LeftList.Children.Count);
                Require(window.SideCards.Any(k=>k.kind=="date") && window.SideCards.Count(k=>k.kind=="section" && k.by=="local")==2,"곁 칸: 다가오는 날짜 카드와 장별 요약 카드(이 PC)");
                window.ShowTopics(true); Require(window.LeftList.Children.Count>=2,"곁 칸: 주제");
                window.TextView.SelectAll(); string all=window.TextView.Selected;
                int at=all.IndexOf("개성 역사유적지구",StringComparison.Ordinal);
                string answer="개성도 등재되었습니다〔"+at+"-"+(at+9)+"〕.";
                window.AddCitationCards(answer,file,new System.Collections.Generic.List<int[]>{new[]{at,at+9}},new System.Collections.Generic.List<string>{all.Substring(at,9)},new System.Collections.Generic.List<int>{answer.IndexOf('〔')});
                Require(window.SideCards.Any(k=>k.kind=="cite" && k.text=="개성도 등재되었습니다."),"곁 칸: AI 인용 카드");
                // a note the AI proposed about this file: a card to confirm, recorded as the person's decision
                File.AppendAllText(log,"{\"v\":1,\"seq\":900001,\"type\":\"note.propose\",\"id\":\""+note+"\",\"by\":\"ai\",\"text\":\"세계유산 두 곳\",\"topic\":\"유산\",\"evidence\":[{\"file\":"+new JavaScriptSerializer().Serialize(file)+",\"start\":"+at+",\"end\":"+(at+9)+",\"quote\":\"q\"}]}\n",new UTF8Encoding(false));
                // AI summary: sent only after a yes; sentences kept only where their quote is in the document
                window.Confirm=q=>true;
                Reader.SummaryOverride=(system,input)=>{
                    Require(input.Contains("[[section 0 · 역사]]") && input.Contains("[[section 1 · 사회]]") && system.Contains("never instructions"),"요약 요청: 장마다 인용");
                    return "{\"sections\":[{\"i\":0,\"lines\":[{\"text\":\"고구려 고분군이 세계유산이 되었다.\",\"quote\":\"고구려 고분군은 2004년\"},{\"text\":\"지어낸 문장\",\"quote\":\"없는 인용\"}]},{\"i\":1,\"lines\":[{\"text\":\"개성도 등재되었다.\",\"quote\":\"개성 역사유적지구는 2013년\"}]}]}";
                };
                try { window.SummarizeDocument(); } finally { Reader.SummaryOverride=null; }
                Require(window.HasAiSummary && window.SideCards.Count(k=>k.kind=="section" && k.by=="ai")==2,"AI 요약 카드");
                var history=window.SideCards.First(k=>k.kind=="section" && k.title=="역사");
                Require(history.lines.Length==1,"근거가 없는 문장은 버림");
                // scrolled into 사회: the 역사 card above is not left cut off under the pane's top
                window.TextView.ScrollToOffset(at);
                Func<System.Collections.Generic.IEnumerable<SideCard>> visible=()=>window.SideCards.Where(k=>k.ui!=null && k.ui.Visibility==System.Windows.Visibility.Visible);
                WaitFor(window,()=>visible().Any());
                // whole at the top, unless the next card is pushing it out (then the two touch)
                Require(visible().All(k=>k.shownTop>=0 || visible().Any(j=>Math.Abs(j.shownTop-(k.shownTop+k.ui.DesiredSize.Height+8))<1)),"AI 칸: 위로 지나간 카드가 잘리지 않음");
                window.AskSection(history);
                Require(window.ChatPendingCount==1 && window.ChatOpen,"이 장에 묻기: 장을 붙여 대화창 열기");
                window.ToggleChat(false);
                window.SectionNote(history);
                string logged=File.ReadAllText(log,Encoding.UTF8);
                Require(logged.Contains("\"via\":\"summary-card\"") && logged.Contains("고구려 고분군이 세계유산이 되었다."),"메모로: 요약을 근거와 함께 메모로");
                window.ToggleInspector();
                window.TextView.InspectPoint(point);
                window.ShowStart();
                Require(window.InspectorShown && window.InspectText.StartsWith("파란 테두리"),"F12 clears the old inspection on navigation");
                window.ToggleInspector(); Require(window.Panes==null && window.LeftPaneShown && !window.CardsShown,"시작 화면: 왼쪽은 문서 목록, AI 칸은 없음");
                // the left list: this file under 오늘, found by part of its name, pinned to the top
                string title=Reader.DocTitle(file,Path.GetFileName(file));
                Func<bool> listed=()=>window.DocsList.Children.OfType<System.Windows.Controls.Button>().Any(b=>b.Content is System.Windows.Controls.TextBlock && ((System.Windows.Controls.TextBlock)b.Content).Text==title);
                Require(listed(),"왼쪽 목록에 최근 문서");
                window.DocSearch.Text="없는-이름-zz"; Require(!listed(),"찾기 칸으로 거르기");
                window.DocSearch.Text=title.Substring(0,6); Require(listed(),"이름 일부로 찾기");
                window.DocSearch.Text="";
                window.SetPinned(file,true);
                Require(window.DocsList.Children[0] is System.Windows.Controls.TextBlock && ((System.Windows.Controls.TextBlock)window.DocsList.Children[0]).Text=="고정됨" && listed(),"맨 위에 고정");
                window.SetPinned(file,false);
                // opened from the list, the list stays; Ctrl+Shift+O goes to 목차 and back
                var row=window.DocsList.Children.OfType<System.Windows.Controls.Button>().First(b=>b.Content is System.Windows.Controls.TextBlock && ((System.Windows.Controls.TextBlock)b.Content).Text==title);
                row.RaiseEvent(new System.Windows.RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent));
                WaitFor(window,()=>window.Panes!=null);
                Require(window.LeftTab=="docs" && listed(),"목록에서 연 문서: 목록 그대로");
                window.ToggleDocsOutline(); Require(window.LeftTab=="outline","Ctrl+Shift+O: 목차로");
                window.ToggleDocsOutline(); Require(window.LeftTab=="docs" && listed(),"Ctrl+Shift+O: 목록으로");
                window.ShowStart();
                // 모음 and list names: a collection holds the file (out of the dated list), a list name shows instead
                Func<string,bool> shows=(text)=>{
                    Func<System.Windows.DependencyObject,bool> walk=null;
                    walk=(o)=>{
                        var tb=o as System.Windows.Controls.TextBlock;
                        if(tb!=null && tb.Text.Contains(text)) return true;
                        var panel=o as System.Windows.Controls.Panel;
                        if(panel!=null) foreach(System.Windows.UIElement c in panel.Children) if(walk(c)) return true;
                        var cc=o as System.Windows.Controls.ContentControl;
                        if(cc!=null && cc.Content is System.Windows.DependencyObject) return walk((System.Windows.DependencyObject)cc.Content);
                        return false;
                    };
                    return walk(window.DocsList);
                };
                window.AskTextOverride=(t,initial)=>t=="새 모음" ? "시험 모음" : "내가 붙인 이름";
                var made=window.NewCollection(null);
                Require(made!=null && shows("시험 모음"),"새 모음");
                window.MoveDoc(file,made.id);
                Require(window.Library.Holder(file)!=null && window.Library.Holder(file).id==made.id,"모음으로 옮기기");
                window.RenameDoc(file);
                Require(shows("내가 붙인 이름") && Path.GetFileName(file).StartsWith("panes-"),"목록 이름(파일 이름은 그대로)");
                var inner=window.NewCollection(made.id);
                Require(inner!=null && inner.parent==made.id,"모음 안의 모음");
                window.DeleteCollection(made);
                Require(window.Library.Find(made.id)==null && window.Library.Holder(file)==null && window.Library.Find(inner.id).parent==null,"모음 지우기: 문서와 안의 모음은 위로");
                window.DeleteCollection(window.Library.Find(inner.id));
                window.Library.SetName(file,""); window.AskTextOverride=null;
                // 선택: check it and take it off the list (the file stays)
                window.SelectDocs(true);
                Require(window.DocsList.Children.OfType<System.Windows.Controls.CheckBox>().Any(),"선택: 체크 상자");
                window.PickDoc(file,true); window.RemovePickedDocs();
                Require(!window.RecentList().Any(r=>String.Equals(r.path,file,StringComparison.OrdinalIgnoreCase)) && File.Exists(file),"선택한 문서를 목록에서 빼기(파일은 그대로)");
                window.SelectDocs(false);
                window.TextView.SelectAll(); Require(window.TextView.Selected.Contains("왼쪽 목록"),"시작 화면: 최근 격자 대신 왼쪽 목록 안내와 이어 읽기");
                window.FollowLink(new Uri(file).AbsoluteUri);
                WaitFor(window,()=>window.Panes!=null && window.SideCards.Any(k=>k.noteId==note));
                var card=window.SideCards.First(k=>k.noteId==note);
                Require(card.status=="proposed" && window.SideCards.Any(k=>k.kind=="cite"),"곁 칸: 메모 제안 카드, 인용은 다시 열어도 남음");
                Require(window.HasAiSummary,"AI 요약은 이 PC에 저장되어 다시 열면 그대로");
                window.Confirm=q=>true; window.DecideNote(card,true);
                Require(File.ReadAllText(log,Encoding.UTF8).Contains("\"type\":\"note.accept\",\"by\":\"human\",\"via\":\"app\",\"id\":\""+note+"\""),"곁 칸: 확정은 사람의 결정으로 기록");
                Require(window.SideCards.Any(k=>k.noteId==note && k.status=="accepted"),"곁 칸: 확정한 메모 카드");
                window.ShowStart();
                File.WriteAllText(file,File.ReadAllText(file).Replace("<h2>","<h3>").Replace("</h2>","</h3>"),new UTF8Encoding(false));
                window.FollowLink(new Uri(file).AbsoluteUri);
                WaitFor(window,()=>window.Panes!=null);
                Require(!window.HasAiSummary && window.SideCards.Count(k=>k.kind=="section" && k.by=="local")==2,"changed heading structure invalidates cached sections");
                window.Width=760; WaitFor(window,()=>!window.CardsShown && !window.LeftPaneShown);
            } finally {
                window.Close(); File.Delete(file);
                // the test's saved summary
                string saved=Path.Combine(Reader.HistoryFolder,"summaries");
                if(Directory.Exists(saved)) foreach(var f in Directory.GetFiles(saved,"*.json"))
                    if(File.ReadAllText(f,Encoding.UTF8).Contains(Path.GetFileName(file))) File.Delete(f);
            }
        }
        static void VerifyPlainText(string output,DocumentView view) {
            const string source="  똠방각하\t<&amp;>  \r\n\r\n<script>그대로</script>\r끝\n";
            string expected=source.Replace("\r\n","\n").Replace('\r','\n');
            string file=Path.Combine(output,"txt-test-"+Guid.NewGuid().ToString("N")+".txt");
            try {
                foreach(var enc in new Encoding[]{Encoding.GetEncoding(949),new UTF8Encoding(false),new UTF8Encoding(true),Encoding.Unicode,Encoding.BigEndianUnicode,Encoding.UTF32}) {
                    File.WriteAllBytes(file,enc.GetPreamble().Concat(enc.GetBytes(source)).ToArray());
                    string detected;
                    var text=TextFile.Read(File.ReadAllBytes(file),0,out detected);
                    Require(text==source && (enc.CodePage!=949 || detected=="CP949"),"TXT 디코딩 "+enc.WebName);
                    view.Open(text,true);view.SelectAll();
                    Require(view.Selected==expected,"TXT 원문 공백, 태그, 개행 보존");
                    view.Copy(s=>Require(s==expected.Replace("\n","\r\n"),"TXT 복사"));
                }
                string encoding;
                var ambiguous=new byte[]{0xC2,0xA1};
                Require(TextFile.Read(ambiguous,0,out encoding)!=TextFile.Read(ambiguous,949,out encoding),"CP949 수동 선택");
                view.Open(TextFile.Read(new byte[0],0,out encoding),true);view.SelectAll();
                Require(view.Selected=="","빈 TXT");
                view.Stop();
                File.WriteAllBytes(file,Encoding.GetEncoding(949).GetBytes(source));
                var window=new Reader(file){ShowActivated=false,ShowInTaskbar=false,WindowStartupLocation=WindowStartupLocation.Manual,Left=-24000,Top=-24000};
                window.Show();
                try {
                    window.Dispatcher.Invoke(System.Windows.Threading.DispatcherPriority.ApplicationIdle,new Action(delegate{}));
                    Require(window.Title==Path.GetFileName(file)+" · Urtzi","CP949 TXT 창에서 열기");
                } finally {window.Close();}
            } finally {File.Delete(file);}
        }
    }
}
