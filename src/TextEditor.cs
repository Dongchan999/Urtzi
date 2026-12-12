using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using System.Web.Script.Serialization;

namespace Urtzi {
    public class EditCaret { public double x,y,h; }
    public class EditFrame {
        public double height; public Command[] commands; public EditCaret caret;
        public bool composing,dirty; public int length,selected,version,hits,hitIndex;
    }
    // Plain-text editor drawn by the engine (engine/urtzi-edit.js through native-edit.js).
    // The editor itself takes keyboard focus. Committed text (plain typing and finished IME
    // syllables) arrives as TextInput; while a Korean syllable is being composed the Windows
    // IME shows it in its own small window, which is placed at the caret (ImmSetCompositionWindow).
    // 0.4.4 used a hidden TextBox and cleared it after each commit, which cancelled the next
    // syllable's composition: the first of two syllables was lost.
    sealed class EditorHost : Grid {
        readonly Engine engine; readonly FontBook fonts;
        readonly EditSurface surface;
        readonly DispatcherTimer blink=new DispatcherTimer {Interval=TimeSpan.FromMilliseconds(530)};
        readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
        internal EditFrame frame;
        internal double scroll;
        internal bool caretOn=true, composing, selecting, opened;
        public Action<double,double> ScrollChanged;
        public Action<string> Report;
        public Action SaveRequested, ExitRequested, Changed;
        // The saving part of the status line (autosave, EditMode.cs); null: saved or not saved.
        public Func<bool,string> SaveState;

        public EditorHost(Engine engine,FontBook fonts) {
            this.engine=engine; this.fonts=fonts;
            surface=new EditSurface(this); Children.Add(surface);
            Focusable=true; FocusVisualStyle=null; Background=Brushes.White;
            // WPF's own text-service path only serves TextBox-like elements, so for this element it is
            // suspended and the window's IMM context is associated by hand while the editor has focus
            // (the approach AvalonEdit uses). Typed text then arrives as TextInput.
            InputMethod.SetIsInputMethodEnabled(this,true);
            InputMethod.SetIsInputMethodSuspended(this,true);
            System.Windows.Automation.AutomationProperties.SetName(this,"본문 편집");
            KeyDown+=OnKey;
            TextInput+=OnText;
            GotKeyboardFocus+=delegate { AttachIme(); caretOn=true; blink.Start(); surface.InvalidateVisual(); PlaceIme(); };
            LostKeyboardFocus+=delegate { DetachIme(); blink.Stop(); surface.InvalidateVisual(); };
            Unloaded+=delegate { DetachIme(); };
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
        public string Selected {get{return engine.Edit("selected");}}
        public bool Dirty {get{return engine.Edit("dirty")=="1";}}
        public void MarkSaved() { engine.Edit("markSaved"); Refresh(false); }
        // From the last layout, without asking the engine again.
        internal bool FrameDirty {get{return frame!=null && frame.dirty;}}
        internal bool Composing {get{return frame!=null && frame.composing;}}
        internal int Version {get{return frame==null ? -1 : frame.version;}}
        // Matches drawn by Highlight: how many (-1 when nothing is highlighted) and which one is
        // selected (1-based, 0 when the selection is not a match).
        internal int Hits {get{return frame==null ? -1 : frame.hits;}}
        internal int HitIndex {get{return frame==null ? 0 : frame.hitIndex;}}

        // Find and replace (EditFind.cs, engine/urtzi-edit.js). find and replaceNext answer JSON
        // ({start, end, index, count, wrapped}; '' when nothing matches).
        internal string Find(string query,bool matchCase,bool wholeWord,bool backward,bool incremental) {
            string r=engine.Edit("find",query ?? "",matchCase,wholeWord,backward,incremental); Refresh(true); return r;
        }
        internal string ReplaceNext(string query,string replacement,bool matchCase,bool wholeWord) {
            string r=engine.Edit("replaceNext",query ?? "",replacement ?? "",matchCase,wholeWord); Changed_(); return r;
        }
        internal int ReplaceAll(string query,string replacement,bool matchCase,bool wholeWord) {
            int n=Int32.Parse(engine.Edit("replaceAll",query ?? "",replacement ?? "",matchCase,wholeWord),System.Globalization.CultureInfo.InvariantCulture); Changed_(); return n;
        }
        internal void Highlight(string query,bool matchCase,bool wholeWord) { engine.Edit("highlight",query ?? "",matchCase,wholeWord); Refresh(false); }
        public void FocusInput() { Focus(); Keyboard.Focus(this); }

        [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr hWnd);
        [DllImport("imm32.dll")] static extern IntPtr ImmAssociateContext(IntPtr hWnd,IntPtr hIMC);
        [DllImport("imm32.dll")] static extern IntPtr ImmGetContext(IntPtr hWnd);
        [DllImport("imm32.dll")] static extern bool ImmReleaseContext(IntPtr hWnd,IntPtr hIMC);
        [DllImport("imm32.dll")] static extern bool ImmSetCompositionWindow(IntPtr hIMC,ref CompositionForm form);
        [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hWnd,ref NativePoint point);
        [StructLayout(LayoutKind.Sequential)] struct NativePoint { public int x,y; }
        [StructLayout(LayoutKind.Sequential)] struct NativeRect { public int left,top,right,bottom; }
        [StructLayout(LayoutKind.Sequential)] struct CompositionForm { public int style; public NativePoint pos; public NativeRect area; }
        HwndSource imeSource; IntPtr imeWindow, imeContext, previousContext; bool imeAttached;
        void AttachIme() {
            if(imeAttached) return;
            imeSource=PresentationSource.FromVisual(this) as HwndSource;
            if(imeSource==null) return;
            imeWindow=ImmGetDefaultIMEWnd(IntPtr.Zero);
            imeContext=ImmGetContext(imeWindow);
            if(imeContext==IntPtr.Zero) return;
            previousContext=ImmAssociateContext(imeSource.Handle,imeContext);
            imeSource.AddHook(ImeHook);
            imeAttached=true;
        }
        void DetachIme() {
            if(!imeAttached) return;
            imeAttached=false;
            if(imeSource!=null) {
                imeSource.RemoveHook(ImeHook);
                ImmAssociateContext(imeSource.Handle,previousContext);
            }
            ImmReleaseContext(imeWindow,imeContext);
            imeContext=IntPtr.Zero; imeSource=null;
        }
        // The keyboard language can change while editing (Alt+Shift); keep the context attached.
        IntPtr ImeHook(IntPtr hwnd,int msg,IntPtr wParam,IntPtr lParam,ref bool handled) {
            const int WM_INPUTLANGCHANGE=0x0051, WM_IME_COMPOSITION=0x010F;
            if(msg==WM_INPUTLANGCHANGE && imeAttached) { DetachIme(); AttachIme(); PlaceIme(); }
            else if(msg==WM_IME_COMPOSITION) PlaceIme();
            return IntPtr.Zero;
        }
        // Puts the IME composition window at the caret so the syllable being typed appears in place.
        void PlaceIme() {
            if(frame==null || frame.caret==null || !IsKeyboardFocused) return;
            var source=PresentationSource.FromVisual(this) as HwndSource;
            if(source==null) return;
            IntPtr hwnd=source.Handle, context=ImmGetContext(hwnd);
            if(context==IntPtr.Zero) return;
            try {
                Point screen=PointToScreen(new Point(frame.caret.x,frame.caret.y-scroll));
                var point=new NativePoint {x=(int)Math.Round(screen.X),y=(int)Math.Round(screen.Y)};
                ScreenToClient(hwnd,ref point);
                var form=new CompositionForm {style=0x0002,pos=point};
                ImmSetCompositionWindow(context,ref form);
            } finally { ImmReleaseContext(hwnd,context); }
        }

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
            caretOn=true; PlaceIme();
            if(ScrollChanged!=null) ScrollChanged(scroll,max);
            if(Report!=null) Report(frame.length+"자"+(frame.selected>0 ? " · "+frame.selected+"자 선택" : "")+(frame.composing ? " · 조합 중" : "")+
                " · "+(SaveState!=null ? SaveState(frame.dirty) : frame.dirty ? "저장 안 됨 (Ctrl+S)" : "저장됨")+"　·　Ctrl+F 찾기 · Ctrl+H 바꾸기　·　Esc 읽기로 돌아가기");
            surface.InvalidateVisual();
        }
        public void SetScroll(double y) { scroll=y; Refresh(false); }
        internal void Type(string text) { engine.Edit("insert",text); Changed_(); }
        internal bool Key(string name,bool shift,bool ctrl) { bool used=engine.Edit("key",name,shift,ctrl,ActualHeight)=="1"; Changed_(); return used; }
        void Changed_() { Refresh(true); if(Changed!=null) Changed(); }

        // Committed text: ordinary typing and each finished IME syllable. Control characters
        // (Enter, Backspace, Tab arrive as keys) are dropped here.
        void OnText(object sender,TextCompositionEventArgs e) {
            string text=e.Text ?? "";
            var clean=new System.Text.StringBuilder();
            foreach(char ch in text) if(ch>=' ' || ch=='\t') clean.Append(ch);
            if(clean.Length==0) return;
            e.Handled=true;
            engine.Edit("insert",clean.ToString());
            Changed_();
        }
        static string KeyName(Key k) {
            switch(k) {
                case System.Windows.Input.Key.Left: return "ArrowLeft"; case System.Windows.Input.Key.Right: return "ArrowRight"; case System.Windows.Input.Key.Up: return "ArrowUp"; case System.Windows.Input.Key.Down: return "ArrowDown";
                case System.Windows.Input.Key.Home: return "Home"; case System.Windows.Input.Key.End: return "End"; case System.Windows.Input.Key.PageUp: return "PageUp"; case System.Windows.Input.Key.PageDown: return "PageDown";
                case System.Windows.Input.Key.Back: return "Backspace"; case System.Windows.Input.Key.Delete: return "Delete"; case System.Windows.Input.Key.Enter: return "Enter"; case System.Windows.Input.Key.Tab: return "Tab";
                case System.Windows.Input.Key.A: return "a"; case System.Windows.Input.Key.Z: return "z"; case System.Windows.Input.Key.Y: return "y";
            }
            return null;
        }
        void OnKey(object sender,KeyEventArgs e) {
            if(e.Key==System.Windows.Input.Key.ImeProcessed || composing) return;
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0, shift=(Keyboard.Modifiers & ModifierKeys.Shift)!=0;
            if((Keyboard.Modifiers & ModifierKeys.Alt)!=0) return;
            if(e.Key==System.Windows.Input.Key.Escape) { if(ExitRequested!=null) ExitRequested(); e.Handled=true; return; }
            if(ctrl && e.Key==System.Windows.Input.Key.S) { if(SaveRequested!=null) SaveRequested(); e.Handled=true; return; }
            if(ctrl && (e.Key==System.Windows.Input.Key.C || e.Key==System.Windows.Input.Key.X)) {
                string text=e.Key==System.Windows.Input.Key.X ? engine.Edit("cut") : engine.Edit("selected");
                if(text.Length>0) {
                    try { Clipboard.SetText(text.Replace("\n","\r\n")); }
                    catch(System.Runtime.InteropServices.ExternalException) { if(Report!=null) Report("클립보드가 사용 중입니다. 다시 시도해 주세요."); }
                }
                e.Handled=true; Changed_(); return;
            }
            if(ctrl && e.Key==System.Windows.Input.Key.V) {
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
            if(IsKeyboardFocused && caretOn && frame.caret!=null)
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
