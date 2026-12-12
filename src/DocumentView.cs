using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;

namespace Urtzi {
    // Bounds over paint order let scrolling skip off-screen subtrees without
    // changing stacking order when a card overlaps another background.
    sealed class PaintIndex {
        readonly Command[] items;
        readonly double[] top,bottom;
        public PaintIndex(Command[] commands) {
            items=commands;
            top=new double[4*items.Length+4]; bottom=new double[top.Length];
            if(items.Length>0) Build(1,0,items.Length);
        }
        void Build(int n,int first,int end) {
            if(end-first==1) {
                var c=items[first];
                if(c.svgClip!=null) {top[n]=c.svgClip[1];bottom[n]=top[n]+c.svgClip[3];return;}
                if(c.t=="arc") {top[n]=c.cy-c.r-2*c.sw;bottom[n]=c.cy+c.r+2*c.sw;return;}
                if(c.t=="path" && c.d!=null) {
                    top[n]=Double.PositiveInfinity;bottom[n]=Double.NegativeInfinity;
                    foreach(var op in c.d) for(int i=2;i<op.Length;i+=2) {
                        double sy=Convert.ToDouble(op[i]);top[n]=Math.Min(top[n],sy-2*c.sw);bottom[n]=Math.Max(bottom[n],sy+2*c.sw);
                    }
                    return;
                }
                double half=c.t=="text" ? Math.Max(c.lineHeight/2,32) : 1;
                top[n]=c.y-half; bottom[n]=c.y+Math.Max(c.h,half)+1;
                return;
            }
            int mid=(first+end)/2;
            Build(n*2,first,mid); Build(n*2+1,mid,end);
            top[n]=Math.Min(top[n*2],top[n*2+1]); bottom[n]=Math.Max(bottom[n*2],bottom[n*2+1]);
        }
        public void Visit(double from,double to,Action<Command> visit) {
            if(items.Length>0) Visit(1,0,items.Length,from,to,visit);
        }
        void Visit(int n,int first,int end,double from,double to,Action<Command> visit) {
            if(bottom[n]<from || top[n]>to) return;
            if(end-first==1) { visit(items[first]); return; }
            int mid=(first+end)/2;
            Visit(n*2,first,mid,from,to,visit); Visit(n*2+1,mid,end,from,to,visit);
        }
    }
    sealed class DocumentView : FrameworkElement {
        readonly Engine engine; readonly FontBook fonts;
        readonly DispatcherTimer resize = new DispatcherTimer();
        readonly DispatcherTimer solver = new DispatcherTimer(DispatcherPriority.Background);
        readonly DispatcherTimer dragScroll = new DispatcherTimer();
        // Middle-button auto scroll, as in web browsers: hold and move, or click once and move
        // (any click, key or wheel ends it). Speed grows with the distance from where it started.
        readonly DispatcherTimer autoScroll = new DispatcherTimer(DispatcherPriority.Render);
        readonly System.Diagnostics.Stopwatch autoClock = new System.Diagnostics.Stopwatch();
        bool autoScrolling, autoMoved;
        Point autoOrigin;
        DateTime autoBegan;
        internal const double AutoDeadZone=12;
        readonly Brush selection;
        Frame frame; PaintIndex paint;
        double scroll,laidWidth=-1;
        bool opened,dragging;
        Command activeBar;
        double grip;
        int anchor,caret;
        string searchTerm;
        int match=-1;
        public Action<double,double> ScrollChanged;
        public Action<string> Report;
        public Action<string> LinkClicked;
        // F12 inspector (engine/inspect.js): outlines of boxes and lines over the page; the box
        // under the mouse is marked; a click hands the boxes and line there (JSON) to Inspected
        // instead of selecting text.
        bool inspecting;
        public Action<string> Inspected;
        string outlineKey; InspectOutline outline;
        Rect? hoverBox, hoverLine; Point hoverAt=new Point(-99,-99);
        internal bool Inspecting {get{return inspecting;}}
        internal void SetInspecting(bool on) { inspecting=on; outlineKey=null; hoverBox=hoverLine=null; Cursor=on ? Cursors.Cross : Cursors.IBeam; InvalidateVisual(); }
        internal string InspectPoint(Point local) {
            string json=engine.InspectAt(local.X,local.Y+scroll);
            if(Inspected!=null) Inspected(json);
            return json;
        }
        void HoverInspect(Point local) {
            if(Math.Abs(local.X-hoverAt.X)<3 && Math.Abs(local.Y-hoverAt.Y)<3) return;
            hoverAt=local;
            try {
                var data=new System.Web.Script.Serialization.JavaScriptSerializer().DeserializeObject(engine.InspectAt(local.X,local.Y+scroll)) as Dictionary<string,object>;
                var boxes=data!=null && data.ContainsKey("boxes") ? data["boxes"] as object[] : null;
                var last=boxes!=null && boxes.Length>0 ? boxes[boxes.Length-1] as Dictionary<string,object> : null;
                hoverBox=last==null ? (Rect?)null : RectOf(last);
                var line=data!=null && data.ContainsKey("line") ? data["line"] as Dictionary<string,object> : null;
                hoverLine=line==null ? (Rect?)null : RectOf(line);
            } catch(Exception) { hoverBox=hoverLine=null; }
            InvalidateVisual();
        }
        static Rect RectOf(Dictionary<string,object> d) {
            Func<string,double> n=k=>d.ContainsKey(k) && d[k]!=null ? Convert.ToDouble(d[k],System.Globalization.CultureInfo.InvariantCulture) : 0;
            return new Rect(n("x"),n("y"),Math.Max(0,n("w")),Math.Max(0,n("h")));
        }
        // Filled by JavaScriptSerializer from engine/inspect.js, never assigned in C# (hence no CS0649).
#pragma warning disable 0649
        public sealed class InspectOutline { public InspectRect[] boxes, lines; }
        public sealed class InspectRect { public double x,y,w,h; public string kind; public int depth; }
#pragma warning restore 0649
        static readonly Dictionary<string,Pen> OutlinePens=new Dictionary<string,Pen> {
            {"block",new Pen(new SolidColorBrush(Color.FromArgb(150,70,120,220)),1)},
            {"float",new Pen(new SolidColorBrush(Color.FromArgb(200,230,130,20)),1.4)},
            {"flex",new Pen(new SolidColorBrush(Color.FromArgb(200,30,150,80)),1.4)},
            {"picture",new Pen(new SolidColorBrush(Color.FromArgb(200,150,70,200)),1.2)},
            {"table",new Pen(new SolidColorBrush(Color.FromArgb(200,20,140,150)),1.2)},
            {"field",new Pen(new SolidColorBrush(Color.FromArgb(200,200,60,90)),1.2)}};
        static readonly Brush LineFill=new SolidColorBrush(Color.FromArgb(28,240,200,40));
        static readonly Brush HoverFill=new SolidColorBrush(Color.FromArgb(40,70,120,220));
        static readonly Pen HoverPen=new Pen(new SolidColorBrush(Color.FromArgb(230,30,80,200)),2);
        static readonly Pen HoverLinePen=new Pen(new SolidColorBrush(Color.FromArgb(230,220,120,0)),1.5);
        void DrawInspector(DrawingContext dc) {
            string key=scroll.ToString("R",System.Globalization.CultureInfo.InvariantCulture)+"|"+ActualHeight+"|"+(frame==null ? 0 : frame.height);
            if(key!=outlineKey) {
                outlineKey=key;
                try { outline=new System.Web.Script.Serialization.JavaScriptSerializer {MaxJsonLength=int.MaxValue}.Deserialize<InspectOutline>(engine.InspectFrame(scroll,ActualHeight)); }
                catch(Exception) { outline=null; }
            }
            dc.PushTransform(new TranslateTransform(0,-scroll));
            if(outline!=null) {
                if(outline.lines!=null) foreach(var l in outline.lines) dc.DrawRectangle(LineFill,null,new Rect(l.x,l.y,Math.Max(0,l.w),Math.Max(0,l.h)));
                if(outline.boxes!=null) foreach(var b in outline.boxes) {
                    Pen pen; if(b.kind==null || !OutlinePens.TryGetValue(b.kind,out pen)) pen=OutlinePens["block"];
                    dc.DrawRectangle(null,pen,new Rect(b.x+.5,b.y+.5,Math.Max(0,b.w-1),Math.Max(0,b.h-1)));
                }
            }
            if(hoverBox.HasValue) dc.DrawRectangle(HoverFill,HoverPen,hoverBox.Value);
            if(hoverLine.HasValue) dc.DrawRectangle(null,HoverLinePen,hoverLine.Value);
            dc.Pop();
        }
        Point downAt;
        bool clickCandidate;
        public DocumentView(Engine engine,FontBook fonts) {
            this.engine=engine; this.fonts=fonts;
            Focusable=true; ClipToBounds=true; Cursor=Cursors.IBeam; FocusVisualStyle=null;
            LostKeyboardFocus+=delegate { SetFocusCue(false); };
            selection=fonts.Color("#a6daef");
            resize.Interval=TimeSpan.FromMilliseconds(30);
            resize.Tick+=delegate { resize.Stop(); Guard(delegate { Reflow(true); }); };
            solver.Interval=TimeSpan.FromMilliseconds(16);
            solver.Tick+=delegate {
                if(dragging) return;
                Guard(delegate {
                    int state=engine.Step();
                    if((state & 1)!=0) Reflow(false);
                    if((state & 2)==0) solver.Stop();
                });
            };
            dragScroll.Interval=TimeSpan.FromMilliseconds(32);
            dragScroll.Tick+=delegate {
                var pos=Mouse.GetPosition(this);
                if(pos.Y>=0 && pos.Y<=ActualHeight) return;
                SetScroll(scroll+(pos.Y<0 ? Math.Max(-75,pos.Y) : Math.Min(75,pos.Y-ActualHeight)));
                Drag(new Point(pos.X,Math.Max(0,Math.Min(ActualHeight,pos.Y))));
            };
            autoScroll.Interval=TimeSpan.FromMilliseconds(15);
            autoScroll.Tick+=delegate {
                double dt=Math.Min(0.1,autoClock.Elapsed.TotalSeconds); autoClock.Restart();
                AutoScrollStep(Mouse.GetPosition(this),dt);
            };
            SizeChanged+=delegate { if(opened) { resize.Stop(); resize.Start(); } };
            MouseLeave+=delegate { if(inspecting) { hoverAt=new Point(-99,-99); hoverBox=hoverLine=null; InvalidateVisual(); } };
            LostMouseCapture+=delegate { dragging=false; activeBar=null;dragScroll.Stop(); StopAutoScroll(); };
            Unloaded+=delegate { resize.Stop();solver.Stop();dragScroll.Stop();StopAutoScroll(); };
        }
        void Guard(Action a) { try { a(); } catch(Exception e) { solver.Stop(); resize.Stop(); if(Report!=null) Report(e.Message); } }
        public void Open(string content,bool plainText=false) {
            if(plainText) engine.OpenText(content); else engine.Open(content);
            ResetDocument();
        }
        public void OpenStart(string json) {
            engine.OpenStart(json);
            ResetDocument();
        }
        public void OpenSheet(string partsJson,string title) {
            engine.OpenSheet(partsJson,title);
            ResetDocument();
        }
        public void OpenSettings(string json) {
            engine.OpenSettings(json);
            ResetDocument();
        }
        // Returns what the document has that was not read (pictures, drawings, …) with counts.
        public List<KeyValuePair<string,int>> OpenHwpx(string partsJson,string title) {
            engine.OpenHwpx(partsJson,title);
            ResetDocument();
            var list=new List<KeyValuePair<string,int>>();
            foreach(Dictionary<string,object> s in (object[])new System.Web.Script.Serialization.JavaScriptSerializer().DeserializeObject(engine.HwpxSkipped()))
                list.Add(new KeyValuePair<string,int>((string)s["what"],Convert.ToInt32(s["count"])));
            return list;
        }
        public void OpenPlan(string log,string optsJson) {
            engine.OpenPlan(log,optsJson);
            ResetDocument();
        }
        public void OpenBoard(string log) {
            engine.OpenBoard(log);
            ResetDocument();
        }
        // Select a source range and bring it into view. The range is used when it still
        // holds the quote; otherwise the quote is searched for (the file may have changed).
        internal static int EvidenceStart(string text,int start,int end,string quote) {
            if(start>=0 && end>=start && end<=text.Length &&
               (String.IsNullOrEmpty(quote) || (end-start==quote.Length && String.CompareOrdinal(text,start,quote,0,quote.Length)==0)))
                return start;
            if(String.IsNullOrEmpty(quote)) return -1;
            int found=text.IndexOf(quote,StringComparison.Ordinal);
            if(found<0 || text.IndexOf(quote,found+1,StringComparison.Ordinal)>=0) return -1;
            return found;
        }
        // How the last ShowRange found its text when the document had changed: null (as cited),
        // "ambiguous" (several copies; the nearest one) or "approximate" (the text was edited;
        // the closest place). engine/text-address.js follow, docs/ADDRESS.md.
        public string Followed { get; private set; }
        public bool ShowRange(int start,int end,string quote,string oldPlain=null) {
            Followed=null;
            if(String.IsNullOrEmpty(quote) && oldPlain!=null && start>=0 && end>start && end<=oldPlain.Length) quote=oldPlain.Substring(start,end-start);
            int index=EvidenceStart(engine.Plain ?? "",start,end,quote);
            int length=String.IsNullOrEmpty(quote) ? end-start : quote.Length;
            if(index<0 && (!String.IsNullOrEmpty(quote) || oldPlain!=null)) {
                int fs,fe; string how=FollowQuote(start,end,quote,oldPlain,out fs,out fe);
                if(how!=null) { index=fs; length=fe-fs; Followed=how; }
            }
            if(index<0) return false;
            searchTerm=null; match=-1; anchor=index; caret=index+length;
            double y=engine.Locate(index,true);
            if(y>=0) {
                SetScroll(y-ActualHeight*.35);
                frame=engine.Viewport(scroll,ActualHeight); paint=new PaintIndex(frame.commands);
            }
            InvalidateVisual(); return true;
        }
        string FollowQuote(int start,int end,string quote,string oldPlain,out int fs,out int fe) {
            fs=fe=-1;
            try {
                var js=new System.Web.Script.Serialization.JavaScriptSerializer {MaxJsonLength=int.MaxValue};
                var args=new Dictionary<string,object> {{"plain",engine.Plain ?? ""},{"start",start},{"end",end},{"quote",quote ?? ""}};
                if(oldPlain!=null) args["oldPlain"]=oldPlain;   // the text before an edit (EditVersions.cs): a diff maps the range
                var r=js.DeserializeObject(engine.Address("follow",js.Serialize(args))) as Dictionary<string,object>;
                if(r==null || !r.ContainsKey("status")) return null;
                string s=r["status"] as string;
                if(s=="ambiguous" && r.ContainsKey("candidates")) {
                    var list=r["candidates"] as object[];
                    r=list!=null && list.Length>0 ? list[0] as Dictionary<string,object> : null;
                    if(r==null) return null;
                } else if(s!="exact" && s!="relocated" && s!="approximate") return null;
                fs=Convert.ToInt32(r["start"]); fe=Convert.ToInt32(r["end"]);
                return s=="exact" || s=="relocated" ? "relocated" : s;
            } catch(Exception) { fs=fe=-1; return null; }
        }
        // In-document links (#id): bring the target near the top, like an outline link.
        // False when the link points outside this document (the host follows it instead);
        // found tells whether this document has that id.
        public bool ShowAnchor(string href,out bool found) {
            double y=engine.Anchor(href);
            found=y>=0;
            if(y<-1.5) return false;
            if(found && frame!=null) {
                SetScroll(y-48);
                frame=engine.Viewport(scroll,ActualHeight); paint=new PaintIndex(frame.commands);
                InvalidateVisual();
            }
            return true;
        }
        // Bring a source offset to the top of the view (outline links), without selecting.
        public void ScrollToOffset(int index) {
            double y=engine.Locate(index,true);
            if(y>=0) SetScroll(y-48);
        }
        // A PDF page start at the top edge (ReadingTools.cs): only that line's text may sit at the top,
        // so the page shown is the page asked for. False when the offset has no place in the layout.
        public bool ScrollOffsetToTop(int index) {
            double y=engine.Locate(index,true);
            if(y<0) return false;
            SetScroll(y-18); return true;
        }
        // The source offset of the topmost text in view, -1 when none is in view.
        public int TopOffset() {
            if(frame==null) return -1;
            Command best=null;
            foreach(var c in frame.commands)
                if(c.offset.HasValue && c.y>=scroll && c.y<=scroll+ActualHeight && (best==null || c.y<best.y || (c.y==best.y && c.offset.Value<best.offset.Value))) best=c;
            return best==null ? -1 : best.offset.Value;
        }
        public void OpenWord(List<WordSection> sections) {
            engine.OpenWord(sections);
            ResetDocument();
        }
        void ResetDocument() {
            var peer=System.Windows.Automation.Peers.UIElementAutomationPeer.FromElement(this) as ReaderPeer;
            if(peer!=null)peer.Reset();
            searchTerm=null; match=-1;
            if(inspecting && Inspected!=null) Inspected(null);
            opened=true; anchor=caret=0; scroll=0; laidWidth=-1;
            Reflow(true);
        }
        protected override System.Windows.Automation.Peers.AutomationPeer OnCreateAutomationPeer(){return new ReaderPeer(this,engine);}
        void Reflow(bool restart) {
            double width=Math.Max(1,Math.Floor(ActualWidth));
            if(restart && laidWidth==width) { SetScroll(scroll); return; }
            outlineKey=null; hoverBox=hoverLine=null; hoverAt=new Point(-99,-99);
            frame=engine.VisibleLayout(width,scroll,ActualHeight); laidWidth=width;
            paint=new PaintIndex(frame.commands); SetScroll(scroll);
            if(restart) solver.Start();
        }
        internal Frame CurrentFrame { get { return frame; } }
        internal void RemeasureNow() { Reflow(true); }
        internal void Stop() {
            opened=false; resize.Stop(); solver.Stop(); dragScroll.Stop(); StopAutoScroll();
        }
        public void SetScroll(double y) {
            double max=frame==null ? 0 : Math.Max(0,frame.height-ActualHeight);
            double previous=scroll;
            scroll=Math.Max(0,Math.Min(max,y));
            if(frame!=null && (scroll<frame.from || scroll+ActualHeight>frame.to)) {
                frame=engine.Viewport(scroll,ActualHeight);
                paint=new PaintIndex(frame.commands);
            }
            if(inspecting && scroll!=previous) {
                hoverAt=new Point(-99,-99); hoverBox=hoverLine=null;
                if(IsMouseOver) HoverInspect(Mouse.GetPosition(this));
            }
            if(ScrollChanged!=null) ScrollChanged(scroll,max);
            InvalidateVisual();
        }
        public double Scroll {get{return scroll;}}
        public void Remember(ReadingPosition mark) {
            if(frame==null) return;
            mark.offset=-1; mark.fraction=scroll/Math.Max(1,frame.height-ActualHeight);
            if(scroll<1 || mark.fraction>=.99999) return;
            Command best=null;
            foreach(var c in frame.commands) {
                if(c.offset.HasValue && c.y>=scroll && c.y<=scroll+ActualHeight &&
                    (best==null || c.y<best.y)) best=c;
            }
            if(best!=null) {mark.offset=best.offset.Value;mark.displacement=scroll-best.y;}
        }
        public void Restore(ReadingPosition mark) {
            if(frame==null) return;
            RemeasureNow();
            double y=mark.offset<0 ? -1 : engine.Locate(mark.offset,false);
            SetScroll(y<0 ? mark.fraction*Math.Max(0,frame.height-ActualHeight) : y+mark.displacement);
        }
        public bool FindText(string term,bool backwards,bool restart) {
            string text=engine.Plain ?? "";
            if(String.IsNullOrEmpty(term)) {searchTerm=null;match=-1;anchor=caret;InvalidateVisual();return false;}
            bool again=!restart && searchTerm==term && match>=0;
            int start=again ? (backwards ? match-1 : match+term.Length) : (backwards ? text.Length-1 : 0);
            const StringComparison cmp=StringComparison.OrdinalIgnoreCase;
            int index=backwards ? (start>=0 ? text.LastIndexOf(term,start,cmp) : -1) :
                text.IndexOf(term,Math.Min(start,text.Length),cmp);
            if(index<0 && again) index=backwards ? text.LastIndexOf(term,cmp) : text.IndexOf(term,cmp);
            searchTerm=term;match=index;
            if(index<0) {anchor=caret;InvalidateVisual();return false;}
            anchor=index;caret=index+term.Length;
            double y=engine.Locate(index,true);
            if(y>=0) {
                if(y<scroll+12 || y>scroll+ActualHeight-12) SetScroll(y-ActualHeight*.35);
                frame=engine.Viewport(scroll,ActualHeight);paint=new PaintIndex(frame.commands);
            }
            InvalidateVisual();return true;
        }
        protected override void OnRender(DrawingContext dc) {
            string background=frame!=null && frame.commands.Length>0 ? frame.commands[0].color : null;
            dc.DrawRectangle(fonts.Color(background) ?? Brushes.White,null,new Rect(RenderSize));
            if(paint==null) return;
            dc.PushTransform(new TranslateTransform(0,-scroll));
            paint.Visit(scroll,scroll+ActualHeight,delegate(Command c) {
                if(c.clipW>0) dc.PushClip(new RectangleGeometry(new Rect(c.clipX,scroll,c.clipW,ActualHeight)));
                if(c.svgClip!=null) dc.PushClip(new RectangleGeometry(new Rect(c.svgClip[0],c.svgClip[1],c.svgClip[2],c.svgClip[3])));
                switch(c.t) {
                    case "path": case "arc": VectorDrawing.Draw(dc,c,fonts);break;
                    case "image":
                        System.Windows.Media.Imaging.BitmapSource image;
                        string key=c.@ref ?? c.key ?? "";
                        var area=new Rect(c.x,c.y,c.w,c.h);
                        if(engine.Images.TryGetValue(key,out image)) dc.DrawImage(image,area);
                        else {
                            dc.PushClip(new RectangleGeometry(area));dc.DrawRectangle(fonts.Color("#fff1d3"),null,area);
                            var missing=fonts.Run("400 12px Malgun Gothic","이미지 없음 · "+key,"#683c13");
                            dc.DrawText(missing,new Point(c.x+4,c.y+(c.h-missing.Height)/2));dc.Pop();
                        }
                        break;
                    case "tableBar":
                        dc.DrawRectangle(fonts.Color("#e6ebeb"),null,new Rect(c.x,c.y,c.w,c.h));
                        double thumb=Thumb(c);
                        dc.DrawRoundedRectangle(fonts.Color("#7b9290"),null,new Rect(c.x+c.shift/c.range*(c.w-thumb),c.y+2,thumb,c.h-4),3,3);
                        break;
                    case "rect":
                        var stroke=fonts.Color(c.stroke);
                        dc.DrawRoundedRectangle(fonts.Color(c.fill),stroke==null ? null : new Pen(stroke,Math.Max(0,c.sw)),
                            new Rect(c.x,c.y,Math.Max(0,c.w),Math.Max(0,c.h)),Math.Max(0,c.r),Math.Max(0,c.r)); break;
                    case "line":
                        dc.DrawLine(new Pen(fonts.Color(c.color),1),new Point(c.x1,c.y),new Point(c.x2,c.y)); break;
                    case "leader":
                        var pen=new Pen(fonts.Color(c.color),1);
                        if(c.pattern=="dot" || c.pattern=="middleDot") pen.DashStyle=DashStyles.Dot;
                        else if(c.pattern=="hyphen") pen.DashStyle=DashStyles.Dash;
                        dc.DrawLine(pen,new Point(c.x1,c.y),new Point(c.x2,c.y)); break;
                    case "text":
                        if(c.offset.HasValue && HiddenRanges!=null) foreach(var h in HiddenRanges) {
                            int hf=Math.Max(0,h[0]-c.offset.Value), ht=Math.Min(c.text.Length,h[1]-c.offset.Value);
                            if(ht>hf) {
                                double left=fonts.Prefix(c,hf),right=fonts.Prefix(c,ht);
                                dc.DrawRectangle(HiddenFill,null,new Rect(c.x+left,c.y-c.lineHeight/2,Math.Max(0,right-left),c.lineHeight));
                            }
                        }
                        if(c.offset.HasValue) {
                            int from=Math.Max(0,Math.Min(anchor,caret)-c.offset.Value);
                            int to=Math.Min(c.text.Length,Math.Max(anchor,caret)-c.offset.Value);
                            if(to>from) {
                                double left=fonts.Prefix(c,from),right=fonts.Prefix(c,to);
                                dc.DrawRectangle(selection,null,new Rect(c.x+left,c.y-c.lineHeight/2,Math.Max(0,right-left),c.lineHeight));
                            }
                        }
                        if(c.text!=" ") {
                            var run=fonts.Run(c.font,c.text,c.color);
                            dc.DrawText(run,new Point(c.x,c.y-(c.baseline=="alphabetic" ? run.Baseline : run.Height/2)));
                        }
                        break;
                }
                if(c.svgClip!=null) dc.Pop();
                if(c.clipW>0) dc.Pop();
            });
            dc.Pop();
            if(inspecting) DrawInspector(dc);
            if(autoScrolling) DrawAutoScrollMark(dc);
            if(showFocusCue && ActualWidth>4 && ActualHeight>4)
                dc.DrawRectangle(null,new Pen(SystemColors.HighlightBrush,1){DashStyle=DashStyles.Dot},new Rect(2,2,ActualWidth-4,ActualHeight-4));
        }
        bool showFocusCue;
        internal void SetFocusCue(bool visible) {
            if(showFocusCue==visible) return;
            showFocusCue=visible; InvalidateVisual();
        }
        public int Hit(Point local) {
            if(frame==null) return 0;
            double y=local.Y+scroll, bestY=double.PositiveInfinity,bestX=double.PositiveInfinity;
            Command best=null;
            Action<Command> consider=delegate(Command c) {
                if(!c.offset.HasValue) return;
                if(c.clipW>0 && (local.X<c.clipX || local.X>c.clipX+c.clipW)) return;
                double dy=Math.Max(0,Math.Abs(c.y-y)-c.lineHeight/2);
                double dx=Math.Max(0,Math.Max(c.x-local.X,local.X-c.x-c.width));
                if(dy<bestY || (dy==bestY && dx<bestX)) {bestY=dy; bestX=dx; best=c;}
            };
            paint.Visit(y-48,y+48,consider);
            if(best==null || bestY>0) best=engine.Nearest(local.X,y);
            return best==null ? 0 : best.offset.Value+fonts.Nearest(best,local.X-best.x);
        }
        public void Begin(Point p,bool extend) { caret=Hit(p); if(!extend) anchor=caret; InvalidateVisual(); }
        public void Drag(Point p) { caret=Hit(p); InvalidateVisual(); }
        public int SelectionStart {get{return Math.Min(anchor,caret);}}
        // Ranges the person hid from AI ([start,end] in Plain), shaded under the text; the text
        // itself stays readable for the person (HiddenRanges.cs).
        internal List<int[]> HiddenRanges;
        static readonly Brush HiddenFill=Frozen(new SolidColorBrush(Color.FromArgb(70,120,120,120)));
        static Brush Frozen(Brush b) { b.Freeze(); return b; }
        public string Selected {
            get { return engine.Plain==null ? "" : engine.Plain.Substring(Math.Min(anchor,caret),Math.Abs(anchor-caret)); }
        }
        public void SelectAll() { anchor=0; caret=(engine.Plain ?? "").Length; InvalidateVisual(); }
        public void Copy(Action<string> write) {
            string text=Selected;
            if(text.Length==0) return;
            try { write(text.Replace("\n","\r\n")); if(Report!=null) Report("선택한 글을 복사했습니다."); }
            catch(System.Runtime.InteropServices.ExternalException) { if(Report!=null) Report("클립보드가 사용 중입니다. 다시 복사해 주세요."); }
        }
        // Topmost link under a point. Text links use their glyph box, block links (t:"link")
        // their whole box; the part of a table hidden by horizontal scrolling does not count.
        public string LinkAt(Point local) {
            if(frame==null) return null;
            double y=local.Y+scroll;
            for(int i=frame.commands.Length-1;i>=0;i--) {
                var c=frame.commands[i];
                if(c==null || String.IsNullOrEmpty(c.href)) continue;
                if(c.clipW>0 && (local.X<c.clipX || local.X>c.clipX+c.clipW)) continue;
                if(c.t=="text") {
                    if(local.X>=c.x && local.X<=c.x+c.width && Math.Abs(y-c.y)<=c.lineHeight/2) return c.href;
                } else if(c.t=="link") {
                    if(local.X>=c.x && local.X<=c.x+c.w && y>=c.y && y<=c.y+c.h) return c.href;
                }
            }
            return null;
        }
        static double Thumb(Command c) {return Math.Min(c.w,Math.Max(18,c.w*c.w/(c.w+c.range)));}
        Command TableAt(Point p,bool barOnly) {
            Command result=null;
            if(paint==null) return null;
            double y=p.Y+scroll;
            paint.Visit(y,y,delegate(Command c) {
                if(c.table==0 || c.range<=0 || y<c.y || y>c.y+c.h) return;
                double x=c.t=="tableBar" ? c.x : c.clipX, w=c.t=="tableBar" ? c.w : c.clipW;
                if((!barOnly || c.t=="tableBar") && p.X>=x && p.X<=x+w) result=c;
            });
            return result;
        }
        internal void MoveTable(Command c,double x) {
            engine.ScrollTable(c.table,Math.Max(0,Math.Min(c.range,x)));
            frame=engine.Viewport(scroll,ActualHeight); paint=new PaintIndex(frame.commands); InvalidateVisual();
        }
        void DragBar(double x) {
            MoveTable(activeBar,(x-activeBar.x-grip)*activeBar.range/Math.Max(1,activeBar.w-Thumb(activeBar)));
        }
        // Pixels per second for a pointer this far (signed, in pixels) from the starting point.
        internal static double AutoScrollSpeed(double dy) {
            double a=Math.Abs(dy)-AutoDeadZone;
            if(a<=0) return 0;
            return Math.Sign(dy)*Math.Min(6000,a*10+a*a*0.05);
        }
        internal bool AutoScrolling {get{return autoScrolling;}}
        internal void StartAutoScroll(Point at) {
            autoScrolling=true; autoMoved=false; autoOrigin=at; autoBegan=DateTime.UtcNow;
            CaptureMouse();
            autoClock.Restart(); autoScroll.Start();
            Cursor=Cursors.ScrollNS; InvalidateVisual();
        }
        internal void AutoScrollStep(Point pointer,double seconds) {
            if(!autoScrolling) return;
            double dy=pointer.Y-autoOrigin.Y;
            if(Math.Abs(dy)>AutoDeadZone || Math.Abs(pointer.X-autoOrigin.X)>AutoDeadZone) autoMoved=true;
            double v=AutoScrollSpeed(dy);
            Cursor=v<0 ? Cursors.ScrollN : v>0 ? Cursors.ScrollS : Cursors.ScrollNS;
            if(v!=0) SetScroll(scroll+v*seconds);
        }
        internal void StopAutoScroll() {
            if(!autoScrolling) return;
            autoScrolling=false; autoScroll.Stop(); autoClock.Stop();
            if(IsMouseCaptured) ReleaseMouseCapture();
            Cursor=Cursors.IBeam; InvalidateVisual();
        }
        void DrawAutoScrollMark(DrawingContext dc) {
            var c=autoOrigin;
            var ink=fonts.Color("#2f4f4f");
            dc.DrawEllipse(fonts.Color("#f4f7f6"),new Pen(fonts.Color("#7b9290"),1),c,14,14);
            dc.DrawEllipse(ink,null,c,2,2);
            var arrows=new StreamGeometry();
            using(var g=arrows.Open()) {
                g.BeginFigure(new Point(c.X-5,c.Y-5),true,true); g.LineTo(new Point(c.X+5,c.Y-5),true,false); g.LineTo(new Point(c.X,c.Y-10),true,false);
                g.BeginFigure(new Point(c.X-5,c.Y+5),true,true); g.LineTo(new Point(c.X+5,c.Y+5),true,false); g.LineTo(new Point(c.X,c.Y+10),true,false);
            }
            arrows.Freeze();
            dc.DrawGeometry(ink,null,arrows);
        }
        protected override void OnMouseDown(MouseButtonEventArgs e) {
            // Any click while auto scrolling only ends it (no selection, no link).
            if(autoScrolling) { StopAutoScroll(); e.Handled=true; return; }
            if(e.ChangedButton==MouseButton.Middle && frame!=null && frame.height>ActualHeight) {
                Focus(); StartAutoScroll(e.GetPosition(this)); e.Handled=true; return;
            }
            base.OnMouseDown(e);
        }
        protected override void OnMouseUp(MouseButtonEventArgs e) {
            if(autoScrolling && e.ChangedButton==MouseButton.Middle) {
                // Held and moved (or held a while): releasing ends it. A quick click keeps it going.
                if(autoMoved || (DateTime.UtcNow-autoBegan).TotalMilliseconds>350) StopAutoScroll();
                e.Handled=true; return;
            }
            base.OnMouseUp(e);
        }
        protected override void OnPreviewKeyDown(KeyEventArgs e) {
            if(autoScrolling) { StopAutoScroll(); if(e.Key==Key.Escape) { e.Handled=true; return; } }
            base.OnPreviewKeyDown(e);
        }
        protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e) {
            base.OnMouseLeftButtonDown(e); Focus();
            var point=e.GetPosition(this);
            if(inspecting) { InspectPoint(point); e.Handled=true; return; }
            activeBar=TableAt(point,true);
            if(activeBar!=null) {
                double thumb=Thumb(activeBar),delta=point.X-activeBar.x-activeBar.shift/activeBar.range*(activeBar.w-thumb);
                grip=delta>=0 && delta<=thumb ? delta : thumb/2;
                CaptureMouse(); DragBar(point.X); e.Handled=true; return;
            }
            Begin(point,(Keyboard.Modifiers & ModifierKeys.Shift)!=0);
            downAt=point; clickCandidate=(Keyboard.Modifiers & ModifierKeys.Shift)==0;
            dragging=CaptureMouse(); if(dragging) dragScroll.Start(); e.Handled=true;
        }
        protected override void OnMouseMove(MouseEventArgs e) {
            base.OnMouseMove(e);
            if(autoScrolling) return;
            var p=e.GetPosition(this);
            if(inspecting) { HoverInspect(p); return; }
            if(activeBar!=null) DragBar(p.X);
            else if(dragging) {
                if(Math.Abs(p.X-downAt.X)>4 || Math.Abs(p.Y-downAt.Y)>4) clickCandidate=false;
                Drag(p);
            } else Cursor=LinkAt(p)!=null ? Cursors.Hand : Cursors.IBeam;
        }
        protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e) {
            base.OnMouseLeftButtonUp(e);
            if(activeBar!=null) {DragBar(e.GetPosition(this).X); ReleaseMouseCapture();activeBar=null;e.Handled=true;}
            else if(dragging) {
                var p=e.GetPosition(this);
                Drag(p); ReleaseMouseCapture(); e.Handled=true;
                // A click without dragging on a link follows it; the empty selection stays put.
                string href=clickCandidate ? LinkAt(p) : null;
                clickCandidate=false;
                if(href!=null && LinkClicked!=null) { anchor=caret; InvalidateVisual(); LinkClicked(href); }
            }
        }
        protected override void OnMouseWheel(MouseWheelEventArgs e) {
            StopAutoScroll();
            var c=(Keyboard.Modifiers & ModifierKeys.Shift)!=0 ? TableAt(e.GetPosition(this),false) : null;
            if(c!=null) MoveTable(c,c.shift-e.Delta*.7); else SetScroll(scroll-e.Delta*.7);
            e.Handled=true;
        }
        public bool Navigate(Key k) {
            switch(k) {
                case Key.Home: SetScroll(0); break; case Key.End: SetScroll(double.MaxValue); break;
                case Key.PageUp:SetScroll(scroll-ActualHeight+30); break; case Key.PageDown:SetScroll(scroll+ActualHeight-30); break;
                case Key.Up:SetScroll(scroll-32);break; case Key.Down:SetScroll(scroll+32);break; default:return false;
            } return true;
        }
    }
}
