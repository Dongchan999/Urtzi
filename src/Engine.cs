using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Linq;

[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]

namespace Urtzi {
    // Windows' JavaScript runtime hosts only the two bundled engine resources.
    // Document bytes always cross the API as a string value, never as a script.
    sealed class Engine : IDisposable {
        const string Lib = "Chakra.dll";
        [UnmanagedFunctionPointer(CallingConvention.Winapi)]
        delegate IntPtr Native(IntPtr callee, [MarshalAs(UnmanagedType.I1)] bool construct,
            IntPtr args, ushort count, IntPtr data);
        [DllImport(Lib)] static extern int JsCreateRuntime(uint attributes, IntPtr threadCallback, out IntPtr runtime);
        [DllImport(Lib)] static extern int JsCreateContext(IntPtr runtime, out IntPtr context);
        [DllImport(Lib)] static extern int JsSetCurrentContext(IntPtr context);
        [DllImport(Lib)] static extern int JsDisposeRuntime(IntPtr runtime);
        [DllImport(Lib)] static extern int JsAddRef(IntPtr value,out uint count);
        [DllImport(Lib)] static extern int JsRelease(IntPtr value,out uint count);
        [DllImport(Lib, CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int JsRunScript(string script, UIntPtr id, string url, out IntPtr result);
        [DllImport(Lib)] static extern int JsGetGlobalObject(out IntPtr obj);
        [DllImport(Lib, CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int JsGetPropertyIdFromName(string name, out IntPtr property);
        [DllImport(Lib)] static extern int JsSetProperty(IntPtr obj, IntPtr key, IntPtr value, [MarshalAs(UnmanagedType.I1)] bool strict);
        [DllImport(Lib)] static extern int JsGetProperty(IntPtr obj, IntPtr key, out IntPtr value);
        [DllImport(Lib)] static extern int JsCreateFunction(Native fn, IntPtr data, out IntPtr value);
        [DllImport(Lib)] static extern int JsCallFunction(IntPtr fn, IntPtr[] args, ushort count, out IntPtr value);
        [DllImport(Lib)] static extern int JsConvertValueToString(IntPtr value, out IntPtr str);
        [DllImport(Lib)] static extern int JsStringToPointer(IntPtr str, out IntPtr ptr, out UIntPtr size);
        [DllImport(Lib, CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int JsPointerToString(string str, UIntPtr size, out IntPtr value);
        [DllImport(Lib)] static extern int JsDoubleToNumber(double num, out IntPtr value);
        [DllImport(Lib)] static extern int JsNumberToDouble(IntPtr value, out double num);
        [DllImport(Lib)] static extern int JsGetAndClearException(out IntPtr error);
        [DllImport(Lib)] static extern int JsSetException(IntPtr error);
        IntPtr runtime, global, api, context;
        readonly List<GCHandle> scriptPins=new List<GCHandle>();
        readonly List<Native> callbacks = new List<Native>();
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        readonly FontBook fonts;
        public string Plain { get; private set; }
        public Engine(FontBook fontBook) {
            fonts = fontBook;
            try { Check(JsCreateRuntime(0, IntPtr.Zero, out runtime)); }
            catch(DllNotFoundException e) { throw MissingRuntime(e); }
            catch(EntryPointNotFoundException e) { throw MissingRuntime(e); }
            try {
                Check(JsCreateContext(runtime, out context));
                Hold(context);
                Check(JsSetCurrentContext(context)); Check(JsGetGlobalObject(out global));
                Register("measureNative", delegate(IntPtr a) { return Num(fonts.Width(Str(Arg(a,1)), Str(Arg(a,2)))); });
                // Web pages: links are made absolute by .NET's Uri (Chakra has no URL class).
                Register("resolveUrlNative", delegate(IntPtr a) { return JsString(new Uri(new Uri(Str(Arg(a,1))),Str(Arg(a,2))).AbsoluteUri); });
                // Character addresses hash with .NET (engine/text-address.js; UTF-8, a lone surrogate as U+FFFD, like Node).
                Register("sha256Native", delegate(IntPtr a) {
                    using(var sha=System.Security.Cryptography.SHA256.Create())
                        return JsString(BitConverter.ToString(sha.ComputeHash(new System.Text.UTF8Encoding(false,false).GetBytes(Str(Arg(a,1))))).Replace("-","").ToLowerInvariant());
                });
                Register("isLetter", delegate(IntPtr a) { double n; Check(JsNumberToDouble(Arg(a,1),out n)); return Num(char.IsLetter(char.ConvertFromUtf32((int)n),0) ? 1 : 0); });
                Register("clusterNative", delegate(IntPtr a) {
                    var words = new List<string>();
                    var e = StringInfo.GetTextElementEnumerator(Str(Arg(a,1)));
                    while(e.MoveNext()) words.Add((string)e.Current);
                    return JsString(json.Serialize(words));
                });
                Run("urtzi-engine.js", 1); Run("urtzi-chart.js",4); Run("word-pages.js", 2); Run("start-page.js",5); Run("urtzi-edit.js",6); Run("native-document.js", 3); Run("native-edit.js",7); Run("memory-board.js",8); Run("settings-page.js",9); Run("web-page.js",10); Run("reader-worker.js",11); Run("sheet-reader.js",12); Run("planner.js",13); Run("font-metrics.js",14); Run("file-kind.js",15); Run("hwpx-reader.js",16); Run("kin-preprocess.js",17); Run("side-panes.js",18); Run("doc-map.js",19); Run("inspect.js",20); Run("evidence-check.js",21); Run("text-address.js",22);
                api = Property(global, "nativeDocument");
            } catch(EntryPointNotFoundException e) { Dispose(); throw MissingRuntime(e); }
              catch { Dispose(); throw; }
        }
        static Exception MissingRuntime(Exception cause) {
            return new InvalidOperationException("이 Windows에서 Urtzi에 필요한 시스템 Chakra JSRT API를 찾을 수 없습니다. Windows 버전: "+Environment.OSVersion.Version,cause);
        }
        static IntPtr Arg(IntPtr a, int i) { return Marshal.ReadIntPtr(a, i*IntPtr.Size); }
        static IntPtr Num(double n) { IntPtr v; Check(JsDoubleToNumber(n, out v)); return v; }
        static string Str(IntPtr v) {
            IntPtr p; UIntPtr size; Check(JsStringToPointer(v, out p, out size));
            return Marshal.PtrToStringUni(p, checked((int)size.ToUInt64()));
        }
        static IntPtr JsString(string s) { IntPtr v; Check(JsPointerToString(s, (UIntPtr)s.Length, out v)); return v; }
        static void Check(int code) {
            if(code == 0) return;
            IntPtr err, str;
            if(JsGetAndClearException(out err)==0 && JsConvertValueToString(err,out str)==0)
                throw new InvalidOperationException(Str(str));
            throw new InvalidOperationException("Windows JS 오류 0x" + code.ToString("X"));
        }
        static IntPtr Key(string name) { IntPtr key; Check(JsGetPropertyIdFromName(name,out key)); return key; }
        static IntPtr Property(IntPtr obj, string name) { IntPtr v; Check(JsGetProperty(obj, Key(name),out v)); return v; }
        void Register(string name, Func<IntPtr,IntPtr> body) {
            Native fn = delegate(IntPtr callee, bool construct, IntPtr args, ushort count, IntPtr data) {
                try { return body(args); }
                catch(Exception e) { JsSetException(JsString(e.Message)); return IntPtr.Zero; }
            };
            callbacks.Add(fn);
            IntPtr value; Check(JsCreateFunction(fn,IntPtr.Zero,out value));
            Check(JsSetProperty(global,Key(name),value,true));
        }
        // A binary resource (the icon, the mascot pictures).
        public static Stream ResourceStream(string name) {
            var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
            if(stream==null) throw new FileNotFoundException("resource "+name);
            return stream;
        }
        public static string Resource(string name) {
            using(var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using(var reader = new StreamReader(stream)) return reader.ReadToEnd();
        }
        static void Hold(IntPtr value) { uint count; Check(JsAddRef(value,out count)); }
        static void Drop(IntPtr value) { uint count; Check(JsRelease(value,out count)); }
        void Run(string resource, uint id) {
            string script=Resource(resource);
            scriptPins.Add(GCHandle.Alloc(script,GCHandleType.Pinned));
            IntPtr result; Check(JsRunScript(script,(UIntPtr)id,resource,out result));
        }
        IntPtr Call(string name, params IntPtr[] values) { return CallOn(api,name,values); }
        IntPtr editApi, addressApi;
        // Character addresses (engine/text-address.js): a call name and JSON in, JSON out.
        public string Address(string name,string argsJson) {
            if(addressApi==IntPtr.Zero) { addressApi=Property(global,"UrtziAddress"); Hold(addressApi); }
            return Str(CallOn(addressApi,"call",JsString(name),JsString(argsJson)));
        }
        // Editor bridge (engine/native-edit.js). Strings, numbers and booleans in; a string out.
        public string Edit(string name, params object[] args) {
            if(editApi==IntPtr.Zero) editApi=Property(global,"nativeEdit");
            var values=new IntPtr[args.Length];
            for(int i=0;i<args.Length;i++) {
                if(args[i] is string) values[i]=JsString((string)args[i]);
                else if(args[i] is bool) values[i]=Num((bool)args[i] ? 1 : 0);
                else values[i]=Num(Convert.ToDouble(args[i],CultureInfo.InvariantCulture));
            }
            return Str(CallOn(editApi,name,values));
        }
        IntPtr CallOn(IntPtr target, string name, params IntPtr[] values) {
            var args = new IntPtr[values.Length+1]; args[0] = target;
            values.CopyTo(args,1);
            foreach(var v in values) Hold(v);
            try { IntPtr result; Check(JsCallFunction(Property(target,name), args,(ushort)args.Length,out result)); return result; }
            finally { foreach(var v in values) Drop(v); }
        }
        public readonly Dictionary<string,BitmapSource> Images=new Dictionary<string,BitmapSource>();
        public void Open(string html) {
            Plain=Str(Call("open",JsString(html)));Images.Clear();
            CaptureTables(html.IndexOf("<table",StringComparison.OrdinalIgnoreCase)>=0);
            LoadImages();
        }
        // Pictures embedded as data: URLs in the open page, decoded once (24 megapixels at most).
        void LoadImages() {
            var sources=json.Deserialize<Dictionary<string,string>>(Str(Call("imageSources")));
            long pixels=0;
            foreach(var pair in sources) {
                int comma=pair.Value.IndexOf(',');
                if(comma<0 || pair.Value.Length-comma>21333340 || pixels>=24000000) continue;
                try {
                    using(var stream=new MemoryStream(Convert.FromBase64String(pair.Value.Substring(comma+1)))) {
                        var bitmap=WordMedia.Picture(stream);
                        Images[pair.Key]=bitmap;pixels+=(long)bitmap.PixelWidth*bitmap.PixelHeight;
                    }
                } catch(FormatException) {} catch(IOException) {} catch(NotSupportedException) {}
                  catch(InvalidDataException) {} catch(ArgumentException) {} catch(System.Runtime.InteropServices.COMException) {}
            }
        }
        // Start screen from host data (recent files, current time); links use the urtzi: scheme.
        public void OpenStart(string json) { Plain=Str(Call("openStart",JsString(json))); Images.Clear(); CaptureTables(false); LoadImages(); }
        public void OpenSettings(string json) { Plain=Str(Call("openSettings",JsString(json))); Images.Clear(); CaptureTables(false); }
        // Research board from a memory log (engine/memory-board.js); helpers read and write log lines.
        public void OpenBoard(string log) { Plain=Str(Call("openBoard",JsString(log))); Images.Clear(); CaptureTables(false); }
        public string MemoryNote(string log,string id) { return Str(Call("memoryNote",JsString(log),JsString(id))); }
        public string MemoryEvent(string log,string eventJson) { return Str(Call("memoryEvent",JsString(log),JsString(eventJson))); }
        public void OpenSheet(string partsJson,string title) { Plain=Str(Call("openSheet",JsString(partsJson),JsString(title))); Images.Clear(); CaptureTables(false); }
        public void OpenPlan(string log,string optsJson) { Plain=Str(Call("openPlan",JsString(log),JsString(optsJson))); Images.Clear(); CaptureTables(false); }
        // engine/planner.js functions by name (log text in where items are needed); JSON out.
        public string PlanCall(string name,string argsJson) { return Str(Call("planCall",JsString(name),JsString(argsJson))); }
        public string PlanCandidates(string today) { return Str(Call("planCandidates",JsString(today))); }
        public string SheetCells(string sheet,string range) { return Str(Call("sheetCells",JsString(sheet ?? ""),JsString(range ?? ""))); }
        // Ranges hidden from AI in the open document ([[start,end],...] or ""): read by ReportCurrent,
        // SummaryRequest, ReadSummary and SheetCells; cleared by every open (HiddenRanges.cs).
        public void SetAiMask(string spansJson) { Call("setAiMask",JsString(spansJson ?? "")); }
        public string ReportCurrent(int sentences) { return Str(Call("reportCurrent",Num(sentences))); }
        public string ReportText(string plain,string headingsJson,int sentences) { return Str(Call("reportText",JsString(plain),JsString(headingsJson),Num(sentences))); }
        // A font file the person chose (engine/font-metrics.js): metrics JSON from the file's bytes,
        // the faces of a collection, and switching the measuring to it ("" = Windows' fonts).
        public string FileKind(string infoJson) { return Str(Call("fileKind",JsString(infoJson))); }
        // A Hangul HWPX document (engine/hwpx-reader.js): lays it out; returns the plain text. HwpxSkipped: what was not read.
        public void OpenHwpx(string partsJson,string title) { Plain=Str(Call("openHwpx",JsString(partsJson),JsString(title))); Images.Clear(); CaptureTables(true); }
        // Side panes (engine/side-panes.js): outline, topics, local cards; Tops: y of source offsets.
        public string SidePanes(string today) { return Str(Call("sidePanes",JsString(today))); }
        // F12 inspector (engine/inspect.js): boxes and line under a page point; outlines of a band.
        public string InspectAt(double x,double y) { return Str(Call("inspectAt",Num(x),Num(y))); }
        public string InspectFrame(double top,double height) { return Str(Call("inspectFrame",Num(top),Num(height))); }
        public string DocMap(string summaryJson) { return Str(Call("docMap",JsString(summaryJson ?? ""))); }
        public string Examples() { return Str(Call("examples")); }
        public string SummaryRequest(int budget) { return Str(Call("summaryRequest",Num(budget))); }
        public string ReadSummary(string answer) { return Str(Call("readSummary",JsString(answer))); }
        // Evidence check (engine/evidence-check.js): each sentence of an AI answer against plain (urtzi.evidence/1 JSON).
        public string EvidenceCheck(string answer,string plain) { return Str(Call("evidenceCheck",JsString(answer ?? ""),JsString(plain ?? ""))); }
        public string MemoryFor(string log,string file) { return Str(Call("memoryFor",JsString(log),JsString(file))); }
        public string Tops(string offsetsJson) { return Str(Call("tops",JsString(offsetsJson))); }
        public string HwpxSkipped() { return Str(Call("hwpxSkipped")); }
        public string FontLoad(string base64,int index) { return Str(Call("fontLoad",JsString(base64),Num(index))); }
        public string FontFaces(string base64) { return Str(Call("fontFaces",JsString(base64))); }
        public string FontUse(string metricsJson) { return Str(Call("fontUse",JsString(metricsJson ?? ""))); }
        public double FontWidth(string font,string text) { return double.Parse(Str(Call("fontWidth",JsString(font),JsString(text))),System.Globalization.CultureInfo.InvariantCulture); }
        public string WebRead(string html,string url,string scope) { return Str(Call("webRead",JsString(html),JsString(url),JsString(scope))); }
        public string MemorySearch(string log,string query,int limit) { return Str(Call("memorySearch",JsString(log),JsString(query),Num(limit))); }
        public string MemoryWithout(string log,string id) { return Str(Call("memoryWithout",JsString(log),JsString(id))); }
        public void OpenText(string text) { Plain = Str(Call("openText",JsString(text))); Images.Clear();CaptureTables(false); }
        public void OpenWord(List<WordSection> sections) {
            Plain=Str(Call("openWord",JsString(json.Serialize(sections))));
            CaptureTables(true);
            Images.Clear();
            foreach(var p in sections.SelectMany(s=>s.paragraphs)) {
                if(p.visuals!=null) CacheImages(p.visuals);
                if(p.cells!=null) foreach(var cell in p.cells) if(cell.visuals!=null) CacheImages(cell.visuals);
            }
        }
        void CacheImages(List<WordVisual> items) {foreach(var v in items) if(v.bitmap!=null) Images[v.key]=v.bitmap;}
        public void ScrollTable(int table,double x) { Call("scrollTable",Num(table),Num(x)); }
        public double Locate(int index,bool reveal) {double y;Check(JsNumberToDouble(Call("locate",Num(index),Num(reveal ? 1 : 0)),out y));return y;}
        // In-document link (#id, or a Chrome page's own address with #id): y of the target,
        // -1 when this document has no such id, -2 when the link points outside it.
        public double Anchor(string href) {double y;Check(JsNumberToDouble(Call("anchor",JsString(href ?? "")),out y));return y;}
        public Frame Layout(double width) { return json.Deserialize<Frame>(Str(Call("layout",Num(width)))); }
        AccessibleTable[] accessible=new AccessibleTable[0];
        void CaptureTables(bool present){accessible=present?json.Deserialize<AccessibleTable[]>(Str(Call("accessibleTables"))):new AccessibleTable[0];}
        public AccessibleTable[] Tables(){return accessible;}
        public Frame VisibleLayout(double width,double top,double height) {
            return json.Deserialize<Frame>(Str(Call("layout",Num(width),Num(top),Num(height))));
        }
        public Frame Viewport(double top,double height) {
            return json.Deserialize<Frame>(Str(Call("viewport",Num(top),Num(height))));
        }
        public Command Nearest(double x,double y) {
            return json.Deserialize<Command>(Str(Call("nearest",Num(x),Num(y))));
        }
        public int Step() { double n; Check(JsNumberToDouble(Call("step"),out n)); return (int)n; }
        public void Dispose() {
            if(runtime==IntPtr.Zero) return;
            if(context!=IntPtr.Zero) Drop(context);
            JsSetCurrentContext(IntPtr.Zero); JsDisposeRuntime(runtime); runtime=IntPtr.Zero;
            foreach(var pin in scriptPins) pin.Free();
        }
    }
    public class Frame { public double height {get;set;} public double from,to; public Command[] commands {get;set;} }
    public class Command {
        public string t, text, color, font, fill, stroke, pattern, href;
        public double x, y, x1, x2, w, h, sw, r, width, lineHeight;
        public int? offset;
        public string key;
        public string @ref, cap, join, baseline;
        public double cx,cy,a0,a1;
        public double[] svgClip,dash;
        public object[][] d;
        internal System.Windows.Media.Geometry shape;
        internal System.Windows.Media.Pen vectorPen;
        public int table;
        public double clipX,clipW,range,shift;
    }
}
