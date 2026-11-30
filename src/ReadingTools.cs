using System;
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
        readonly TextBlock pageNumber=new TextBlock {VerticalAlignment=VerticalAlignment.Center};
        readonly ScrollViewer paperScroll=new ScrollViewer {Visibility=Visibility.Collapsed,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,Background=Brushes.Gainsboro,Focusable=true};
        readonly Image paperImage=new Image {Margin=new Thickness(12),Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top};
        Button modeButton,previousPage,nextPage;
        internal DocumentView TextView {get{return view;}}
        static Button Tool(string title,RoutedEventHandler action) {
            var b=new Button{Content=title,Margin=new Thickness(2),Padding=new Thickness(5,1,5,1)};b.Click+=action;return b;
        }
        void AddReadingTools(DockPanel frame) {
            DockPanel.SetDock(pdfTools,Dock.Top);frame.Children.Add(pdfTools);
            modeButton=Tool("본문 보기",delegate {OpenPath(currentPath,!originalPage,null,false);});
            previousPage=Tool("이전 쪽",delegate {TurnPage(-1);}); nextPage=Tool("다음 쪽",delegate {TurnPage(1);});
            pdfTools.Children.Add(modeButton);pdfTools.Children.Add(previousPage);pdfTools.Children.Add(pageNumber);pdfTools.Children.Add(nextPage);
            DockPanel.SetDock(findPanel,Dock.Top);frame.Children.Add(findPanel);
            foreach(var b in new[]{Tool("닫기",delegate{CloseFind();}),Tool("다음",delegate{Find(false,false);}),Tool("이전",delegate{Find(true,false);})}) {
                DockPanel.SetDock(b,Dock.Right);findPanel.Children.Add(b);
            }
            findBox.ToolTip="본문 검색";System.Windows.Automation.AutomationProperties.SetName(findBox,"본문 검색");
            findPanel.Children.Add(findBox);findBox.TextChanged+=delegate {if(findPanel.IsVisible) Find(false,true);};
            paperScroll.Content=paperImage;paperScroll.SizeChanged+=delegate{SizePaper();};
        }
        internal int DisplayedPage {get{return currentSheet==null ? -1 : currentSheet.Page;}}
        internal void TurnPage(int delta) {
            if(currentSheet==null || !originalPage) return;
            int page=currentSheet.Page+delta;
            if(page>=0 && page<currentSheet.Count) OpenPath(currentPath,true,page,false);
        }
        void ShowSurface(bool pdf,bool paper) {
            originalPage=paper;
            pdfTools.Visibility=pdf ? Visibility.Visible : Visibility.Collapsed;
            modeButton.Content=paper ? "본문 보기" : "원본 지면";
            foreach(var control in new FrameworkElement[]{previousPage,nextPage,pageNumber}) control.Visibility=paper ? Visibility.Visible : Visibility.Collapsed;
            paperScroll.Visibility=paper ? Visibility.Visible : Visibility.Collapsed;
            bar.Visibility=view.Visibility=paper ? Visibility.Collapsed : Visibility.Visible;
            findPanel.Visibility=Visibility.Collapsed;
            if(!paper){currentSheet=null;paperImage.Source=null;}
        }
        void SizePaper() {
            if(currentSheet==null) return;
            paperImage.Width=Math.Max(1,Math.Min(currentSheet.Width,Math.Max(1,paperScroll.ActualWidth-42))*zoom);
        }
        void DisplayPage(PdfSheet sheet,ReadingPosition saved) {
            currentSheet=sheet;paperImage.Source=sheet.Image;SizePaper();UpdateLayout();
            pageNumber.Text=(sheet.Page+1)+" / "+sheet.Count;
            previousPage.IsEnabled=sheet.Page>0;nextPage.IsEnabled=sheet.Page+1<sheet.Count;
            paperScroll.ScrollToVerticalOffset(saved.paperY*paperScroll.ScrollableHeight);
            paperScroll.ScrollToHorizontalOffset(saved.paperX*paperScroll.ScrollableWidth);UpdateLayout();
        }
        void SaveReading() {
            if(historyKey==null) return;
            position.zoom=zoom;position.paper=originalPage;
            if(originalPage && currentSheet!=null) {
                position.page=currentSheet.Page;position.pages=currentSheet.Count;
                position.paperY=paperScroll.VerticalOffset/Math.Max(1,paperScroll.ScrollableHeight);
                position.paperX=paperScroll.HorizontalOffset/Math.Max(1,paperScroll.ScrollableWidth);
            } else view.Remember(position);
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
            if(originalPage) {OpenPath(currentPath,false,null,true);return;}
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
            else if(ctrl && (e.Key==Key.D0 || e.Key==Key.NumPad0)) ChangeZoom(1);
            else if(findPanel.IsVisible && e.Key==Key.Escape) CloseFind();
            else if(findPanel.IsVisible && (e.Key==Key.Enter || e.Key==Key.F3)) Find(shift,false);
            else if(findBox.IsKeyboardFocused && !(ctrl && e.Key==Key.O)) return true;
            else if(originalPage && !ctrl && (e.Key==Key.Right || e.Key==Key.PageDown)) TurnPage(1);
            else if(originalPage && !ctrl && (e.Key==Key.Left || e.Key==Key.PageUp)) TurnPage(-1);
            else if(originalPage && e.Key!=Key.Escape && e.Key!=Key.Tab && !(ctrl && e.Key==Key.O)) return true;
            else return false;
            e.Handled=true;return true;
        }
    }
}
