using System;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Urtzi {
    sealed partial class Reader {
        internal static string HistoryFolder=Environment.GetEnvironmentVariable("URTZI_READING_FOLDER") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Urtzi","Reading");
        readonly ReadingHistory history=new ReadingHistory(HistoryFolder);
        ReadingPosition position=new ReadingPosition();
        string currentPath,historyKey;
        double zoom=1;
        bool originalPage;
        PdfSheet currentSheet;
        readonly StackPanel pdfTools=new StackPanel {Orientation=Orientation.Horizontal,Visibility=Visibility.Collapsed};
        readonly DockPanel findPanel=new DockPanel {Visibility=Visibility.Collapsed};
        readonly TextBox findBox=new TextBox {MinWidth=50,Margin=new Thickness(3)};
        // The page box: type a page number and press Enter (Ctrl+G puts the cursor there). In the PDF
        // text view it shows the page at the top of the view, and the page buttons move by page there too.
        readonly TextBox pageBox=new TextBox {Width=46,Margin=new Thickness(2),TextAlignment=TextAlignment.Right,
            VerticalContentAlignment=VerticalAlignment.Center,ToolTip="쪽 번호를 적고 Enter (Ctrl+G)"};
        readonly TextBlock pageNumber=new TextBlock {VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(2,0,2,0)};
        PdfPages textPages;   // where each page starts in the PDF text view (PdfPages.cs)
        // A page asked for in the text view keeps its number while the view stays where the jump put it
        // (the last pages may not reach the top of the view when the document ends).
        int jumpedPage=-1; double jumpedScroll=-1;
        // Switching views: the page and the place on it (0..1 down the page) the other view opens at.
        int switchPage=-1,switchPages; double switchWithin;
        readonly ScrollViewer paperScroll=new ScrollViewer {Visibility=Visibility.Collapsed,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,Background=Brushes.Gainsboro,Focusable=true};
        readonly Image paperImage=new Image {Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top};
        // The text selected in the text view, marked on its original page when switching to 원본 지면
        // (a cited place from the research board, a schedule item or an address). The PDF filter gives
        // only the text in reading order, so the band sits as far down the page as the selection is
        // into the page's text: near the place, not on it exactly; the status line says so.
        sealed class PaperMark { public string path; public int page; public double from,to; }
        PaperMark paperMark;
        readonly Grid paperFrame=new Grid {Margin=new Thickness(12),HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top};
        readonly Border paperBand=new Border {Visibility=Visibility.Collapsed,VerticalAlignment=VerticalAlignment.Top,IsHitTestVisible=false,
            Background=new SolidColorBrush(Color.FromArgb(64,255,193,7)),BorderBrush=new SolidColorBrush(Color.FromRgb(214,143,0)),BorderThickness=new Thickness(5,1,0,1)};
        Button modeButton,previousPage,nextPage;
        internal DocumentView TextView {get{return view;}}
        static Button Tool(string title,RoutedEventHandler action) {
            var b=new Button{Content=title,Margin=new Thickness(2),Padding=new Thickness(5,1,5,1)};b.Click+=action;return b;
        }
        void AddReadingTools(DockPanel frame) {
            DockPanel.SetDock(pdfTools,Dock.Top);frame.Children.Add(pdfTools);
            modeButton=Tool("본문 보기",delegate {SwitchSurface(false);});
            previousPage=Tool("이전 쪽",delegate {TurnPage(-1);}); nextPage=Tool("다음 쪽",delegate {TurnPage(1);});
            System.Windows.Automation.AutomationProperties.SetName(pageBox,"쪽 번호");
            pageBox.GotKeyboardFocus+=delegate {pageBox.SelectAll();};
            pageBox.LostKeyboardFocus+=delegate {ShowPageNumber();};
            pdfTools.Children.Add(modeButton);pdfTools.Children.Add(previousPage);pdfTools.Children.Add(pageBox);pdfTools.Children.Add(pageNumber);pdfTools.Children.Add(nextPage);
            DockPanel.SetDock(findPanel,Dock.Top);frame.Children.Add(findPanel);
            foreach(var b in new[]{Tool("닫기",delegate{CloseFind();}),Tool("다음",delegate{Find(false,false);}),Tool("이전",delegate{Find(true,false);})}) {
                DockPanel.SetDock(b,Dock.Right);findPanel.Children.Add(b);
            }
            findBox.ToolTip="본문 검색";System.Windows.Automation.AutomationProperties.SetName(findBox,"본문 검색");
            findPanel.Children.Add(findBox);findBox.TextChanged+=delegate {if(findPanel.IsVisible) Find(false,true);};
            paperFrame.Children.Add(paperImage);paperFrame.Children.Add(paperBand);
            paperImage.SizeChanged+=delegate{PlaceBand();};
            paperScroll.Content=paperFrame;paperScroll.SizeChanged+=delegate{SizePaper();};
        }
        internal int DisplayedPage {get{return currentSheet==null ? -1 : currentSheet.Page;}}
        // The page at the top of the PDF text view (0 = first), -1 outside it.
        internal int TextPage {get{
            if(originalPage || textPages==null) return -1;
            if(jumpedPage>=0 && view.Scroll==jumpedScroll) return jumpedPage;
            jumpedPage=-1; double within;
            return textPages.PageAt(Math.Max(0,view.TopOffset()),out within);
        }}
        internal void TurnPage(int delta) {
            if(originalPage && currentSheet!=null) GoToPage(currentSheet.Page+delta);
            else if(!originalPage && textPages!=null) GoToPage(TextPage+delta);
        }
        // Straight to a page (0 = first; past either end means the first or last page), in either view.
        internal void GoToPage(int page) {
            if(originalPage && currentSheet!=null) {
                page=Math.Max(0,Math.Min(currentSheet.Count-1,page));
                if(page!=currentSheet.Page) OpenPath(currentPath,true,page,false); else ShowPageNumber();
            } else if(!originalPage && textPages!=null) {
                page=Math.Max(0,Math.Min(textPages.Count-1,page));
                ShowTextPage(page,0);
            }
        }
        void ShowTextPage(int page,double within) {
            if(view.ScrollOffsetToTop(textPages.OffsetAt(page,within))) {jumpedPage=page;jumpedScroll=view.Scroll;}
            ShowPageNumber();
        }
        void GoToTypedPage() {
            int typed;
            if(!Int32.TryParse(pageBox.Text.Trim(),NumberStyles.Integer,CultureInfo.InvariantCulture,out typed)) {
                status.Text="쪽 번호를 숫자로 적으세요.";pageBox.SelectAll();return;
            }
            if(originalPage) paperScroll.Focus(); else view.Focus();
            GoToPage(typed-1);
        }
        // The page box and buttons: shown for a PDF in either view once its pages are known.
        void ShowPageNumber() {
            int page=-1,count=0;
            if(originalPage && currentSheet!=null) {page=currentSheet.Page;count=currentSheet.Count;}
            else if(!originalPage && textPages!=null) {page=TextPage;count=textPages.Count;}
            foreach(var control in new FrameworkElement[]{previousPage,nextPage,pageBox,pageNumber}) control.Visibility=count>0 ? Visibility.Visible : Visibility.Collapsed;
            if(count==0) return;
            if(!pageBox.IsKeyboardFocused) pageBox.Text=(page+1).ToString(CultureInfo.InvariantCulture);
            pageNumber.Text="/ "+count.ToString(CultureInfo.InvariantCulture);
            previousPage.IsEnabled=page>0;nextPage.IsEnabled=page+1<count;
        }
        // 본문 보기 ↔ 원본 지면 at the same page: the page and the place on it carry over.
        internal void SwitchSurface(bool searchAfter) {
            if(currentPath==null) return;
            if(originalPage) {
                if(currentSheet!=null) {
                    switchPage=currentSheet.Page;switchPages=currentSheet.Count;
                    switchWithin=paperScroll.ExtentHeight>0 ? paperScroll.VerticalOffset/paperScroll.ExtentHeight : 0;
                }
                OpenPath(currentPath,false,null,searchAfter);
            } else {
                int page=TextPage;
                paperMark=MarkOfSelection(page);
                if(paperMark!=null) {
                    page=paperMark.page;
                    switchPage=page;switchPages=textPages.Count;switchWithin=Math.Max(0,paperMark.from-.12);
                } else if(page>=0) {
                    switchPage=page;switchPages=textPages.Count;switchWithin=0;
                    if(jumpedPage<0) textPages.PageAt(Math.Max(0,view.TopOffset()),out switchWithin);
                }
                OpenPath(currentPath,true,page>=0 ? (int?)page : null,searchAfter);
            }
        }
        // The selection in the PDF text view, when it is on (or next to) the page being read.
        PaperMark MarkOfSelection(int reading) {
            string picked=view.Selected;
            if(textPages==null || reading<0 || picked.Length==0) return null;
            int start=view.SelectionStart; double from,to;
            int page=textPages.PageAt(start,out from), last=textPages.PageAt(start+picked.Length,out to);
            if(Math.Abs(page-reading)>1) return null;
            return new PaperMark {path=currentPath,page=page,from=from,to=last==page ? Math.Max(from,to) : 1};
        }
        // After an original page is shown: the band, if the selection that was switched from is on it.
        void ShowPaperMark(string path) {
            var m=paperMark;
            bool here=m!=null && currentSheet!=null && m.page==currentSheet.Page && String.Equals(m.path,path,StringComparison.OrdinalIgnoreCase);
            paperBand.Visibility=here ? Visibility.Visible : Visibility.Collapsed;
            if(!here) return;
            PlaceBand();
            status.Text="본문 보기에서 고른 글이 있는 쪽입니다. 노란 띠는 글 순서로 어림잡은 자리라 조금 어긋날 수 있습니다.　·　본문 보기: 정확한 글자";
        }
        void PlaceBand() {
            var m=paperMark;
            if(m==null || paperBand.Visibility!=Visibility.Visible) return;
            double h=paperImage.ActualHeight;
            if(!(h>0)) return;
            double pad=Math.Max(6,h*.015), top=Math.Max(0,m.from*h-pad), bottom=Math.Min(h,Math.Max(m.to*h+pad,top+18));
            paperBand.Margin=new Thickness(-8,top,-8,0); paperBand.Height=Math.Max(1,bottom-top);
        }
        void ShowSurface(bool pdf,bool paper) {
            originalPage=paper;
            pdfTools.Visibility=pdf ? Visibility.Visible : Visibility.Collapsed;
            modeButton.Content=paper ? "본문 보기" : "원본 지면";
            modeButton.ToolTip=paper ? "글로 보기 (같은 쪽)" : "원래 쪽 모양으로 보기 (같은 쪽)";
            paperScroll.Visibility=paper ? Visibility.Visible : Visibility.Collapsed;
            bar.Visibility=view.Visibility=paper ? Visibility.Collapsed : Visibility.Visible;
            findPanel.Visibility=Visibility.Collapsed;
            if(!paper){currentSheet=null;paperImage.Source=null;}
            paperBand.Visibility=Visibility.Collapsed;
            textPages=null;jumpedPage=-1;
            ShowPageNumber();
        }
        void SizePaper() {
            if(currentSheet==null) return;
            paperImage.Width=Math.Max(1,Math.Min(currentSheet.Width,Math.Max(1,paperScroll.ActualWidth-42))*zoom);
        }
        // within: where on the page the view opens (0..1 down the page) when switching from the text view.
        void DisplayPage(PdfSheet sheet,ReadingPosition saved,double within=-1) {
            currentSheet=sheet;paperImage.Source=sheet.Image;SizePaper();UpdateLayout();
            ShowPageNumber();
            if(within>=0) {
                paperScroll.ScrollToVerticalOffset(within*paperScroll.ExtentHeight);paperScroll.ScrollToHorizontalOffset(0);
            } else {
                paperScroll.ScrollToVerticalOffset(saved.paperY*paperScroll.ScrollableHeight);
                paperScroll.ScrollToHorizontalOffset(saved.paperX*paperScroll.ScrollableWidth);
            }
            UpdateLayout();
        }
        // The PDF text view has opened: learn where its pages start, and show the page it switched from.
        void OpenedPdfText(PdfPages pages,ReadingPosition saved,int page,int count,double within) {
            textPages=pages;jumpedPage=-1;
            textPages.UsePageCount(count>0 ? count : saved.pages);
            if(page>=0) ShowTextPage(page,within); else ShowPageNumber();
        }
        void SaveReading() {
            if(historyKey==null) return;
            position.zoom=zoom;position.paper=originalPage;
            if(originalPage && currentSheet!=null) {
                position.page=currentSheet.Page;position.pages=currentSheet.Count;
                position.paperY=paperScroll.VerticalOffset/Math.Max(1,paperScroll.ScrollableHeight);
                position.paperX=paperScroll.HorizontalOffset/Math.Max(1,paperScroll.ScrollableWidth);
            } else {
                view.Remember(position);
                // The original pages open at the page read last in the text view.
                int page=TextPage;
                if(page>=0 && page!=position.page) {position.page=page;position.pages=textPages.Count;position.paperX=position.paperY=0;}
            }
            history.Write(historyKey,position);
        }
        void SetScale(double value) {
            zoom=Double.IsNaN(value) || Double.IsInfinity(value) ? 1 : Math.Max(.5,Math.Min(3,value));
            view.LayoutTransform=zoom==1 ? Transform.Identity : new ScaleTransform(zoom,zoom);SizePaper();
        }
        internal void ChangeZoom(double value) {
            var mark=new ReadingPosition();
            double fy=paperScroll.VerticalOffset/Math.Max(1,paperScroll.ScrollableHeight);
            double fx=paperScroll.HorizontalOffset/Math.Max(1,paperScroll.ScrollableWidth);
            if(!originalPage) view.Remember(mark);
            SetScale(value);UpdateLayout();
            if(originalPage) {paperScroll.ScrollToVerticalOffset(fy*paperScroll.ScrollableHeight);paperScroll.ScrollToHorizontalOffset(fx*paperScroll.ScrollableWidth);}
            else view.Restore(mark);
            status.Text="확대율 "+Math.Round(zoom*100)+"%";
        }
        internal void ShowFind() {
            if(originalPage) {SwitchSurface(true);return;}
            findPanel.Visibility=Visibility.Visible;findBox.Focus();findBox.SelectAll();
            if(findBox.Text.Length>0) Find(false,true);
        }
        void CloseFind() {findPanel.Visibility=Visibility.Collapsed;view.Focus();}
        void Find(bool previous,bool restart) {
            bool found=view.FindText(findBox.Text,previous,restart);
            status.Text=findBox.Text.Length==0 ? "검색어를 입력하세요." : found ? "Enter 다음　·　Shift+Enter 이전" : "일치하는 본문이 없습니다.";
        }
        bool ReadingKey(KeyEventArgs e) {
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0,shift=(Keyboard.Modifiers & ModifierKeys.Shift)!=0;
            if(ctrl && e.Key==Key.F) ShowFind();
            else if(ctrl && e.Key==Key.G && pageBox.IsVisible) {pageBox.Focus();pageBox.SelectAll();}
            else if(ctrl && (e.Key==Key.D0 || e.Key==Key.NumPad0)) ChangeZoom(1);
            else if(pageBox.IsKeyboardFocused && e.Key==Key.Enter) GoToTypedPage();
            else if(pageBox.IsKeyboardFocused && e.Key==Key.Escape) {if(originalPage) paperScroll.Focus(); else view.Focus(); ShowPageNumber();}
            else if(pageBox.IsKeyboardFocused && !(ctrl && e.Key==Key.O)) return true;
            else if(findPanel.IsVisible && e.Key==Key.Escape) CloseFind();
            else if(findPanel.IsVisible && (e.Key==Key.Enter || e.Key==Key.F3)) Find(shift,false);
            else if(findBox.IsKeyboardFocused && !(ctrl && e.Key==Key.O)) return true;
            else if(originalPage && !ctrl && (e.Key==Key.Right || e.Key==Key.PageDown)) TurnPage(1);
            else if(originalPage && !ctrl && (e.Key==Key.Left || e.Key==Key.PageUp)) TurnPage(-1);
            else if(originalPage && !ctrl && e.Key==Key.Home) GoToPage(0);
            else if(originalPage && !ctrl && e.Key==Key.End) GoToPage(Int32.MaxValue);
            else if(originalPage && e.Key!=Key.Escape && e.Key!=Key.Tab && !(ctrl && e.Key==Key.O)) return true;
            else return false;
            e.Handled=true;return true;
        }
    }
}
