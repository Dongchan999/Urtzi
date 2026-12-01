using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;

namespace Urtzi {
    // Small screens. A 16-inch portable monitor at 150% is about 1280×690 in WPF units: the
    // default 850×760 window was taller than the screen, and the top bar's buttons did not fit.
    // The window now fits the work area (maximized when the screen is small), and buttons that
    // do not fit go into a "⋯" menu at the right end of the bar, least used first.
    sealed partial class Reader {
        internal static bool NoFit;   // self-test: keep the sizes the test sets
        internal static Rect? WorkAreaOverride;
        static Rect WorkArea {get{return WorkAreaOverride ?? SystemParameters.WorkArea;}}

        void FitToScreen() {
            if(NoFit) return;
            var area=WorkArea;
            Width=Math.Min(Width,Math.Max(MinWidth,area.Width-24));
            Height=Math.Min(Height,Math.Max(MinHeight,area.Height-24));
            if(area.Width<1100 || area.Height<820) WindowState=WindowState.Maximized;
        }

        Button moreButton;
        DockPanel toolBar;
        readonly List<Button> overflowOrder=new List<Button>();
        readonly List<Button> overflowed=new List<Button>();
        bool fittingBar; string barKey;
        internal IList<Button> Overflowed {get{return overflowed;}}
        internal Button MoreButton {get{return moreButton;}}
        // The buttons that may go into "⋯", the first to go first.
        void InitToolbarOverflow(DockPanel tools,params Button[] order) {
            toolBar=tools;
            overflowOrder.AddRange(order.Where(b=>b!=null));
            moreButton=Tool("⋯",delegate { ShowMore(); });
            moreButton.ToolTip="좁아서 숨긴 버튼";
            moreButton.Visibility=Visibility.Collapsed;
            DockPanel.SetDock(moreButton,Dock.Right); tools.Children.Insert(0,moreButton);
            tools.SizeChanged+=delegate { FitToolbar(); };
            tools.LayoutUpdated+=delegate {
                // buttons that come and go (AI: 보통, 편집, 취소) change what fits
                string key=tools.ActualWidth+"|"+String.Join(",",tools.Children.OfType<FrameworkElement>().Where(c=>c!=moreButton && !overflowed.Contains(c as Button)).Select(c=>c.Visibility==Visibility.Visible ? "1" : "0"));
                if(key!=barKey) FitToolbar();
            };
        }
        internal void FitToolbar() {
            if(fittingBar || toolBar==null || toolBar.ActualWidth<=0) return;
            fittingBar=true;
            try {
                foreach(var b in overflowed) b.Visibility=Visibility.Visible;
                overflowed.Clear();
                moreButton.Visibility=Visibility.Collapsed;
                // room for the cat, the name and at least a little of the file name
                double room=toolBar.ActualWidth-160;
                Func<double> need=()=>toolBar.Children.OfType<FrameworkElement>()
                    .Where(c=>c!=label && c.Visibility==Visibility.Visible && DockPanel.GetDock(c)==Dock.Right)
                    .Sum(c=>{ c.Measure(new Size(double.PositiveInfinity,double.PositiveInfinity)); return c.DesiredSize.Width; });
                if(need()>room) {
                    moreButton.Visibility=Visibility.Visible;
                    foreach(var b in overflowOrder) {
                        if(b.Visibility!=Visibility.Visible) continue;
                        b.Visibility=Visibility.Collapsed; overflowed.Add(b);
                        if(need()<=room) break;
                    }
                }
                barKey=toolBar.ActualWidth+"|"+String.Join(",",toolBar.Children.OfType<FrameworkElement>().Where(c=>c!=moreButton && !overflowed.Contains(c as Button)).Select(c=>c.Visibility==Visibility.Visible ? "1" : "0"));
            } finally { fittingBar=false; }
        }
        void ShowMore() {
            var menu=new ContextMenu {PlacementTarget=moreButton,Placement=PlacementMode.Bottom};
            // in the bar's order, left to right
            foreach(var b in toolBar.Children.OfType<Button>().Reverse().Where(x=>overflowed.Contains(x))) {
                var item=new MenuItem {Header=Convert.ToString(b.Content),ToolTip=b.ToolTip};
                var target=b;
                item.Click+=delegate { target.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent)); };
                menu.Items.Add(item);
            }
            if(menu.Items.Count>0) menu.IsOpen=true;
        }
        // A popup that belongs to a button now in "⋯" opens under "⋯".
        UIElement Anchor(Button b) { return b!=null && b.Visibility==Visibility.Visible ? (UIElement)b : moreButton ?? (UIElement)b; }
    }
}
