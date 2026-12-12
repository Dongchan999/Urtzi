using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using Microsoft.Win32;

namespace Urtzi {
    sealed partial class Reader : Window {
        readonly FontBook fonts=new FontBook();
        readonly DocumentView view; readonly Engine engine;
        readonly ScrollBar bar=new ScrollBar();
        readonly TextBlock status=new TextBlock(),label=new TextBlock();
        bool updatingBar;
        readonly Button encodingButton=new Button {Visibility=Visibility.Collapsed,Margin=new Thickness(4),Padding=new Thickness(6,2,6,2)};
        byte[] currentTextBytes;
        string currentName;
        int openRequest;
        CancellationTokenSource extracting;
        Task pdfTask;
        readonly Button cancelPdf=new Button { Content="취소",Visibility=Visibility.Collapsed,Margin=new Thickness(4) };
        Button planButton, askButton, settingsButton;
        public Reader(string path) {
            Title="Urtzi · 문서 읽기"; Width=850; Height=760; MinWidth=290; MinHeight=240;
            // The mascot (the author's cat) as the window icon; Urtzi.exe carries the same icon (build.ps1 /win32icon).
            try { Icon=System.Windows.Media.Imaging.BitmapFrame.Create(Engine.ResourceStream("urtzi.ico"),System.Windows.Media.Imaging.BitmapCreateOptions.None,System.Windows.Media.Imaging.BitmapCacheOption.OnLoad); } catch(Exception) {}
            FontFamily=new FontFamily("Malgun Gothic"); WindowStartupLocation=WindowStartupLocation.CenterScreen;
            engine=new Engine(fonts); view=new DocumentView(engine,fonts);
            ApplyFont();   // a font file chosen in settings (FontChoice.cs); otherwise Windows' fonts
            var frame=new DockPanel(); Content=frame;
            KeyboardNavigation.SetTabNavigation(frame,KeyboardNavigationMode.Cycle);
            var tools=new DockPanel {Background=fonts.Color("#204b4a"),LastChildFill=true};
            DockPanel.SetDock(tools,Dock.Top); frame.Children.Add(tools);
            var open=new Button {Content="열기…",ToolTip="문서 열기 (Ctrl+O)",Margin=new Thickness(6),Padding=new Thickness(10,2,10,2)};
            open.Click+=delegate { Choose(); }; DockPanel.SetDock(open,Dock.Right); tools.Children.Add(open);
            AddExamplesButton(tools);
            var home=new Button {Content="시작",ToolTip="시작 화면 (Alt+Home)",Margin=new Thickness(6,6,0,6),Padding=new Thickness(10,2,10,2)};
            home.Click+=delegate { GoHome(); }; DockPanel.SetDock(home,Dock.Right); tools.Children.Add(home);
            cancelPdf.Click+=delegate { CancelExtraction(); }; DockPanel.SetDock(cancelPdf,Dock.Right); tools.Children.Add(cancelPdf);
            DockPanel.SetDock(encodingButton,Dock.Right); tools.Children.Add(encodingButton);
            var plan=planButton=Tool("일정",delegate {GoPlan();}); plan.ToolTip="일정 · 할 일 · 알림 (Ctrl+Shift+D) · 문서를 연 채 누르면 문서 속 날짜를 찾아 줌"; DockPanel.SetDock(plan,Dock.Right); tools.Children.Add(plan);
            var ai=Tool("AI 대화",delegate {ToggleChat();}); ai.ToolTip="AI와 대화 (Ctrl+Shift+A) · 문서나 선택한 글을 붙여 물을 수 있음"; DockPanel.SetDock(ai,Dock.Right); tools.Children.Add(ai);
            InitEditing(tools);
            AddKeysButton(tools);
            InitSettings(tools);
            var ask=askButton=Tool("선택 질문",delegate {AskSelection();}); DockPanel.SetDock(ask,Dock.Right); tools.Children.Add(ask);
            InitGrade(tools);
            var encodings=new ContextMenu();
            foreach(int code in new[]{0,65001,949}) {
                int selectedCode=code;
                var item=new MenuItem {Header=code==0 ? "자동 판별" : code==949 ? "CP949" : "UTF-8"};
                item.Click+=delegate { try { ShowText(currentTextBytes,currentName,selectedCode); } catch(Exception e) { MessageBox.Show(this,e.Message,"인코딩을 적용할 수 없습니다"); } };
                encodings.Items.Add(item);
            }
            encodingButton.Click+=delegate { encodings.PlacementTarget=encodingButton; encodings.Placement=PlacementMode.Bottom; encodings.IsOpen=true; };
            var face=new Image {Width=28,Height=28,Margin=new Thickness(10,3,0,3),VerticalAlignment=VerticalAlignment.Center,ToolTip="Urtzi"};
            try {
                var picture=new System.Windows.Media.Imaging.BitmapImage();
                picture.BeginInit(); picture.StreamSource=Engine.ResourceStream("mascot-head-64.png"); picture.CacheOption=System.Windows.Media.Imaging.BitmapCacheOption.OnLoad; picture.EndInit();
                face.Source=picture;
            } catch(Exception) {}
            RenderOptions.SetBitmapScalingMode(face,BitmapScalingMode.HighQuality);
            DockPanel.SetDock(face,Dock.Left); tools.Children.Add(face);
            var brand=new TextBlock {Text="Urtzi",FontFamily=new FontFamily("Georgia"),FontSize=23,Foreground=Brushes.White,Margin=new Thickness(7,5,14,5)};
            DockPanel.SetDock(brand,Dock.Left); tools.Children.Add(brand);
            label.Foreground=fonts.Color("#d0e3dd"); label.VerticalAlignment=VerticalAlignment.Center;label.TextTrimming=TextTrimming.CharacterEllipsis; tools.Children.Add(label);
            AddReadingTools(frame);
            InitEditFind(frame);
            status.Margin=new Thickness(10,4,10,4); status.FontSize=12; status.TextTrimming=TextTrimming.CharacterEllipsis;
            DockPanel.SetDock(status,Dock.Bottom); frame.Children.Add(status);
            bar.Orientation=Orientation.Vertical;bar.Width=16; bar.SmallChange=32; bar.Focusable=false;
            InitChat(frame);
            InitPanes(frame,tools);
            InitInspector(frame);
            InitToolbarOverflow(tools,keysButton,examplesButton,askButton,settingsButton,planButton,panesButton);
            StyleToolbar(tools);
            FitToScreen();
            DockPanel.SetDock(bar,Dock.Right); frame.Children.Add(bar);
            stage.Children.Add(view);stage.Children.Add(paperScroll);frame.Children.Add(stage);
            view.ScrollChanged=delegate(double y,double max) {
                updatingBar=true;bar.Maximum=max; bar.ViewportSize=view.ActualHeight; bar.LargeChange=Math.Max(1,view.ActualHeight-30);
                bar.Value=y; bar.IsEnabled=max>0; updatingBar=false;
                PanesScrolled(y,max);
                if(!originalPage && textPages!=null) ShowPageNumber();
            };
            bar.ValueChanged+=delegate { if(updatingBar) return; if(editing) editor.SetScroll(bar.Value); else view.SetScroll(bar.Value); };
            view.Report=delegate(string msg) { status.Text=msg; };
            view.LinkClicked=FollowLink;
            var menu=new ContextMenu(); var copy=new MenuItem {Header="복사",InputGestureText="Ctrl+C"};
            copy.Click+=delegate { view.Copy(Clipboard.SetText); }; menu.Items.Add(copy);
            var copyAddress=new MenuItem {Header="글자 주소 복사",InputGestureText="Ctrl+Shift+C"};
            copyAddress.Click+=delegate { CopyAddress(); }; menu.Items.Add(copyAddress);
            var all=new MenuItem {Header="모두 선택",InputGestureText="Ctrl+A"};
            all.Click+=delegate { view.SelectAll(); }; menu.Items.Add(all);
            menu.Opened+=delegate {copy.IsEnabled=view.Selected.Length>0; copyAddress.IsEnabled=copy.IsEnabled && ShowsFileText;}; view.ContextMenu=menu;
            Loaded+=delegate { ShowStart(); if(path!=null) OpenArgument(path); InitReminders(); };
            Closed+=delegate {
                SaveReading();openRequest++; CancelExtraction();
                if(pdfTask!=null) try {pdfTask.Wait(1500);} catch(AggregateException) {}
                view.Stop(); engine.Dispose();
            };
            AllowDrop=true;
            DragOver+=delegate(object sender,DragEventArgs e) { e.Effects=e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None; e.Handled=true; };
            Drop+=delegate(object sender,DragEventArgs e) { var files=e.Data.GetData(DataFormats.FileDrop) as string[]; if(files!=null && files.Length>0) ReadFile(files[0]); };
            PreviewMouseDown+=delegate {view.SetFocusCue(false);};
            PreviewMouseUp+=delegate(object sender,MouseButtonEventArgs e) {HistoryButton(e);};
            PreviewMouseMove+=delegate {view.SetFocusCue(false);};
            PreviewMouseWheel+=delegate(object sender,MouseWheelEventArgs e) {
                view.SetFocusCue(false);
                if((Keyboard.Modifiers & ModifierKeys.Control)!=0 && !editing) {
                    ChangeZoom(zoom*(e.Delta>0 ? 1.1 : 1/1.1));e.Handled=true;
                }
            };
            PreviewKeyDown+=delegate(object sender,KeyEventArgs e) {
                if(e.Key==Key.A && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {ToggleChat(); e.Handled=true; return;}
                if(e.Key==Key.D && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {GoPlan(); e.Handled=true; return;}
                if(e.Key==Key.E && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {RevealOpenFile(); e.Handled=true; return;}
                if(e.Key==Key.L && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {panesWanted=!panesWanted; FitPanes(); e.Handled=true; return;}
                if(e.Key==Key.F1 && Keyboard.Modifiers==ModifierKeys.None) {ToggleKeys(); e.Handled=true; return;}
                if(e.Key==Key.F12 && Keyboard.Modifiers==ModifierKeys.None) {ToggleInspector(); e.Handled=true; return;}
                if(e.Key==Key.M && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {OpenMap(); e.Handled=true; return;}
                if(e.Key==Key.O && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)) {ToggleDocsOutline(); e.Handled=true; return;}
                // Typing in the chat box: reader shortcuts (Ctrl+A, arrows, Alt+←) stay out of the way.
                if(ChatFocused) return;
                if(HistoryKey(e)) return;
                if(EditingKey(e)) return;
                if(ReadingKey(e)) return;
                if(e.Key==Key.Escape && extracting!=null) {CancelExtraction(); e.Handled=true; return;}
                if(e.Key==Key.Tab && (Keyboard.Modifiers & ~ModifierKeys.Shift)==0) {
                    var focus=Keyboard.FocusedElement as UIElement;
                    if(focus!=null && focus.MoveFocus(new TraversalRequest(Keyboard.Modifiers==ModifierKeys.Shift ? FocusNavigationDirection.Previous : FocusNavigationDirection.Next))) {
                        view.SetFocusCue(view.IsKeyboardFocused); e.Handled=true;
                    }
                    return;
                }
                if((Keyboard.Modifiers & ModifierKeys.Control)!=0) {
                    if(e.Key==Key.O) Choose();
                    else if(e.Key==Key.A) view.SelectAll();
                    else if(e.Key==Key.C && (Keyboard.Modifiers & ModifierKeys.Shift)!=0) CopyAddress();   // TextAddress.cs
                    else if(e.Key==Key.V && (Keyboard.Modifiers & ModifierKeys.Shift)!=0) PasteAddress();
                    else if(e.Key==Key.C) view.Copy(Clipboard.SetText);
                    else return;
                    e.Handled=true;
                } else if(view.Navigate(e.Key)) e.Handled=true;
            };
        }
        void Choose() {
            var dialog=new OpenFileDialog {Filter="읽을 수 있는 문서|*.html;*.htm;*.svg;*.txt;*.md;*.docx;*.pdf;*.xlsx;*.hwpx;*.jsonl|텍스트 문서|*.txt;*.md|Word 문서|*.docx|Excel 통합 문서|*.xlsx|한글 문서(HWPX)|*.hwpx|PDF 문서|*.pdf|HTML 문서|*.html;*.htm|SVG 그림|*.svg|연구 보드 기록|*.jsonl"};
            if(dialog.ShowDialog(this)==true) ReadFile(dialog.FileName);
        }
        void ShowDocument(string content,string name,bool plain=false) {
            view.Open(content,plain); DocumentOpened(name);
        }
        void DocumentOpened(string name) {
            label.Text=name; Title=name+" · Urtzi";
            currentTextBytes=null; currentName=null; encodingButton.Visibility=Visibility.Collapsed;
            view.SetFocusCue(false);
            status.Text="드래그로 선택　·　Ctrl+C 복사　·　Ctrl+O 열기"; view.Focus();
            UpdateEditButton();
        }
        void ShowText(byte[] bytes,string name,int codePage) {
            string encoding;
            var text=TextFile.Read(bytes,codePage,out encoding);
            currentCodePage=codePage;
            ShowDecoded(bytes,name,text,encoding);
        }
        void ShowDecoded(byte[] bytes,string name,string text,string encoding) {
            view.Open(text,true); currentTextBytes=bytes; currentName=name;
            label.Text=name; Title=name+" · Urtzi"; encodingButton.Content=encoding+" ▾";
            encodingButton.ToolTip="텍스트 인코딩 변경"; encodingButton.Visibility=Visibility.Visible;
            status.Text="드래그로 선택　·　Ctrl+C 복사　·　Ctrl+O 열기　·　Ctrl+E 편집"; view.SetFocusCue(false); view.Focus();
            UpdateEditButton();
        }
        void CancelExtraction() { if(extracting!=null) extracting.Cancel(); }
        void ReadFile(string path) {if(!LeaveEditor(true)) return; Record(); OpenPath(path,null,null,false);}
        async void OpenPath(string path,bool? original,int? targetPage,bool searchAfter) {
            int request=++openRequest;
            string jump=pendingAnchor; pendingAnchor=null;   // a link's #id in this file (StartScreen.cs)
            // 본문 보기 ↔ 원본 지면: the page to open at and the place on it (ReadingTools.cs SwitchSurface)
            int fromPage=switchPage,fromPages=switchPages; double fromWithin=switchWithin; switchPage=-1;
            CancelExtraction();
            cancelPdf.Visibility=Visibility.Collapsed;
            try {
                path=Path.GetFullPath(path);string key=history.Key(path);
                SaveReading();
                var saved=key==historyKey ? position : history.Read(key);
                var ext=Path.GetExtension(path).ToLowerInvariant();
                string name=Path.GetFileName(path),content=null,encoding=null,kindNote=null;byte[] bytes=null; PdfSheet sheet=null; PdfPages pages=null;
                // What the file really is, from its bytes (FileKind.cs, engine/file-kind.js): a renamed file is
                // read as what it is, and files Urtzi cannot read are refused with a reason.
                if(ext!=".jsonl") {
                    var kind=DetectKind(path);
                    if(!(bool)kind["readable"]) throw new InvalidDataException((string)kind["label"]+" — "+(string)kind["reason"]);
                    string asExt=ExtOfKind((string)kind["kind"]);
                    if((bool)kind["mismatch"]) kindNote="이름은 "+ext+"이지만 내용은 "+(string)kind["label"]+"이라 그렇게 읽었습니다.";
                    if((bool)kind["mismatch"] || Array.IndexOf(KnownExt,ext)<0) ext=asExt;
                }
                currentSkipped=null;
                System.Collections.Generic.List<WordSection> sections=null;
                if(ext==".txt") {bytes=File.ReadAllBytes(path);content=TextFile.Read(bytes,0,out encoding);}
                else if(ext==".html" || ext==".htm" || ext==".svg") content=File.ReadAllText(path,new UTF8Encoding(false,true));
                else if(ext==".jsonl") content=ReadLog(path);
                else if(ext==".xlsx") content=SheetFile.Parts(path);
                else if(ext==".hwpx") content=SheetFile.PartsJson(path,"");
                else if(ext==".docx") {
                    sections=await Task.Run(() => WordText.Read(path));
                    if(!sections.Any(s=>s.paragraphs.Any(p=>!String.IsNullOrWhiteSpace(p.text) || p.visuals!=null || p.cells!=null)))
                        throw new InvalidDataException("이 문서에서 읽을 본문 글자를 찾지 못했습니다.");
                } else if(ext==".pdf") {
                    status.Text=name+" 여는 중…";
                    using(var cancel=new CancellationTokenSource()) {
                        extracting=cancel; cancelPdf.Visibility=Visibility.Visible;
                        try {
                            if(original ?? saved.paper) {
                                var task=Task.Run(()=>PdfSheet.Read(path,targetPage ?? saved.page,cancel.Token));
                                pdfTask=task;sheet=await task;
                            } else {
                                var task=Task.Run(()=>PdfWorker.ReadPages(path,cancel.Token));pdfTask=task;pages=await task;content=pages.Text;
                            }
                        }
                        finally { if(extracting==cancel) {pdfTask=null;extracting=null;cancelPdf.Visibility=Visibility.Collapsed;} }
                    }
                } else throw new InvalidDataException("HTML, HTM, TXT, DOCX, XLSX, HWPX, PDF, 연구 보드 기록(JSONL) 파일을 열 수 있습니다.");
                if(request!=openRequest) return;
                SaveReading();
                if(key!=historyKey) findBox.Clear();
                ShowSurface(ext==".pdf",sheet!=null);
                SetScale(saved.zoom);UpdateLayout();
                if(sheet!=null) {
                    if(targetPage.HasValue && targetPage.Value!=saved.page) saved.paperX=saved.paperY=0;
                    DisplayPage(sheet,saved,fromPage>=0 ? fromWithin : -1); DocumentOpened(name);paperScroll.Focus();
                    status.Text="원본 지면　·　Ctrl+휠 확대/축소　·　Ctrl+F 본문 검색";
                    ShowPaperMark(path);   // the text selected before switching, marked near its place (ReadingTools.cs)
                } else {
                    if(sections!=null) {view.OpenWord(sections); DocumentOpened(name);}
                    else if(bytes!=null) {currentCodePage=0; ShowDecoded(bytes,name,content,encoding);}
                    else if(ext==".jsonl") {view.OpenBoard(content); DocumentOpened("연구 보드 · "+BoardName(path)); status.Text=BoardStatus;}
                    else if(ext==".xlsx") {view.OpenSheet(content,name); DocumentOpened(name); status.Text="Excel 통합 문서　·　수식은 마지막으로 저장된 값　·　AI 대화에서 셀 범위로 물을 수 있음";}
                    else if(ext==".hwpx") {
                        currentSkipped=view.OpenHwpx(content,name); DocumentOpened(name);
                        status.Text="한글 문서(HWPX)"+(currentSkipped.Count>0 ? "　·　읽지 못한 부분: "+String.Join(", ",currentSkipped.Select(s=>s.Key+" "+s.Value+"개")) : "");
                    }
                    else ShowDocument(content,name,ext==".pdf");
                    view.Restore(saved);
                    if(pages!=null) OpenedPdfText(pages,saved,fromPage,fromPages,fromWithin);
                }
                currentPath=path;historyKey=key;position=saved;
                onStart=false; onSettings=false; onPlan=false; shownResource=null; boardLog=ext==".jsonl" ? path : null; Recent.Add(path); UpdateEditButton();
                RefreshPanes();
                ShowPendingRange(sheet==null);
                ShowPendingAddress(sheet==null);
                if(kindNote!=null) status.Text=kindNote+"　·　"+status.Text;
                // A page sent from Chrome lives in the document folder; say where, so it can be found again.
                if(String.Equals(Path.GetFileName(Path.GetDirectoryName(path)),ChromeHost.Folder,StringComparison.Ordinal))
                    status.Text="크롬에서 보낸 페이지 · 저장 위치: "+path+"　·　Ctrl+Shift+E 탐색기에서 보기";
                if(jump!=null && sheet==null) JumpInDocument(jump,true);
                if(searchAfter) ShowFind();
            }
            catch(OperationCanceledException) { if(request==openRequest) status.Text="추출을 취소했습니다."; }
            catch(Exception e) {
                if(request!=openRequest) return;
                status.Text="문서를 열 수 없습니다.";
                if(OpenProblem!=null) OpenProblem(e.Message); else MessageBox.Show(this,e.Message,"문서를 열 수 없습니다");
            }
        }
    }
    static class Program {
        [STAThread] static int Main(string[] args) {
            // Chrome/Edge starting Urtzi for the "Urtzi 보내기" extension (src/ChromeHost.cs): stdio only, no window.
            if(args.Length>0 && args[0].StartsWith("chrome-extension://",StringComparison.Ordinal)) return ChromeHost.Run(args[0]);
            // The AI connection on Windows' own JavaScript runtime, without Node.js (src/McpHost.cs).
            if(args.Length==3 && args[0]=="--notification-test") return WindowsToasts.Probe(args[1],args[2]);
            if(args.Length>0 && args[0]=="--mcp") return McpHost.Run(args.Skip(1).ToArray());
            if(args.Length>0 && args[0]=="--hosted") {
                if(Console.OpenStandardInput().ReadByte()!=1) return 3;
                args=args.Skip(1).ToArray();
            }
            if(args.Length==2 && args[0]=="--extract") return PdfWorker.Execute(()=>PdfText.Read(args[1]));
            int page;
            if(args.Length==3 && args[0]=="--page" && Int32.TryParse(args[1],out page)) return PdfWorker.Execute(()=>Task.Run(()=>PdfSheet.Render(args[2],page)).GetAwaiter().GetResult());
            try {
                if(args.Length==2 && args[0]=="--self-test") { SelfTest.Run(args[1]); return 0; }
                Shortcut.UseAppId();   // the same app ID as the Start menu shortcut, for Windows notifications
                var app=new Application(); app.Run(new Reader(args.Length>0 ? args[0] : null)); return 0;
            } catch(Exception ex) {
                if(args.Length==2 && args[0]=="--self-test") File.WriteAllText(args[1],ex.ToString());
                else MessageBox.Show(ex.Message,"Urtzi 실행 오류");
                return 1;
            }
        }
    }
}
