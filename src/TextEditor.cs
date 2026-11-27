using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using System.Web.Script.Serialization;

namespace Urtzi {
    public class EditCaret { public double x,y,h; }
    public class EditFrame {
        public double height; public Command[] commands; public EditCaret caret;
        public bool composing,dirty; public int length,selected;
    }
    // Plain-text editor drawn by the engine (engine/urtzi-edit.js through native-edit.js).
    // A transparent TextBox sits at the caret and only collects keyboard and IME input,
    // so the Windows IME composes Korean as usual; the composed text is drawn by Urtzi.
    sealed class EditorHost : Grid {
        readonly Engine engine; readonly FontBook fonts;
        readonly EditSurface surface;
        internal readonly TextBox proxy=new TextBox {Width=4,Height=22,Opacity=0,BorderThickness=new Thickness(0),Padding=new Thickness(0),
            HorizontalAlignment=HorizontalAlignment.Left,VerticalAlignment=VerticalAlignment.Top,AcceptsReturn=false,AcceptsTab=false,
            IsUndoEnabled=false,Background=Brushes.Transparent,Foreground=Brushes.Transparent,CaretBrush=Brushes.Transparent,IsTabStop=true};
        readonly DispatcherTimer blink=new DispatcherTimer {Interval=TimeSpan.FromMilliseconds(530)};
        readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
        internal EditFrame frame;
        internal double scroll;
        internal bool caretOn=true, composing, selecting, opened;
        public Action<double,double> ScrollChanged;
        public Action<string> Report;
        public Action SaveRequested, ExitRequested, Changed;

        public EditorHost(Engine engine,FontBook fonts) {
            this.engine=engine; this.fonts=fonts;
            surface=new EditSurface(this); Children.Add(surface); Children.Add(proxy);
            InputMethod.SetIsInputMethodEnabled(proxy,true);
            System.Windows.Automation.AutomationProperties.SetName(proxy,"본문 편집");
            proxy.PreviewKeyDown+=OnKey;
            TextCompositionManager.AddPreviewTextInputStartHandler(proxy,OnComposition);
            TextCompositionManager.AddPreviewTextInputUpdateHandler(proxy,OnComposition);
            proxy.PreviewTextInput+=OnText;
            proxy.GotKeyboardFocus+=delegate { caretOn=true; blink.Start(); surface.InvalidateVisual(); };
            proxy.LostKeyboardFocus+=delegate { blink.Stop(); surface.InvalidateVisual(); };
            blink.Tick+=delegate { caretOn=!caretOn; surface.InvalidateVisual(); };
            SizeChanged+=delegate { Refresh(false); };
            Unloaded+=delegate { blink.Stop(); };
        }
        public void Open(string text) {
            scroll=0; composing=false;
            engine.Edit("open",text,Math.Max(1,ActualWidth)); opened=true;
            Refresh(true);
        }
        public string Text {get{return engine.Edit("text");}}
        public bool Dirty {get{return engine.Edit("dirty")=="1";}}
        public void MarkSaved() { engine.Edit("markSaved"); Refresh(false); }
        public void FocusInput() { proxy.Focus(); Keyboard.Focus(proxy); }

        // Lays out the visible part, keeps the caret in view and puts the input box under it.
        internal void Refresh(bool reveal) {
            if(!opened) return;
            double w=Math.Max(1,Math.Floor(ActualWidth)), h=Math.Max(1,ActualHeight);
            frame=json.Deserialize<EditFrame>(engine.Edit("layout",w,scroll-200,h+400));
            if(reveal && frame.caret!=null) {
                double y=frame.caret.y;
                if(y<scroll+4) scroll=y-4;
                else if(y+frame.caret.h>scroll+h-4) scroll=y+frame.caret.h-h+4;
            }
            double max=Math.Max(0,frame.height-h);
            double clamped=Math.Max(0,Math.Min(max,scroll));
            if(clamped!=scroll || reveal) { scroll=clamped; frame=json.Deserialize<EditFrame>(engine.Edit("layout",w,scroll-200,h+400)); }
            if(frame.caret!=null) proxy.Margin=new Thickness(Math.Max(0,Math.Min(w-4,frame.caret.x)),Math.Max(0,frame.caret.y-scroll),0,0);
            caretOn=true;
            if(ScrollChanged!=null) ScrollChanged(scroll,max);
            if(Report!=null) Report(frame.length+"자"+(frame.selected>0 ? " · "+frame.selected+"자 선택" : "")+(frame.composing ? " · 조합 중" : "")+
                (frame.dirty ? " · 저장 안 됨 (Ctrl+S)" : " · 저장됨")+"　·　Esc 읽기로 돌아가기");
            surface.InvalidateVisual();
        }
        public void SetScroll(double y) { scroll=y; Refresh(false); }
        internal void Type(string text) { engine.Edit("insert",text); Changed_(); }
        internal bool Key(string name,bool shift,bool ctrl) { bool used=engine.Edit("key",name,shift,ctrl,ActualHeight)=="1"; Changed_(); return used; }
        void Changed_() { Refresh(true); if(Changed!=null) Changed(); }

        // IME: the composition string is shown by the editor; committed text arrives in OnText.
        void OnComposition(object sender,TextCompositionEventArgs e) {
            string text=e.TextComposition==null ? "" : e.TextComposition.CompositionText ?? "";
            if(text.Length>0) { composing=true; engine.Edit("compose",text); }
            else if(composing) { composing=false; engine.Edit("cancel"); }
            Changed_();
        }
        void OnText(object sender,TextCompositionEventArgs e) {
            e.Handled=true;
            string text=e.Text ?? "";
            var clean=new System.Text.StringBuilder();
            foreach(char ch in text) if(ch>=' ' || ch=='\t') clean.Append(ch);
            if(composing) { composing=false; engine.Edit("commit",clean.ToString()); }
            else if(clean.Length>0) engine.Edit("insert",clean.ToString());
            else return;
            Dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(delegate { if(!composing) proxy.Clear(); }));
            Changed_();
        }
        static string KeyName(Key k) {
            switch(k) {
                case Key.Left: return "ArrowLeft"; case Key.Right: return "ArrowRight"; case Key.Up: return "ArrowUp"; case Key.Down: return "ArrowDown";
                case Key.Home: return "Home"; case Key.End: return "End"; case Key.PageUp: return "PageUp"; case Key.PageDown: return "PageDown";
                case Key.Back: return "Backspace"; case Key.Delete: return "Delete"; case Key.Enter: return "Enter"; case Key.Tab: return "Tab";
                case Key.A: return "a"; case Key.Z: return "z"; case Key.Y: return "y";
            }
            return null;
        }
        void OnKey(object sender,KeyEventArgs e) {
            if(e.Key==Key.ImeProcessed || composing) return;
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0, shift=(Keyboard.Modifiers & ModifierKeys.Shift)!=0;
            if((Keyboard.Modifiers & ModifierKeys.Alt)!=0) return;
            if(e.Key==Key.Escape) { if(ExitRequested!=null) ExitRequested(); e.Handled=true; return; }
            if(ctrl && e.Key==Key.S) { if(SaveRequested!=null) SaveRequested(); e.Handled=true; return; }
            if(ctrl && (e.Key==Key.C || e.Key==Key.X)) {
                string text=e.Key==Key.X ? engine.Edit("cut") : engine.Edit("selected");
                if(text.Length>0) {
                    try { Clipboard.SetText(text.Replace("\n","\r\n")); }
                    catch(System.Runtime.InteropServices.ExternalException) { if(Report!=null) Report("클립보드가 사용 중입니다. 다시 시도해 주세요."); }
                }
                e.Handled=true; Changed_(); return;
            }
            if(ctrl && e.Key==Key.V) {
                try { if(Clipboard.ContainsText()) engine.Edit("insert",Clipboard.GetText()); }
                catch(System.Runtime.InteropServices.ExternalException) { if(Report!=null) Report("클립보드를 읽을 수 없습니다."); }
                e.Handled=true; Changed_(); return;
            }
            string name=KeyName(e.Key);
            if(name==null || (name.Length==1 && !ctrl)) return;
            if(engine.Edit("key",name,shift,ctrl,ActualHeight)=="1") { e.Handled=true; Changed_(); }
        }
        internal void Pointer(Point p,bool extend,int clicks) {
            FocusInput();
            engine.Edit("pointer",p.X,p.Y+scroll,extend,clicks);
            Changed_();
        }
        internal void Drag(Point p) {
            double h=ActualHeight;
            if(p.Y<0) scroll=Math.Max(0,scroll+Math.Max(-40,p.Y)); else if(p.Y>h) scroll+=Math.Min(40,p.Y-h);
            engine.Edit("drag",p.X,Math.Max(0,p.Y+scroll));
            Refresh(false);
        }
        internal void Draw(DrawingContext dc,Size size) {
            dc.DrawRectangle(Brushes.White,null,new Rect(size));
            if(frame==null || frame.commands==null) return;
            dc.PushTransform(new TranslateTransform(0,-scroll));
            foreach(var c in frame.commands) {
                if(c.t=="rect") dc.DrawRectangle(fonts.Color(c.fill),null,new Rect(c.x,c.y,Math.Max(0,c.w),Math.Max(0,c.h)));
                else if(c.t=="line") dc.DrawLine(new Pen(fonts.Color(c.color),1.2),new Point(c.x1,c.y),new Point(c.x2,c.y));
                else if(c.t=="text") {
                    var run=fonts.Run(c.font,c.text,c.color);
                    dc.DrawText(run,new Point(c.x,c.y-run.Height/2));
                }
            }
            if(proxy.IsKeyboardFocused && caretOn && frame.caret!=null)
                dc.DrawRectangle(fonts.Color("#1f2b2a"),null,new Rect(Math.Round(frame.caret.x),frame.caret.y+3,1.6,Math.Max(4,frame.caret.h-6)));
            dc.Pop();
        }
    }
    sealed class EditSurface : FrameworkElement {
        readonly EditorHost host;
        public EditSurface(EditorHost host) { this.host=host; Cursor=Cursors.IBeam; Focusable=false; ClipToBounds=true; }
        protected override void OnRender(DrawingContext dc) { host.Draw(dc,RenderSize); }
        protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e) {
            base.OnMouseLeftButtonDown(e);
            host.Pointer(e.GetPosition(this),(Keyboard.Modifiers & ModifierKeys.Shift)!=0,e.ClickCount);
            host.selecting=e.ClickCount==1 && CaptureMouse(); e.Handled=true;
        }
        protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); if(host.selecting) host.Drag(e.GetPosition(this)); }
        protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e) {
            base.OnMouseLeftButtonUp(e);
            if(host.selecting) { host.Drag(e.GetPosition(this)); host.selecting=false; ReleaseMouseCapture(); e.Handled=true; }
        }
        protected override void OnMouseWheel(MouseWheelEventArgs e) { host.SetScroll(host.scroll-e.Delta*.7); e.Handled=true; }
    }
}
