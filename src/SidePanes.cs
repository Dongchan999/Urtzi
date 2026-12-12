using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Urtzi {
    // A card in the right pane, beside the paragraph it is about.
    sealed class SideCard {
        public string kind, title, text, quote, noteId, status, by;
        public int start, end, index=-1;
        // Section cards: summary lines and facts (each a dictionary with text, start, end).
        public object[] lines, facts;
        public bool factsOpen;
        public FrameworkElement ui;
        public double top=-1, placed, shownTop;
    }

    // Side panes beside a document (engine/side-panes.js).
    // Left, for the person going through the document: 목차 (headings, the one being read is
    // marked) and 주제 (paragraphs that share words, grouped with the engine's kin grouping,
    // wherever they are in the document).
    // Right, the AI's column: cards beside the paragraphs they are about. The AI's citations
    // from the chat and the notes it proposed (confirmed or held here by the person), and,
    // without any AI, date candidates and key sentences from the reader worker on this PC.
    // Every card can bring its source text into view; nothing is decided without a click.
    sealed partial class Reader {
        const double LeftWidth=250, CardsWidth=280, CardGap=8;
        static readonly JavaScriptSerializer PanesJson=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
        Border leftEdge, rightEdge;
        StackPanel leftList;
        ScrollViewer leftScroll;
        Button outlineTab, topicTab, panesButton;
        Canvas cardCanvas;
        TextBlock cardHint;
        bool panesWanted=true, refittingStart;
        // The left pane's tab the person chose: "outline", "topics" or "docs". App screens
        // (start, settings, schedule) have no outline, so they always show "docs".
        string leftChoice="outline";
        string LeftMode {get{return panes==null ? "docs" : leftChoice;}}
        bool showTopics {get{return LeftMode=="topics";}}
        // The left pane would be shown: wanted, not editing, window wide enough.
        internal bool LeftPaneWanted {get{return panesWanted && !editing && ActualWidth>=1000;}}
        Button docsTab;
        StackPanel docsHead, docsList;
        TextBox docSearch;
        string docKind="all";
        // 선택: check boxes on the list, to take several files off it, or empty it.
        bool docSelecting;
        readonly HashSet<string> docPicked=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly List<string> docVisible=new List<string>();
        Button selectButton, removePicked;
        internal bool DocSelecting {get{return docSelecting;}}
        readonly List<Button> kindChips=new List<Button>();
        Dictionary<string,object> panes;
        string panesFile, panesHash;
        // AI summary of this document's sections (HistoryFolder\summaries\<text hash>.json), or null.
        Dictionary<string,object> aiSummary;
        Button summarizeButton;
        bool summarizing;
        CancellationTokenSource summaryCancel;
        // Self-test hook: answers the summary request (system, input) instead of the provider.
        internal static Func<string,string,string> SummaryOverride;
        readonly List<SideCard> cards=new List<SideCard>();
        readonly List<Button> outlineButtons=new List<Button>();
        int[] outlineStarts=new int[0];
        double[] outlineTops=new double[0];
        int outlineCurrent=-2;
        string panesLaidKey;
        double lastScrollMax;
        // The AI's citations from chat answers, by file, for this session.
        readonly Dictionary<string,List<SideCard>> aiCites=new Dictionary<string,List<SideCard>>(StringComparer.OrdinalIgnoreCase);

        internal bool LeftPaneShown {get{return leftEdge!=null && leftEdge.Visibility==Visibility.Visible;}}
        internal bool CardsShown {get{return rightEdge!=null && rightEdge.Visibility==Visibility.Visible;}}
        internal List<SideCard> SideCards {get{return cards;}}
        internal Dictionary<string,object> Panes {get{return panes;}}
        internal StackPanel LeftList {get{return leftList;}}
        internal void ShowTopics(bool topics) { leftChoice=topics ? "topics" : "outline"; BuildLeft(); }
        internal void ShowDocs() { leftChoice="docs"; BuildLeft(); }
        // Ctrl+Shift+O: between the document list and the outline (topics count as the outline side).
        internal void ToggleDocsOutline() {
            if(!LeftPaneShown) { panesWanted=true; FitPanes(); }
            if(LeftMode=="docs") { if(panes!=null) ShowTopics(false); } else ShowDocs();
        }
        static Button PaneTab(string text,string tip) {
            return new Button {Content=text,ToolTip=tip,Padding=new Thickness(10,3,10,3),Margin=new Thickness(0,0,2,0),FontSize=12.5,
                BorderThickness=new Thickness(0),Background=Brushes.Transparent,Cursor=Cursors.Hand};
        }
        static void MarkTab(Button tab,bool on) {
            tab.Background=on ? Hex("#204b4a") : Hex("#e3e8e5");
            tab.Foreground=on ? Brushes.White : Hex("#204b4a");
            tab.FontWeight=on ? FontWeights.Bold : FontWeights.Normal;
        }
        internal string LeftTab {get{return LeftMode;}}
        internal TextBox DocSearch {get{return docSearch;}}
        internal StackPanel DocsList {get{return docsList;}}

        void InitPanes(DockPanel frame,DockPanel tools) {
            panesButton=Tool("곁 칸",delegate { panesWanted=!panesWanted; FitPanes(); });
            panesButton.ToolTip="왼쪽 목차·주제와 오른쪽 AI 칸 보이기/숨기기 (Ctrl+Shift+L)";
            DockPanel.SetDock(panesButton,Dock.Right);
            // Before the file name, which is the toolbar's last (filling) child; added after it, the
            // button itself would fill the whole bar.
            int fill=tools.Children.IndexOf(label);
            if(fill>=0) tools.Children.Insert(fill,panesButton); else tools.Children.Add(panesButton);

            var left=new DockPanel {Width=LeftWidth,Background=Hex("#f3f5f2"),LastChildFill=true};
            leftEdge=new Border {BorderBrush=Hex("#c9d2ce"),BorderThickness=new Thickness(0,0,1,0),Child=left,Visibility=Visibility.Collapsed};
            DockPanel.SetDock(leftEdge,Dock.Left); frame.Children.Add(leftEdge);
            // Tabs, not buttons: a strip with a line under it, the chosen tab filled (the action
            // buttons under it, 열기 · 일정 …, keep the usual button look).
            var tabs=new StackPanel {Orientation=Orientation.Horizontal};
            var tabStrip=new Border {Child=tabs,BorderBrush=Hex("#204b4a"),BorderThickness=new Thickness(0,0,0,2),Margin=new Thickness(6,8,6,8)};
            docsTab=PaneTab("문서 목록","고정한 문서와 최근 문서. 찾기 칸과 종류로 거를 수 있습니다. (Ctrl+Shift+O: 목록 ↔ 목차)");
            docsTab.Click+=delegate { ShowDocs(); };
            tabs.Children.Add(docsTab);
            outlineTab=PaneTab("목차","문서의 제목 순서. 누르면 그 자리로 갑니다. (Ctrl+Shift+O: 목록 ↔ 목차)");
            topicTab=PaneTab("주제","같은 낱말을 나누는 문단끼리 묶었습니다. 문서 순서와 상관없이 모입니다.");
            outlineTab.Click+=delegate { ShowTopics(false); };
            topicTab.Click+=delegate { ShowTopics(true); };
            tabs.Children.Add(outlineTab); tabs.Children.Add(topicTab);
            DockPanel.SetDock(tabStrip,Dock.Top); left.Children.Add(tabStrip);
            leftList=new StackPanel {Margin=new Thickness(6,0,6,10)};
            BuildDocsHead();
            leftScroll=new ScrollViewer {Content=leftList,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled,Focusable=false};
            left.Children.Add(leftScroll);

            var right=new DockPanel {Width=CardsWidth,Background=Hex("#f7f6f1"),LastChildFill=true};
            rightEdge=new Border {BorderBrush=Hex("#c9d2ce"),BorderThickness=new Thickness(1,0,0,0),Child=right,Visibility=Visibility.Collapsed};
            DockPanel.SetDock(rightEdge,Dock.Right); frame.Children.Add(rightEdge);
            var head=new DockPanel {Margin=new Thickness(10,8,8,2)};
            var talk=new Button {Content="AI 대화",Padding=new Thickness(8,1,8,1),ToolTip="AI와 대화 (Ctrl+Shift+A)"};
            talk.Click+=delegate { ToggleChat(); };
            DockPanel.SetDock(talk,Dock.Right); head.Children.Add(talk);
            summarizeButton=new Button {Content="AI 요약",Padding=new Thickness(8,1,8,1),Margin=new Thickness(0,0,4,0),
                ToolTip="장마다 2~3줄 요약을 AI에게 맡깁니다(누를 때만, 확인을 받고). 요약의 문장마다 문서의 근거가 붙고, 근거가 문서에 없는 문장은 버립니다. 결과는 이 PC에 저장되어 같은 문서면 다시 보내지 않습니다."};
            // pressed again while it runs: cancel (a small model on this PC can take minutes)
            summarizeButton.Click+=delegate { if(summarizing) { if(summaryCancel!=null) summaryCancel.Cancel(); } else SummarizeDocument(); };
            DockPanel.SetDock(summarizeButton,Dock.Right); head.Children.Add(summarizeButton);
            mapButton=new Button {Content="지도",Padding=new Thickness(8,1,8,1),Margin=new Thickness(0,0,4,0),
                ToolTip="문서 지도(실험): 장을 상자로, 장 순서·같은 낱말·같은 숫자를 선으로 (Ctrl+Shift+M). 설정에서 끌 수 있습니다.",
                Visibility=MapEnabled ? Visibility.Visible : Visibility.Collapsed};
            mapButton.Click+=delegate { OpenMap(); };
            DockPanel.SetDock(mapButton,Dock.Right); head.Children.Add(mapButton);
            head.Children.Add(new TextBlock {Text="AI 칸",FontSize=15,FontWeight=FontWeights.Bold,Foreground=Hex("#204b4a"),VerticalAlignment=VerticalAlignment.Center});
            DockPanel.SetDock(head,Dock.Top); right.Children.Add(head);
            cardHint=new TextBlock {TextWrapping=TextWrapping.Wrap,FontSize=11,Foreground=Hex("#66716c"),Margin=new Thickness(10,0,10,6)};
            DockPanel.SetDock(cardHint,Dock.Top); right.Children.Add(cardHint);
            cardCanvas=new Canvas {ClipToBounds=true};
            right.Children.Add(cardCanvas);
            SizeChanged+=delegate { FitPanes(); };
        }

        // After a document opens (or an app page is shown): rebuild both panes for it.
        void RefreshPanes() {
            panes=null; panesFile=null; aiSummary=null; panesHash=null; panesLaidKey=null; outlineCurrent=-2;
            cards.Clear(); if(cardCanvas!=null) cardCanvas.Children.Clear();
            string file=OpenFileOrNull();
            if(file!=null && leftEdge!=null) {
                try {
                    panes=PanesJson.DeserializeObject(engine.SidePanes(LocalNow().Substring(0,10))) as Dictionary<string,object>;
                    panesFile=file; panesHash=TextHash(engine.Plain ?? ""); aiSummary=LoadSummary(panesHash);
                } catch(Exception e) { panes=null; status.Text="곁 칸을 만들지 못했습니다: "+e.Message; }
            }
            if(panes!=null) BuildCards();
            BuildLeft();
            FitPanes();
        }

        // Shown when wanted, a document is open and the window is wide enough: the outline from
        // 1000px (the default 850px window keeps the whole width for the document), the cards
        // from 1100px beside an open chat.
        void FitPanes() {
            if(leftEdge==null) return;
            bool any=panesWanted && panes!=null;
            double room=ActualWidth-(ChatOpen ? 400 : 0);
            var leftWant=LeftPaneWanted ? Visibility.Visible : Visibility.Collapsed;
            var rightWant=any && room>=1100 ? Visibility.Visible : Visibility.Collapsed;
            if(leftEdge.Visibility!=leftWant) {
                leftEdge.Visibility=leftWant;
                if(leftWant==Visibility.Visible && leftList.Children.Count==0) BuildLeft();
                // The start page shows every recent file only when this list is not beside it.
                if(onStart && !refittingStart) { refittingStart=true; try { view.OpenStart(StartJson()); } finally { refittingStart=false; } }
            }
            if(rightEdge.Visibility!=rightWant) { rightEdge.Visibility=rightWant; panesLaidKey=null; }
            if(panesButton!=null) panesButton.FontWeight=panesWanted ? FontWeights.Bold : FontWeights.Normal;
            PlacePanes();
        }

        static int PaneInt(Dictionary<string,object> d,string key) { object v; return d!=null && d.TryGetValue(key,out v) && v!=null ? Convert.ToInt32(v,CultureInfo.InvariantCulture) : -1; }
        static string PaneText(Dictionary<string,object> d,string key) { object v; return d!=null && d.TryGetValue(key,out v) && v!=null ? Convert.ToString(v,CultureInfo.InvariantCulture) : ""; }
        static object[] PaneList(Dictionary<string,object> d,string key) { object v; return d!=null && d.TryGetValue(key,out v) ? v as object[] ?? new object[0] : new object[0]; }

        // ------------------------------------------------------------ left: 목차 · 주제
        void BuildLeft() {
            if(leftList==null) return;
            leftList.Children.Clear(); outlineButtons.Clear(); outlineCurrent=-2;
            string mode=LeftMode;
            MarkTab(docsTab,mode=="docs"); MarkTab(outlineTab,mode=="outline"); MarkTab(topicTab,mode=="topics");
            outlineTab.Visibility=topicTab.Visibility=panes==null ? Visibility.Collapsed : Visibility.Visible;
            outlineStarts=new int[0]; panesLaidKey=null;
            if(mode=="docs") { leftList.Children.Add(docsHead); leftList.Children.Add(docsList); RefreshDocList(); }
            if(panes==null) return;
            var outline=PaneList(panes,"outline").OfType<Dictionary<string,object>>().ToList();
            outlineStarts=outline.Select(h=>PaneInt(h,"start")).ToArray();
            if(mode=="docs") return;
            if(!showTopics) {
                if(outline.Count==0) { leftList.Children.Add(Hint("제목이 없는 문서입니다. 주제 탭에서 내용끼리 묶어 볼 수 있습니다.")); return; }
                int top=outline.Min(h=>PaneInt(h,"level"));
                foreach(var h in outline) {
                    int start=PaneInt(h,"start"), level=Math.Max(0,PaneInt(h,"level")-top);
                    var b=FlatButton(PaneText(h,"text"),level==0 ? 13.5 : 12.5,level==0 ? FontWeights.SemiBold : FontWeights.Normal);
                    b.Margin=new Thickness(level*12,0,0,1);
                    b.Click+=delegate { view.ScrollToOffset(start); view.Focus(); };
                    outlineButtons.Add(b); leftList.Children.Add(b);
                }
                panesLaidKey=null; PlacePanes();
            } else {
                var topics=PaneList(panes,"topics").OfType<Dictionary<string,object>>().ToList();
                if(topics.Count==0) { leftList.Children.Add(Hint("함께 묶을 만큼 낱말이 겹치는 문단이 없습니다.")); return; }
                leftList.Children.Add(Hint("같은 낱말을 나누는 문단끼리 묶었습니다(이 PC에서, AI 없이). 누르면 그 문단이 선택됩니다."));
                foreach(var t in topics) {
                    var box=new StackPanel {Margin=new Thickness(0,4,0,8)};
                    box.Children.Add(new TextBlock {Text=PaneText(t,"label"),FontWeight=FontWeights.Bold,FontSize=13.5,Foreground=Hex("#204b4a"),TextWrapping=TextWrapping.Wrap});
                    var sections=PaneList(t,"sections").Select(section=>Convert.ToString(section,CultureInfo.InvariantCulture)).ToArray();
                    box.Children.Add(new TextBlock {Text=PaneInt(t,"count")+"곳"+(sections.Length>0 ? " · "+String.Join(", ",sections.Take(4))+(sections.Length>4 ? " …" : "") : ""),
                        FontSize=11,Foreground=Hex("#66716c"),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,2)});
                    foreach(var item in PaneList(t,"items").OfType<Dictionary<string,object>>()) {
                        int s=PaneInt(item,"start"), e=PaneInt(item,"end");
                        var b=FlatButton(PaneText(item,"text"),12,FontWeights.Normal);
                        b.Margin=new Thickness(6,0,0,1);
                        b.ToolTip=PaneText(item,"section");
                        b.Click+=delegate { view.ShowRange(s,e,null); view.Focus(); };
                        box.Children.Add(b);
                    }
                    leftList.Children.Add(box);
                }
            }
        }
        static TextBlock Hint(string text) { return new TextBlock {Text=text,TextWrapping=TextWrapping.Wrap,FontSize=11.5,Foreground=Hex("#66716c"),Margin=new Thickness(2,2,2,8)}; }
        static Button FlatButton(string text,double size,FontWeight weight) {
            return new Button {Content=new TextBlock {Text=text,TextWrapping=TextWrapping.Wrap,FontSize=size,FontWeight=weight},
                Background=Brushes.Transparent,BorderThickness=new Thickness(0),HorizontalContentAlignment=HorizontalAlignment.Left,
                Padding=new Thickness(4,2,4,2),Cursor=Cursors.Hand,Focusable=true};
        }

        // ------------------------------------------------------------ left: 문서 (pinned and recent)
        void BuildDocsHead() {
            docsHead=new StackPanel {Margin=new Thickness(0,0,0,6)};
            var go=new WrapPanel {Margin=new Thickness(0,0,0,6)};
            var open=SmallButton("열기"); open.ToolTip="문서 열기 (Ctrl+O)"; open.Click+=delegate { Choose(); }; go.Children.Add(open);
            var plan=SmallButton("일정"); plan.Click+=delegate { GoPlan(); }; go.Children.Add(plan);
            var board=SmallButton("연구 보드"); board.ToolTip="메모 기록(연구 보드)을 엽니다."; board.Click+=delegate { OpenBoard(); }; go.Children.Add(board);
            selectButton=SmallButton("선택"); selectButton.ToolTip="여러 문서를 골라 목록에서 빼거나, 목록을 비웁니다. 파일은 지우지 않습니다.";
            selectButton.Click+=delegate { SelectDocs(!docSelecting); }; go.Children.Add(selectButton);
            docsHead.Children.Add(go);
            docSearch=new TextBox {Margin=new Thickness(0,0,0,4),ToolTip="이름 일부로 거르기"};
            docSearch.TextChanged+=delegate { RefreshDocList(); };
            docsHead.Children.Add(docSearch);
            var chips=new WrapPanel();
            foreach(var pair in new[]{new[]{"all","전체"},new[]{"web","웹"},new[]{"doc","문서"},new[]{"sheet","표"},new[]{"board","보드"}}) {
                string key=pair[0];
                var chip=new Button {Content=pair[1],Tag=key,Padding=new Thickness(7,0,7,0),Margin=new Thickness(0,0,3,3),FontSize=11.5,Background=Brushes.Transparent};
                chip.Click+=delegate { docKind=key; RefreshDocList(); };
                kindChips.Add(chip); chips.Children.Add(chip);
            }
            docsHead.Children.Add(chips);
            docsList=new StackPanel();
        }
        void OpenBoard() {
            string mem=LoadSettings().memory;
            string log=String.IsNullOrEmpty(mem) ? null : Path.Combine(mem,"log.jsonl");
            if(log==null || !File.Exists(log)) { status.Text="아직 메모 기록이 없습니다. AI 칸이나 대화에서 메모를 남기면 연구 보드가 생깁니다."; return; }
            ReadFile(log);
        }
        // web: pages sent from Chrome; board: memory logs; sheet: tables; doc: everything else.
        static string DocGroup(string path) {
            string ext=Path.GetExtension(path ?? "").ToLowerInvariant();
            try {
                string web=Path.GetFullPath(ChromeHost.SaveFolder).TrimEnd('\\','/')+Path.DirectorySeparatorChar;
                if(path.StartsWith(web,StringComparison.OrdinalIgnoreCase)) return "web";
            } catch(Exception) {}
            if(ext==".jsonl") return "board";
            if(ext==".xlsx" || ext==".csv") return "sheet";
            return "doc";
        }
        static readonly Regex SavedPrefix=new Regex(@"^\d{4}-\d{2}-\d{2} \d{4} ");
        // The name to show: without the extension and without the date a sent page's name starts with.
        internal static string DocTitle(string path,string name) {
            string t=Path.GetFileNameWithoutExtension(name ?? Path.GetFileName(path ?? ""));
            t=SavedPrefix.Replace(t,"");
            return t.Length>0 ? t : (name ?? "");
        }
        static string DayGroup(string opened,DateTime today) {
            DateTime t;
            if(!DateTime.TryParseExact(opened ?? "","yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out t)) return "이전";
            int days=(int)(today.Date-t.Date).TotalDays;
            return days<=0 ? "오늘" : days==1 ? "어제" : days<7 ? "이번 주" : "이전";
        }
        static List<string> Pinned() { var p=LoadSettings().pinned; return p==null ? new List<string>() : p.Where(x=>!String.IsNullOrEmpty(x)).ToList(); }
        internal void SetPinned(string path,bool pin) {
            var settings=LoadSettings();
            var list=settings.pinned ?? new List<string>();
            list.RemoveAll(x=>String.Equals(x,path,StringComparison.OrdinalIgnoreCase));
            if(pin) list.Insert(0,path);
            settings.pinned=list;
            try { SaveSettings(settings); } catch(Exception e) { status.Text="고정을 저장하지 못했습니다: "+e.Message; }
            RefreshDocList();
        }
        // The list: pinned first, then recent files by day (오늘, 어제, 이번 주, 이전), filtered by the
        // search text and the kind chip; files that are gone are gathered at the end.
        internal void SelectDocs(bool on) {
            docSelecting=on; docPicked.Clear();
            if(selectButton!=null) selectButton.Content=on ? "선택 끝" : "선택";
            RefreshDocList();
        }
        internal void PickDoc(string path,bool pick) { if(pick) docPicked.Add(path); else docPicked.Remove(path); UpdatePicked(); }
        void UpdatePicked() {
            if(removePicked==null) return;
            removePicked.Content="선택한 "+docPicked.Count+"개 빼기"; removePicked.IsEnabled=docPicked.Count>0;
        }
        // Take the chosen files off the list (and off the pins); the files themselves stay.
        internal void RemovePickedDocs() {
            if(docPicked.Count==0) return;
            var pins=Pinned();
            foreach(var path in docPicked.ToList()) {
                Recent.Remove(path);
                try { if(Library.Holder(path)!=null) Library.Move(path,null); } catch(Exception) {}
                if(pins.Any(p=>String.Equals(p,path,StringComparison.OrdinalIgnoreCase))) SetPinned(path,false);
            }
            status.Text="목록에서 "+docPicked.Count+"개를 뺐습니다. 파일은 그대로입니다.";
            docPicked.Clear(); RefreshDocList(); if(onStart) ShowStart();
        }
        internal void ClearRecentDocs() {
            string message="최근 문서 목록을 모두 비울까요?\n고정한 문서, 읽던 위치, 파일 자체는 그대로 남습니다.";
            bool yes=Confirm!=null ? Confirm(message) : MessageBox.Show(this,message,"Urtzi",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            Recent.Clear(); status.Text="최근 문서 목록을 비웠습니다.";
            docPicked.Clear(); RefreshDocList(); if(onStart) ShowStart();
        }
        internal void RefreshDocList() {
            if(docsList==null) return;
            docsList.Children.Clear(); docVisible.Clear();
            if(docSelecting) {
                var bar=new WrapPanel {Margin=new Thickness(0,2,0,4)};
                removePicked=SmallButton(""); removePicked.Click+=delegate { RemovePickedDocs(); }; bar.Children.Add(removePicked);
                var all=SmallButton("모두 선택"); all.Click+=delegate { foreach(var p in docVisible) docPicked.Add(p); RefreshDocList(); }; bar.Children.Add(all);
                var clear=SmallButton("목록 전체 비우기"); clear.Click+=delegate { ClearRecentDocs(); }; bar.Children.Add(clear);
                docsList.Children.Add(bar);
                UpdatePicked();
            }
            foreach(var chip in kindChips) chip.FontWeight=(string)chip.Tag==docKind ? FontWeights.Bold : FontWeights.Normal;
            string find=(docSearch.Text ?? "").Trim();
            var pinned=Pinned();
            var recent=Recent.Load();
            var library=Library;
            Func<string,string,string> titleOf=(path,name)=>library.NameOf(path) ?? DocTitle(path,name);
            Func<string,string,bool> keep=(path,name)=>
                (docKind=="all" || DocGroup(path)==docKind) &&
                (find.Length==0 || (name ?? "").IndexOf(find,StringComparison.OrdinalIgnoreCase)>=0 || titleOf(path,name).IndexOf(find,StringComparison.OrdinalIgnoreCase)>=0);
            var gone=new List<RecentEntry>();
            int shown=0;
            // The same name from two folders (an example in two versions): add the folder to tell them apart.
            var titles=new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);
            var paths=pinned.Concat(recent.Select(r=>r.path))
                .Concat(library.Data.collections.SelectMany(c=>c.items))
                .Where(path=>!String.IsNullOrEmpty(path)).Distinct(StringComparer.OrdinalIgnoreCase);
            foreach(var path in paths) {
                string name=Path.GetFileName(path);
                if(!keep(path,name)) continue;
                string title=titleOf(path,name);
                int count; titles.TryGetValue(title,out count); titles[title]=count+1;
            }
            Func<string,string,string> shownTitle=(path,name)=>{
                string t=titleOf(path,name); int n;
                return titles.TryGetValue(t,out n) && n>1 ? t+" · "+ShortFolder(path) : t;
            };
            var pins=pinned.Where(p=>keep(p,Path.GetFileName(p))).ToList();
            if(pins.Count>0) {
                docsList.Children.Add(GroupLabel("고정됨"));
                foreach(var pinPath in pins) { docsList.Children.Add(DocRow(pinPath,Path.GetFileName(pinPath),shownTitle(pinPath,Path.GetFileName(pinPath)),null,true,!File.Exists(pinPath),0)); docVisible.Add(pinPath); shown++; }
            }
            // 모음: collections with their documents (and collections inside them), pinned ones first.
            var head=new DockPanel {Margin=new Thickness(0,0,0,0)};
            var make=SmallButton("+ 새 모음"); make.FontSize=11; make.ToolTip="문서를 모아 둘 공간을 만듭니다. 문서는 오른쪽 클릭 → 모음으로 옮기기.";
            make.Click+=delegate { NewCollection(null); };
            DockPanel.SetDock(make,Dock.Right); head.Children.Add(make); head.Children.Add(GroupLabel("모음"));
            docsList.Children.Add(head);
            Func<DocCollection,int,int> addCollection=null;
            addCollection=(c,depth)=>{
                bool open=openCollections.Contains(c.id) || find.Length>0;
                int inside=0;
                var kids=new StackPanel();
                foreach(var k in library.Children(c.id)) {
                    var holder=new StackPanel();
                    var saved=docsList; docsList=holder;
                    int n=addCollection(k,depth+1);
                    docsList=saved;
                    if(n>0 || find.Length==0) { kids.Children.Add(holder); inside+=n; }
                }
                foreach(var path in c.items) {
                    string name=Path.GetFileName(path);
                    if(!keep(path,name)) continue;
                    kids.Children.Add(DocRow(path,name,shownTitle(path,name),null,pinned.Any(p=>String.Equals(p,path,StringComparison.OrdinalIgnoreCase)),!File.Exists(path),depth+1));
                    docVisible.Add(path); inside++;
                }
                bool named=find.Length>0 && c.name.IndexOf(find,StringComparison.OrdinalIgnoreCase)>=0;
                if(find.Length>0 && inside==0 && !named) return 0;
                var toggle=FlatButton((open ? "▾ " : "▸ ")+(c.pinned ? "📌 " : "")+c.name+"  "+library.Count(c.id),12.5,FontWeights.SemiBold);
                toggle.Margin=new Thickness(depth*12,0,0,1);
                toggle.ToolTip="누르면 펴고 접습니다. 오른쪽 클릭: 이름 바꾸기, 안에 새 모음, 고정, 지우기";
                string id=c.id;
                toggle.Click+=delegate { if(!openCollections.Remove(id)) openCollections.Add(id); RefreshDocList(); };
                toggle.ContextMenu=CollectionMenu(c);
                docsList.Children.Add(toggle);
                if(open) docsList.Children.Add(kids);
                return Math.Max(inside,named ? 1 : 0);
            };
            foreach(var top in library.Children(null)) addCollection(top,0);
            if(library.Data.collections.Count==0) docsList.Children.Add(Hint("모음이 없습니다. 자주 함께 보는 문서를 \"+ 새 모음\"으로 묶어 두세요."));
            string group=null;
            DateTime today=DateTime.Now;
            foreach(var e in recent) {
                if(pinned.Any(p=>String.Equals(p,e.path,StringComparison.OrdinalIgnoreCase)) || library.Holder(e.path)!=null || !keep(e.path,e.name)) continue;
                bool exists=false;
                try { exists=File.Exists(e.path); } catch(Exception) {}
                if(!exists) { gone.Add(e); continue; }
                string g=DayGroup(e.opened,today);
                if(g!=group) { group=g; docsList.Children.Add(GroupLabel(g)); }
                docsList.Children.Add(DocRow(e.path,e.name,shownTitle(e.path,e.name),e.opened,false,false,0)); docVisible.Add(e.path); shown++;
            }
            if(shown==0 && gone.Count==0) docsList.Children.Add(Hint(find.Length>0 || docKind!="all" ? "맞는 문서가 없습니다." : "아직 연 문서가 없습니다. 문서를 열면 여기에 남습니다."));
            if(gone.Count>0) {
                var tidy=SmallButton("없는 파일 "+gone.Count+"개 정리");
                tidy.ToolTip=String.Join("\n",gone.Take(20).Select(x=>x.path));
                tidy.Margin=new Thickness(0,8,0,0);
                tidy.Click+=delegate { Recent.RemoveMany(gone.Where(x=>!File.Exists(x.path)).Select(x=>x.path)); RefreshDocList(); if(onStart) ShowStart(); };
                docsList.Children.Add(tidy);
            }
        }
        static TextBlock GroupLabel(string text) { return new TextBlock {Text=text,FontSize=11,FontWeight=FontWeights.Bold,Foreground=Hex("#66716c"),Margin=new Thickness(4,8,0,2)}; }
        // Last two folders of a path: "Urtzi_0_7_7\examples".
        static string ShortFolder(string path) {
            var parts=(Path.GetDirectoryName(path) ?? "").Split(new[]{'\\','/'},StringSplitOptions.RemoveEmptyEntries);
            return String.Join("\\",parts.Skip(Math.Max(0,parts.Length-2)));
        }
        FrameworkElement DocRow(string path,string name,string title,string opened,bool pinned,bool missing,int depth) {
            string group=DocGroup(path);
            string kind=group=="web" ? "웹" : group=="board" ? "보드" : group=="sheet" ? "표" : Path.GetExtension(path).TrimStart('.').ToUpperInvariant();
            if(docSelecting) {
                var box=new CheckBox {Content=new TextBlock {Text=title,TextWrapping=TextWrapping.Wrap,FontSize=12.5},IsChecked=docPicked.Contains(path),
                    Margin=new Thickness(4+depth*12,2,0,2),ToolTip=path};
                box.Checked+=delegate { PickDoc(path,true); };
                box.Unchecked+=delegate { PickDoc(path,false); };
                return box;
            }
            var b=FlatButton(title,12.5,FontWeights.Normal);
            b.Margin=new Thickness(depth*12,0,0,1);
            if(missing) b.Foreground=Hex("#8a8f8c");
            if(currentPath!=null && String.Equals(currentPath,path,StringComparison.OrdinalIgnoreCase)) b.Background=Hex("#dbe7e2");
            DateTime t;
            string when=DateTime.TryParseExact(opened ?? "","yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out t) ? t.ToString("M월 d일 HH:mm",CultureInfo.InvariantCulture) : "";
            b.ToolTip=(name ?? Path.GetFileName(path))+"\n"+kind+(when.Length>0 ? " · "+when : "")+(missing ? " · 파일을 찾을 수 없음" : "")+"\n"+path;
            b.Click+=delegate {
                if(!File.Exists(path)) { status.Text="파일을 찾을 수 없습니다: "+path; return; }
                // Opened from the list: the list stays (the person is going through documents);
                // 목차 is one tab away. Opened any other way, the pane keeps the tab it had.
                leftChoice="docs";
                ReadFile(path);
            };
            var menu=new ContextMenu();
            var rename=new MenuItem {Header="목록 이름 바꾸기…"}; rename.Click+=delegate { RenameDoc(path); }; menu.Items.Add(rename);
            menu.Items.Add(MoveMenu(path));
            if(Library.Holder(path)!=null) { var outOf=new MenuItem {Header="모음에서 빼기"}; outOf.Click+=delegate { MoveDoc(path,null); }; menu.Items.Add(outOf); }
            var pin=new MenuItem {Header=pinned ? "고정 풀기" : "맨 위에 고정"}; pin.Click+=delegate { SetPinned(path,!pinned); }; menu.Items.Add(pin);
            var reveal=new MenuItem {Header="탐색기에서 보기"};
            reveal.Click+=delegate { if(File.Exists(path) && Confirm==null) Process.Start(new ProcessStartInfo("explorer.exe","/select,\""+path+"\"") {UseShellExecute=false}); };
            menu.Items.Add(reveal);
            if(!pinned) { var drop=new MenuItem {Header="목록에서 빼기"}; drop.Click+=delegate { Recent.Remove(path); RefreshDocList(); }; menu.Items.Add(drop); }
            b.ContextMenu=menu;
            return b;
        }

        // ------------------------------------------------------------ right: the AI's column
        void BuildCards() {
            cards.Clear(); cardCanvas.Children.Clear(); panesLaidKey=null;
            if(panes==null) return;
            foreach(var c in PaneList(panes,"cards").OfType<Dictionary<string,object>>()) {
                string kind=PaneText(c,"kind");
                if(kind=="date") cards.Add(new SideCard {kind="date",start=PaneInt(c,"start"),end=PaneInt(c,"end"),index=PaneInt(c,"index"),title=PaneText(c,"title"),text=PaneText(c,"when"),quote=PaneText(c,"quote"),by="local"});
                else if(kind=="key") cards.Add(new SideCard {kind="key",start=PaneInt(c,"start"),end=PaneInt(c,"end"),text=PaneText(c,"text"),by="local"});
            }
            // One card per section: the AI's summary when there is one for this text, otherwise
            // the reader worker's two key sentences. The facts always come from this PC.
            var ai=new Dictionary<int,Dictionary<string,object>>();
            foreach(var x in PaneList(aiSummary,"sections").OfType<Dictionary<string,object>>()) ai[PaneInt(x,"index")]=x;
            foreach(var s in PaneList(panes,"sections").OfType<Dictionary<string,object>>()) {
                int i=PaneInt(s,"index");
                Dictionary<string,object> made;
                bool byAi=ai.TryGetValue(i,out made) && PaneText(made,"title")==PaneText(s,"title") &&
                    PaneInt(made,"start")==PaneInt(s,"start") && PaneInt(made,"end")==PaneInt(s,"end") && PaneInt(made,"level")==PaneInt(s,"level");
                cards.Add(new SideCard {kind="section",index=i,title=PaneText(s,"title"),start=PaneInt(s,"start"),end=PaneInt(s,"end"),
                    by=byAi ? "ai" : "local",lines=byAi ? PaneList(made,"lines") : PaneList(s,"lines"),facts=PaneList(s,"facts")});
            }
            string mem=LoadSettings().memory;
            if(!String.IsNullOrEmpty(mem) && panesFile!=null) {
                string log=Path.Combine(mem,"log.jsonl");
                try {
                    if(File.Exists(log)) foreach(var n in ((object[])PanesJson.DeserializeObject(engine.MemoryFor(ReadLog(log),panesFile))).OfType<Dictionary<string,object>>())
                        cards.Add(new SideCard {kind="note",noteId=PaneText(n,"id"),status=PaneText(n,"status"),by=PaneText(n,"by"),title=PaneText(n,"topic"),text=PaneText(n,"text"),quote=PaneText(n,"quote"),start=PaneInt(n,"start"),end=PaneInt(n,"end")});
                } catch(Exception e) { status.Text="메모 기록을 읽을 수 없습니다: "+e.Message; }
            }
            List<SideCard> cites;
            if(panesFile!=null && aiCites.TryGetValue(panesFile,out cites)) cards.AddRange(cites.Select(c=>new SideCard {kind=c.kind,by=c.by,start=c.start,end=c.end,quote=c.quote,text=c.text}));
            string plain=engine.Plain ?? "";
            foreach(var card in cards) {
                if((card.kind!="note" && card.kind!="cite") || String.IsNullOrEmpty(card.quote)) continue;
                int start=DocumentView.EvidenceStart(plain,card.start,card.end,card.quote);
                if(start>=0) { card.start=start; card.end=start+card.quote.Length; }
            }
            cards.RemoveAll(bad=>bad.start<0 || bad.end<bad.start || bad.end>plain.Length);
            // Reading order; at one place the AI's cards come first, then notes, dates, key sentences.
            cards.Sort((a,b)=>a.start!=b.start ? a.start.CompareTo(b.start) : Rank(a).CompareTo(Rank(b)));
            foreach(var card in cards) { card.ui=CardUi(card); cardCanvas.Children.Add(card.ui); card.ui.Measure(new Size(CardsWidth-20,double.PositiveInfinity)); }
            cardHint.Text=HasAiSummary ? "장 요약: "+PaneText(aiSummary,"provider")+" · "+PaneText(aiSummary,"model")+" · "+PaneText(aiSummary,"at")+". 문장을 누르면 근거가 선택됩니다."
                : "장 요약은 이 PC의 읽기 일꾼이 고른 문장입니다(AI 아님). \"AI 요약\"을 누르면 AI가 장마다 요약하고, 문장마다 근거를 붙입니다.";
            PlacePanes();
        }
        static int Rank(SideCard k) { return k.kind=="section" ? 0 : k.kind=="cite" ? 1 : k.kind=="note" ? 2 : k.kind=="date" ? 3 : 4; }

        FrameworkElement CardUi(SideCard k) {
            if(k.kind=="section") return SectionUi(k);
            string head, back, edge;
            switch(k.kind) {
                case "cite": head="AI가 인용한 곳"; back="#e8f0fb"; edge="#9db5d8"; break;
                case "note": head=k.status=="accepted" ? "확정한 메모 · "+k.title : (k.by=="ai" ? "AI 메모 제안 · " : "메모 제안 · ")+k.title; back=k.status=="accepted" ? "#eef5ec" : "#fff4dc"; edge=k.status=="accepted" ? "#9cc39a" : "#e0b65a"; break;
                case "date": head="다가오는 날짜 · "+When(k.text)+" (이 PC)"; back="#f1efe8"; edge="#cfc8b4"; break;
                default: head="핵심 문장 (이 PC의 읽기 일꾼)"; back="#ffffff"; edge="#d9dedb"; break;
            }
            var stack=new StackPanel();
            stack.Children.Add(new TextBlock {Text=head,FontSize=11,FontWeight=FontWeights.Bold,Foreground=Hex("#4c5a55"),TextWrapping=TextWrapping.Wrap});
            string body=k.kind=="date" ? k.title : k.text;
            if(!String.IsNullOrEmpty(body)) stack.Children.Add(new TextBlock {Text=Shorten(body,220),FontSize=12.5,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,2,0,0)});
            if(k.kind=="cite" && !String.IsNullOrEmpty(k.quote))
                stack.Children.Add(new TextBlock {Text="“"+Shorten(k.quote,90)+"”",FontSize=11,Foreground=Hex("#5a6661"),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,2,0,0)});
            var row=new WrapPanel {Margin=new Thickness(0,4,0,0)};
            if(k.kind=="note" && k.status=="proposed") {
                var yes=SmallButton("확정"); yes.Click+=delegate { DecideNote(k,true); }; row.Children.Add(yes);
                var hold=SmallButton("보류"); hold.Click+=delegate { DecideNote(k,false); }; row.Children.Add(hold);
            }
            if(k.kind=="date") { var add=SmallButton("일정에 넣기"); add.ToolTip="이 날짜를 내 일정에 넣고 알림을 받습니다. 넣기 전에 제목과 시각을 고칠 수 있습니다."; add.Click+=delegate { AddDateCard(k); }; row.Children.Add(add); }
            if(row.Children.Count>0) stack.Children.Add(row);
            var card=new Border {Child=stack,Background=Hex(back),BorderBrush=Hex(edge),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(6),
                Padding=new Thickness(8,6,8,6),Width=CardsWidth-20,Cursor=Cursors.Hand,ToolTip="누르면 문서의 그 자리가 선택됩니다"};
            card.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs e) {
                if(e.OriginalSource is DependencyObject && InsideButton((DependencyObject)e.OriginalSource)) return;
                if(!view.ShowRange(k.start,k.end,k.kind=="cite" || k.kind=="note" ? k.quote : null)) status.Text="문서가 바뀌어 그 글을 찾지 못했습니다.";
                else if(FollowNote(k.quote)!=null) status.Text=FollowNote(k.quote);
                e.Handled=true;
            };
            card.Measure(new Size(CardsWidth-20,double.PositiveInfinity));
            return card;
        }
        static bool InsideButton(DependencyObject d) {
            for(;d!=null;d=d is Visual ? VisualTreeHelper.GetParent(d) : LogicalTreeHelper.GetParent(d)) if(d is Button) return true;
            return false;
        }
        static Button SmallButton(string text) { return new Button {Content=text,Padding=new Thickness(8,0,8,0),Margin=new Thickness(0,0,4,0),FontSize=12}; }
        static string When(string iso) {
            DateTime t;
            if(DateTime.TryParseExact(iso,"yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out t)) return t.ToString("yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture);
            return iso;
        }

        // Cards follow the document: each sits at its paragraph's height (in the document, so
        // scrolling only moves them), pushed down when the one above is in the way.
        void PlacePanes() {
            if(panes==null || leftEdge==null || (!LeftPaneShown && !CardsShown)) return;
            double scroll=view.Scroll, zoomNow=zoom<=0 ? 1 : zoom;
            string key=lastScrollMax.ToString("R",CultureInfo.InvariantCulture)+"|"+view.ActualWidth.ToString("R",CultureInfo.InvariantCulture)+"|"+zoomNow.ToString("R",CultureInfo.InvariantCulture)+"|"+cards.Count+"|"+outlineStarts.Length;
            if(key!=panesLaidKey) {
                panesLaidKey=key;
                var offsets=outlineStarts.Concat(cards.Select(card=>card.start)).ToArray();
                double[] tops=offsets.Length==0 ? new double[0] :
                    ((object[])PanesJson.DeserializeObject(engine.Tops(PanesJson.Serialize(offsets)))).Select(v=>Convert.ToDouble(v,CultureInfo.InvariantCulture)).ToArray();
                outlineTops=tops.Take(outlineStarts.Length).ToArray();
                double below=-CardGap;
                for(int i=0;i<cards.Count;i++) {
                    var k=cards[i]; k.top=tops[outlineStarts.Length+i];
                    double want=k.top<0 ? below+CardGap : k.top*zoomNow-12;
                    k.placed=Math.Max(want,below+CardGap);
                    below=k.placed+(k.ui==null ? 40 : k.ui.DesiredSize.Height);
                }
            }
            if(CardsShown) {
                double shift=cardCanvas.TranslatePoint(new Point(0,0),stage).Y, height=cardCanvas.ActualHeight;
                for(int i=0;i<cards.Count;i++) {
                    var shown=cards[i];
                    double y=shown.placed-scroll*zoomNow-shift, h=shown.ui.DesiredSize.Height;
                    // A card whose place has scrolled above the pane stays at the top (whole, not cut
                    // off under the hint) until the next card pushes it out.
                    if(y<0) {
                        double next=i+1<cards.Count ? cards[i+1].placed-scroll*zoomNow-shift : double.PositiveInfinity;
                        y=Math.Min(0,next-h-CardGap);
                    }
                    shown.shownTop=y;
                    bool on=y+h>0 && y<height+40;
                    // Keep the measured height when a card scrolls out of view.
                    shown.ui.Visibility=on ? Visibility.Visible : Visibility.Hidden;
                    if(on) { Canvas.SetLeft(shown.ui,10); Canvas.SetTop(shown.ui,y); }
                }
            }
            if(LeftPaneShown && LeftMode=="outline") {
                int current=-1;
                for(int i=0;i<outlineTops.Length;i++) if(outlineTops[i]>=0 && outlineTops[i]<=scroll+60) current=i;
                if(current!=outlineCurrent) {
                    if(outlineCurrent>=0 && outlineCurrent<outlineButtons.Count) outlineButtons[outlineCurrent].Background=Brushes.Transparent;
                    outlineCurrent=current;
                    if(current>=0 && current<outlineButtons.Count) { outlineButtons[current].Background=Hex("#dbe7e2"); outlineButtons[current].BringIntoView(); }
                }
            }
        }
        internal void PanesScrolled(double y,double max) { lastScrollMax=max; PlacePanes(); }

        // ------------------------------------------------------------ actions on cards
        internal void DecideNote(SideCard k,bool accept) {
            string mem=LoadSettings().memory;
            if(String.IsNullOrEmpty(mem)) return;
            string message=(accept ? "이 메모를 확정할까요?" : "이 메모를 보류할까요?\n연구 보드에서 빠지고, 기록에는 보류로 남습니다.")+"\n\n“"+Shorten(k.text,300)+"”\n\n"+k.title+" · "+(k.by=="ai" ? "AI 제안" : "사람이 적은 메모");
            bool yes=Confirm!=null ? Confirm(message) :
                MessageBox.Show(this,message,"메모 · "+k.noteId,MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            try { AppendLogEvent(Path.Combine(mem,"log.jsonl"),new Dictionary<string,object> {{"type",accept ? "note.accept" : "note.reject"},{"by","human"},{"via","app"},{"id",k.noteId}}); }
            catch(Exception e) { status.Text="기록하지 못했습니다: "+e.Message; return; }
            status.Text=k.noteId+" 메모를 "+(accept ? "확정했습니다." : "보류했습니다.");
            BuildCards();
        }
        void AddDateCard(SideCard k) {
            var all=PaneList(panes,"candidates");
            if(k.index<0 || k.index>=all.Length || panesFile==null) { status.Text="그 날짜를 찾지 못했습니다."; return; }
            var c=(Dictionary<string,object>)all[k.index];
            var f=PlanDialog(new Dictionary<string,object>{{"kind","event"},{"title",PaneText(c,"title")},{"start",PaneText(c,"start")}},false);
            if(f==null) return;
            var ev=new Dictionary<string,object>{{"file",panesFile},{"name",Path.GetFileName(panesFile)},{"start",k.start},{"end",k.end},{"quote",k.quote}};
            AddCitation(ev);
            AddPlanItem(f,"human",null,new object[]{ev});
            status.Text="문서의 날짜로 “"+(string)f["title"]+"”을(를) 일정에 넣었습니다.";
        }

        // ------------------------------------------------------------ section cards
        FrameworkElement SectionUi(SideCard k) {
            bool ai=k.by=="ai";
            var stack=new StackPanel();
            string title=String.IsNullOrEmpty(k.title) ? "이 부분" : k.title;
            stack.Children.Add(new TextBlock {Text=(ai ? "AI 요약 · " : "요약 · ")+title+(ai ? "" : " (이 PC, AI 아님)"),FontSize=11,FontWeight=FontWeights.Bold,
                Foreground=Hex(ai ? "#2f5d8a" : "#4c5a55"),TextWrapping=TextWrapping.Wrap});
            foreach(var line in k.lines.OfType<Dictionary<string,object>>()) {
                int s=PaneInt(line,"start"), e=PaneInt(line,"end"); string quote=PaneText(line,"quote");
                var t=new TextBlock {Text="· "+Shorten(PaneText(line,"text"),200),FontSize=12.5,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,2,0,0),Cursor=Cursors.Hand,
                    ToolTip=quote.Length>0 ? "근거: “"+Shorten(quote,120)+"”" : "누르면 이 문장이 선택됩니다"};
                t.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs e2) {
                    if(!view.ShowRange(s,e,quote.Length>0 ? quote : null)) status.Text="문서가 바뀌어 그 근거를 찾지 못했습니다.";
                    else if(FollowNote(quote)!=null) status.Text=FollowNote(quote);
                    e2.Handled=true;
                };
                stack.Children.Add(t);
            }
            var facts=k.facts.OfType<Dictionary<string,object>>().ToList();
            if(k.factsOpen && facts.Count>0) {
                var table=new StackPanel {Margin=new Thickness(4,4,0,0)};
                foreach(var f in facts) {
                    int s=PaneInt(f,"start"), e=PaneInt(f,"end");
                    string kind=PaneText(f,"kind"), label=kind=="date" ? "날짜" : kind=="money" ? "금액" : kind=="percent" ? "비율" : "수치";
                    var t=new TextBlock {Text=label+"  "+PaneText(f,"text"),FontSize=11.5,Foreground=Hex("#3d4a45"),Cursor=Cursors.Hand,ToolTip="누르면 문서의 그 자리가 선택됩니다"};
                    t.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs e2) { view.ShowRange(s,e,null); e2.Handled=true; };
                    table.Children.Add(t);
                }
                stack.Children.Add(table);
            }
            var row=new WrapPanel {Margin=new Thickness(0,4,0,0)};
            if(facts.Count>0) {
                var b=SmallButton((k.factsOpen ? "숫자·사실 접기" : "숫자·사실 "+facts.Count));
                b.ToolTip="이 장의 날짜·금액·수치를 이 PC에서 뽑은 것. 누르면 문서의 그 자리로 갑니다.";
                b.Click+=delegate { k.factsOpen=!k.factsOpen; RebuildCard(k); };
                row.Children.Add(b);
            }
            var ask=SmallButton("이 장에 묻기"); ask.ToolTip="이 장의 글을 붙여 AI 대화를 엽니다."; ask.Click+=delegate { AskSection(k); }; row.Children.Add(ask);
            if(k.lines.Length>0) { var keep=SmallButton("메모로"); keep.ToolTip="이 요약을 근거와 함께 메모로 남깁니다(확인 후 확정)."; keep.Click+=delegate { SectionNote(k); }; row.Children.Add(keep); }
            stack.Children.Add(row);
            var card=new Border {Child=stack,Background=Hex(ai ? "#eef3fa" : "#ffffff"),BorderBrush=Hex(ai ? "#a9bfdc" : "#d9dedb"),BorderThickness=new Thickness(1),
                CornerRadius=new CornerRadius(6),Padding=new Thickness(8,6,8,6),Width=CardsWidth-20,Cursor=Cursors.Hand,ToolTip="누르면 이 장으로 갑니다"};
            card.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs click) {
                if(click.OriginalSource is DependencyObject && InsideButton((DependencyObject)click.OriginalSource)) return;
                view.ScrollToOffset(k.start); click.Handled=true;
            };
            card.Measure(new Size(CardsWidth-20,double.PositiveInfinity));
            return card;
        }
        void RebuildCard(SideCard k) {
            int at=cardCanvas.Children.IndexOf(k.ui);
            k.ui=CardUi(k);
            if(at>=0) { cardCanvas.Children.RemoveAt(at); cardCanvas.Children.Insert(at,k.ui); } else cardCanvas.Children.Add(k.ui);
            k.ui.Measure(new Size(CardsWidth-20,double.PositiveInfinity));
            panesLaidKey=null; PlacePanes();
        }

        // 이 장에 묻기: the section's text as a chat attachment, under the person's rules.
        internal void AskSection(SideCard k) {
            if(panesFile==null) return;
            string plain=engine.Plain ?? "";
            if(k.start<0 || k.end>plain.Length || k.end<=k.start) return;
            string grade=AttachGrade(panesFile);
            if(grade==null) { if(!ChatOpen) ToggleChat(true); return; }
            if(grade=="blocked") { status.Text="규칙에서 차단한 파일이라 AI에게 붙일 수 없습니다."; return; }
            string text=plain.Substring(k.start,k.end-k.start);
            var a=new ChatAttachment {name=Path.GetFileName(panesFile)+" · "+(String.IsNullOrEmpty(k.title) ? "이 부분" : k.title)+" (글자 "+k.start+"부터)",
                path=panesFile,grade=grade,text=text.Length>MaxDocumentChars ? text.Substring(0,MaxDocumentChars) : text,truncated=text.Length>MaxDocumentChars};
            chatAttach.RemoveAll(x=>String.Equals(x.path,a.path,StringComparison.OrdinalIgnoreCase) && x.name==a.name);
            chatAttach.Add(a); ShowPending();
            if(!ChatOpen) ToggleChat(true); else chatInput.Focus();
        }

        // 메모로: the summary lines become one note with their evidence. The person's click is
        // the decision, so the note is proposed and confirmed in one step; who wrote the words
        // (the AI, or the reader worker's chosen sentences) stays in the record.
        internal void SectionNote(SideCard k) {
            string mem=LoadSettings().memory;
            if(String.IsNullOrEmpty(mem) || panesFile==null) return;
            var lines=k.lines.OfType<Dictionary<string,object>>().ToList();
            if(lines.Count==0) return;
            string text=String.Join(" ",lines.Select(l=>PaneText(l,"text")));
            string message="이 요약을 메모로 남기고 확정할까요?\n\n“"+Shorten(text,400)+"”\n\n"+(k.by=="ai" ? "AI가 쓴 요약" : "문서에서 고른 문장")+" · 근거 "+lines.Count+"개 · "+Path.GetFileName(panesFile);
            bool yes=Confirm!=null ? Confirm(message) :
                MessageBox.Show(this,message,"메모로 남기기",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            string problem, grade=GradeFor(panesFile,out problem);
            string plain=engine.Plain ?? "";
            var evidence=lines.Select(l=>{
                int from=PaneInt(l,"start"), to=PaneInt(l,"end");
                var cited=new Dictionary<string,object>{{"file",panesFile},{"name",Path.GetFileName(panesFile)},{"start",from},{"end",to},
                    {"quote",from>=0 && to<=plain.Length && to>from ? plain.Substring(from,Math.Min(to-from,2000)) : ""},{"grade",grade}};
                if(to-from<=2000) AddCitation(cited);
                return (object)cited;
            }).ToArray();
            string log=Path.Combine(mem,"log.jsonl");
            var propose=new Dictionary<string,object>{{"type","note.propose"},{"by",k.by=="ai" ? "ai" : "human"},{"via","summary-card"},
                {"agent",k.by=="ai" ? "AI 요약 · "+PaneText(aiSummary,"provider")+" "+PaneText(aiSummary,"model") : "읽기 일꾼"},
                {"text",text},{"topic",String.IsNullOrEmpty(k.title) ? Path.GetFileNameWithoutExtension(panesFile) : k.title},{"evidence",evidence}};
            if(grade!=null) propose["grade"]=grade;
            try {
                var written=(Dictionary<string,object>)PanesJson.DeserializeObject(AppendLogEvent(log,propose));
                AppendLogEvent(log,new Dictionary<string,object>{{"type","note.accept"},{"by","human"},{"via","app"},{"id",written["id"]}});
                status.Text="메모 "+written["id"]+"로 남겼습니다(확정).";
            } catch(Exception e) { status.Text="메모를 남기지 못했습니다: "+e.Message; return; }
            BuildCards();
        }

        // AI 요약: only when the person presses it, after the rules and a yes; the answer is kept
        // only where its quotes are found in the document, and saved on this PC by text hash.
        internal async void SummarizeDocument() {
            if(summarizing || panes==null || panesFile==null) return;
            string file=panesFile, hash=panesHash;
            string problem, grade=GradeFor(file,out problem);
            if(grade==null) { status.Text="규칙을 확인하지 못해 보내지 않았습니다: "+problem; return; }
            if(grade=="blocked") { status.Text="규칙에서 차단한 문서라 AI에게 보내지 않습니다."; return; }
            if(chatProvider==null) return;
            string provider=(string)chatProvider.SelectedItem, model=chatModel.Text.Trim(), key=ChatKeyOverride ?? (IsLocal(provider) ? "" : null);
            bool local=IsLocal(provider);
            if(SummaryOverride==null) {
                if(model.Length==0) { status.Text="AI 대화창에서 모델 ID를 정하세요."; return; }
                if(key==null) {
                    if(!File.Exists(ProviderKey(provider))) { status.Text=provider+" 키가 없습니다. 설정에서 키를 넣거나 AI 대화창에서 다른 공급자를 고르세요."; return; }
                    try { key=ReadSecret(ProviderKey(provider)); } catch(Exception e) { status.Text="키를 읽지 못했습니다: "+e.Message; return; }
                }
            }
            // Ranges the person hid from AI go as marks; unchecked ranges: nothing is sent (HiddenRanges.cs).
            var seen=await AiOpenDocument(file);
            if(seen.refusal!=null) { status.Text=HiddenProblem(seen.info); return; }
            if(!String.Equals(file,panesFile,StringComparison.OrdinalIgnoreCase) || hash!=panesHash) return;
            engine.SetAiMask(HiddenSpansJson(seen.info));
            // a model on this PC reads far less at once than the companies' models
            var req=(Dictionary<string,object>)PanesJson.DeserializeObject(engine.SummaryRequest(local ? SummaryBudgetFor(provider,LoadSettings()) : 60000));
            int count=PaneInt(req,"sections");
            if(count<=0) { status.Text="요약할 장이 없습니다."; return; }
            bool onPc=local && StaysOnPc(provider);
            string message=(grade=="sensitive" && !onPc ? "민감 문서입니다.\n" : "")+
                (onPc ? "이 문서의 장 "+count+"개를 이 PC의 "+provider+" ("+model+")로 요약할까요?" : "이 문서의 장 "+count+"개를 "+provider+" ("+model+")에 보내 장마다 요약을 만들까요?")+
                (Object.Equals(req["truncated"],true) ? "\n요청 길이에 맞춰 일부 내용만 보냅니다." : "")+
                (local ? "\n사용료는 없지만 PC에 따라 몇 분 걸릴 수 있습니다. 기다리는 동안 \"요약 취소\"로 멈출 수 있습니다." : "\nAPI 사용료가 나올 수 있습니다.")+" 결과는 이 PC에 저장됩니다.";
            bool yes=Confirm!=null ? Confirm(message) :
                MessageBox.Show(this,message,"AI 요약 · "+Path.GetFileName(file),MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            summarizing=true; summarizeButton.Content="요약 취소";
            summaryCancel=new CancellationTokenSource();
            status.Text="AI 요약을 기다리는 중 · "+provider+(local ? " (이 PC · 몇 분 걸릴 수 있음)" : "")+" · \"요약 취소\"로 멈춤";
            try {
                string system=PaneText(req,"system"), input=PaneText(req,"input"), answer;
                if(SummaryOverride!=null) answer=SummaryOverride(system,input);
                else if(local) answer=await RunLocal(ChatClientOverride ?? LocalClient,provider,model,new List<ChatTurn>{new ChatTurn {role="user",text=input}},system,null,null,summaryCancel.Token,true);
                else answer=await RunChat(ChatClientOverride ?? ApiClient,provider,model,key,new List<ChatTurn>{new ChatTurn {role="user",text=input}},system,null,null,summaryCancel.Token);
                if(!String.Equals(file,panesFile,StringComparison.OrdinalIgnoreCase) || hash!=panesHash) { status.Text="문서가 바뀌어 요약을 쓰지 않았습니다."; return; }
                engine.SetAiMask(HiddenSpansJson(seen.info));
                var read=(Dictionary<string,object>)PanesJson.DeserializeObject(engine.ReadSummary(answer));
                int made=PaneList(read,"sections").Length, dropped=PaneInt(read,"dropped");
                if(made==0) { status.Text="AI 답에서 근거가 문서와 맞는 요약을 찾지 못했습니다"+(read.ContainsKey("error") ? " ("+PaneText(read,"error")+")" : "")+"."; return; }
                read["schema"]="urtzi.summary/1"; read["provider"]=provider; read["model"]=model;
                read["at"]=DateTime.Now.ToString("yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture); read["file"]=Path.GetFileName(file);
                SaveSummary(hash,read); aiSummary=read; BuildCards();
                status.Text="장 "+made+"개를 요약했습니다"+(dropped>0 ? " · 근거가 문서에 없어 뺀 문장 "+dropped+"개" : "")+".";
            } catch(OperationCanceledException) { status.Text="요약을 멈췄습니다."; }
              catch(Exception e) { status.Text="요약하지 못했습니다: "+e.Message; }
            finally { summarizing=false; summarizeButton.Content="AI 요약"; summaryCancel.Dispose(); summaryCancel=null; }
        }
        internal bool HasAiSummary {get{return aiSummary!=null && cards.Any(k=>k.kind=="section" && k.by=="ai");}}
        static string TextHash(string text) {
            using(var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-","").Substring(0,32).ToLowerInvariant();
        }
        static string SummaryPath(string hash) { return Path.Combine(HistoryFolder,"summaries",hash+".json"); }
        static Dictionary<string,object> LoadSummary(string hash) {
            try { string p=SummaryPath(hash); return File.Exists(p) ? PanesJson.DeserializeObject(File.ReadAllText(p,Encoding.UTF8)) as Dictionary<string,object> : null; }
            catch(Exception) { return null; }
        }
        static void SaveSummary(string hash,Dictionary<string,object> data) {
            string p=SummaryPath(hash);
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p,PanesJson.Serialize(data),new UTF8Encoding(false));
        }

        // Chat answers: each 〔start-end〕 citation in the open document becomes a card beside it,
        // with the AI's sentence that cites it.
        internal void AddCitationCards(string answer,string file,List<int[]> ranges,List<string> quotes,List<int> at) {
            if(file==null || ranges.Count==0) return;
            List<SideCard> list;
            if(!aiCites.TryGetValue(file,out list)) { list=new List<SideCard>(); aiCites[file]=list; }
            for(int i=0;i<ranges.Count;i++)
                list.Add(new SideCard {kind="cite",by="ai",start=ranges[i][0],end=ranges[i][1],quote=quotes[i],text=CiteSentence(answer,at[i])});
            if(list.Count>60) list.RemoveRange(0,list.Count-60);
            if(panesFile!=null && String.Equals(panesFile,file,StringComparison.OrdinalIgnoreCase)) BuildCards();
        }
        // The sentence of the answer around a citation mark, without the marks.
        internal static string CiteSentence(string answer,int index) {
            // A citation after a full stop belongs to the sentence that just ended.
            int end=index;
            while(end>0 && (answer[end-1]==' ' || answer[end-1]=='\t')) end--;
            if(end>0 && ".!?。".IndexOf(answer[end-1])>=0) {
                int first=end-1;
                while(first>0 && ".!?。".IndexOf(answer[first-1])>=0) first--;
                while(first>0 && ".!?。\n".IndexOf(answer[first-1])<0) first--;
                return answer.Substring(first,end-first).Trim();
            }
            int from=index, to=index;
            while(from>0 && ".!?。\n".IndexOf(answer[from-1])<0) from--;
            while(to<answer.Length && ".!?。\n".IndexOf(answer[to])<0) to++;
            if(to<answer.Length) to++;
            string s=Regex.Replace(answer.Substring(from,to-from),@"〔\d{1,9}\s*[-–]\s*\d{1,9}〕","").Trim();
            return s.Length>0 ? s : "AI 답의 근거";
        }
    }
}
