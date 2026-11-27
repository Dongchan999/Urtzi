using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Packaging;
using System.Linq;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;
using System.Xml;
using System.Xml.Linq;
using System.Windows.Forms.DataVisualization.Charting;
using System.Drawing;

namespace Urtzi {
    sealed class WordVisual {
        public string key,alt;
        public double width,height;
        public int at;
        [ScriptIgnore] public BitmapSource bitmap;
        public ChartData chart;
        public bool available {get{return bitmap!=null || chart!=null;}}
    }
    sealed class ChartData {
        public string type,title; public bool stacked; public string[] categories;
        public List<ChartSeries> series=new List<ChartSeries>();
    }
    sealed class ChartSeries { public string name,type; public double?[] values; }
    sealed class WordMedia {
        readonly Package package;
        readonly PackagePart main;
        readonly Dictionary<string,BitmapSource> cache=new Dictionary<string,BitmapSource>();
        long pixels;
        public int tables;
        public WordMedia(Package p,PackagePart m) {package=p;main=m;}
        static IEnumerable<XElement> Nodes(XElement x,string tag) {return x.Descendants().Where(e=>e.Name.LocalName==tag);}
        static XElement Child(XElement x,string tag) {return x.Elements().FirstOrDefault(e=>e.Name.LocalName==tag);}
        static string Val(XElement x,string tag) {var e=Child(x,tag);return e==null ? null : (string)e.Attribute("val");}
        static double Extent(XElement size,string dimension) {
            long value;
            return size!=null && Int64.TryParse((string)size.Attribute(dimension),out value) && value>0 ? Math.Min(10000,value/9525.0) : 0;
        }
        public WordVisual Load(XElement drawing,int at) {
            var size=Nodes(drawing,"extent").FirstOrDefault();
            var prop=Nodes(drawing,"docPr").FirstOrDefault();
            var chart=Nodes(drawing,"chart").FirstOrDefault();
            var target=chart ?? Nodes(drawing,"blip").FirstOrDefault();
            var visual=new WordVisual {at=at,width=Extent(size,"cx"),height=Extent(size,"cy"),
                alt=(prop==null ? null : (string)prop.Attribute("descr")) ?? (chart==null ? "그림" : "차트")};
            if(target==null) return visual;
            var id=target.Attributes().FirstOrDefault(a=>a.Name.LocalName==(chart==null ? "embed" : "id"));
            if(id==null || !main.RelationshipExists(id.Value)) return visual;
            var rel=main.GetRelationship(id.Value);
            if(rel.TargetMode!=TargetMode.Internal || !rel.RelationshipType.EndsWith(chart==null ? "/image" : "/chart",StringComparison.Ordinal)) return visual;
            var uri=PackUriHelper.ResolvePartUri(main.Uri,rel.TargetUri);
            if(!package.PartExists(uri)) return visual;
            visual.key=uri.ToString();
            if(!cache.TryGetValue(visual.key,out visual.bitmap)) {
                try {
                    if(pixels>=24000000) throw new InvalidDataException();
                    using(var stream=package.GetPart(uri).GetStream()) {
                        if(chart==null) visual.bitmap=Picture(stream);
                        else visual.bitmap=ChartImage(stream,visual.width,visual.height,out visual.chart);
                    }
                    if(visual.bitmap!=null)pixels+=(long)visual.bitmap.PixelWidth*visual.bitmap.PixelHeight;
                } catch(Exception e) {
                    if(e is OutOfMemoryException) throw;
                    visual.bitmap=null;
                }
                if(visual.chart==null)cache[visual.key]=visual.bitmap;
            }
            if(visual.bitmap!=null) {
                if(visual.width<=0) visual.width=visual.bitmap.PixelWidth;
                if(visual.height<=0) visual.height=visual.width*visual.bitmap.PixelHeight/visual.bitmap.PixelWidth;
            }
            if(visual.chart!=null){if(visual.width<=0)visual.width=560;if(visual.height<=0)visual.height=280;}
            return visual;
        }
        internal static BitmapSource Picture(Stream stream) {
            using(var bytes=new MemoryStream()) {
                var buffer=new byte[32768]; int n;
                while((n=stream.Read(buffer,0,buffer.Length))>0) {
                    if(bytes.Length+n>16000000) throw new InvalidDataException();
                    bytes.Write(buffer,0,n);
                }
                bytes.Position=0;
                var decoder=BitmapDecoder.Create(bytes,BitmapCreateOptions.DelayCreation,BitmapCacheOption.None);
                if(!(decoder is PngBitmapDecoder) && !(decoder is JpegBitmapDecoder)) throw new InvalidDataException();
                var header=decoder.Frames[0];
                if((long)header.PixelWidth*header.PixelHeight>32000000) throw new InvalidDataException();
                bytes.Position=0;
                var b=new BitmapImage(); b.BeginInit(); b.CacheOption=BitmapCacheOption.OnLoad; b.StreamSource=bytes;
                if(Math.Max(header.PixelWidth,header.PixelHeight)>1600) {
                    if(header.PixelWidth>=header.PixelHeight) b.DecodePixelWidth=1600; else b.DecodePixelHeight=1600;
                }
                b.EndInit(); b.Freeze(); return b;
            }
        }
        static Dictionary<int,string> Points(XElement parent) {
            var result=new Dictionary<int,string>();
            if(parent!=null) foreach(var p in Nodes(parent,"pt")) {
                int i;
                if(Int32.TryParse((string)p.Attribute("idx"),out i) && i>=0 && i<4096)
                    result[i]=(string)Child(p,"v") ?? "";
            }
            return result;
        }
        static ChartData ChartModel(XElement plot) {
            var data=new ChartData();var labels=new Dictionary<int,string>();int count=0;
            string axis=null;
            foreach(var g in plot.Elements().Where(e=>e.Name.LocalName.EndsWith("Chart"))) {
                bool bar=g.Name.LocalName=="barChart";var mode=Val(g,"grouping");
                var id=g.Elements().Where(e=>e.Name.LocalName=="axId").Select(e=>(string)e.Attribute("val")).LastOrDefault();
                if(axis!=null && axis!=id)return null;axis=id;
                if(!bar && g.Name.LocalName!="lineChart" || Val(g,"barDir")=="bar" || mode=="percentStacked" || !bar && mode=="stacked")return null;
                if(bar && mode=="stacked")data.stacked=true;
                foreach(var s in g.Elements().Where(e=>e.Name.LocalName=="ser")){
                    var vs=Points(Child(s,"val"));if(vs.Count==0 || data.series.Count>=64)return null;
                    var cats=Points(Child(s,"cat"));foreach(var p in cats)labels[p.Key]=p.Value;
                    var values=new double?[vs.Keys.Max()+1];
                    foreach(var p in vs){double v;if(Double.TryParse(p.Value,NumberStyles.Float,CultureInfo.InvariantCulture,out v) && Math.Abs(v)<=1e100)values[p.Key]=v;}
                    count=Math.Max(count,values.Length);var tx=Child(s,"tx");
                    data.series.Add(new ChartSeries{type=bar?"bar":"line",values=values,name=(tx==null?null:Nodes(tx,"v").Select(e=>e.Value).FirstOrDefault()) ?? "계열 "+(data.series.Count+1)});
                }
            }
            if(count==0)return null;
            data.categories=Enumerable.Range(0,count).Select(i=>labels.ContainsKey(i)?labels[i]:(i+1).ToString()).ToArray();
            foreach(var s in data.series)Array.Resize(ref s.values,count);
            data.type=data.series.All(s=>s.type=="line")?"line":data.series.Any(s=>s.type=="line")?"barLine":data.stacked?"stackedBar":"bar";
            return data;
        }
        static BitmapSource ChartImage(Stream stream,double width,double height,out ChartData model) {
            XElement root;
            using(var xml=XmlReader.Create(stream,new XmlReaderSettings{XmlResolver=null,DtdProcessing=DtdProcessing.Prohibit,MaxCharactersInDocument=4000000}))
                root=XElement.Load(xml);
            var plot=Nodes(root,"plotArea").First();
            model=ChartModel(plot);
            if(model!=null){
                var heading=Nodes(root,"title").FirstOrDefault();
                if(heading!=null)model.title=String.Concat(Nodes(heading,"t").Select(t=>t.Value));
                return null;
            }
            int cw=800,ch=420;
            if(width>0 && height>0) {
                double scale=Math.Min(1.5,1200/Math.Max(width,height));
                cw=(int)Math.Max(160,width*scale); ch=(int)Math.Max(120,height*scale);
            }
            using(var labelFont=new Font("Malgun Gothic",11))
            using(var chart=new Chart {Width=cw,Height=ch,BackColor=Color.White}) {
                var area=chart.ChartAreas.Add("plot");
                area.AxisX.MajorGrid.Enabled=false; area.AxisY.MajorGrid.LineColor=Color.Gainsboro;
                area.AxisX.LabelStyle.Font=area.AxisY.LabelStyle.Font=labelFont;
                var legend=chart.Legends.Add("legend"); legend.Docking=Docking.Top; legend.Font=labelFont;
                var title=Nodes(root,"title").FirstOrDefault();
                if(title!=null) chart.Titles.Add(String.Concat(Nodes(title,"t").Select(t=>t.Value)));
                string firstAxis=null;
                foreach(var group in plot.Elements().Where(g=>g.Name.LocalName.EndsWith("Chart",StringComparison.Ordinal))) {
                    string type=group.Name.LocalName, mode=Val(group,"grouping");
                    bool bar=type=="barChart",horizontal=Val(group,"barDir")=="bar", stacked=mode=="stacked", pct=mode=="percentStacked";
                    if(!bar && type!="lineChart") throw new InvalidDataException();
                    if(!bar && (stacked || pct)) throw new InvalidDataException();
                    var kind=!bar ? SeriesChartType.Line : horizontal ?
                        (pct ? SeriesChartType.StackedBar100 : stacked ? SeriesChartType.StackedBar : SeriesChartType.Bar) :
                        (pct ? SeriesChartType.StackedColumn100 : stacked ? SeriesChartType.StackedColumn : SeriesChartType.Column);
                    string axis=group.Elements().Where(e=>e.Name.LocalName=="axId").Select(e=>(string)e.Attribute("val")).LastOrDefault();
                    if(firstAxis==null) firstAxis=axis;
                    foreach(var series in group.Elements().Where(e=>e.Name.LocalName=="ser")) {
                        if(chart.Series.Count>=64) throw new InvalidDataException();
                        var values=Points(Child(series,"val")); if(values.Count==0) throw new InvalidDataException();
                        var cats=Points(Child(series,"cat")); var tx=Child(series,"tx");
                        var s=chart.Series.Add("s"+(chart.Series.Count+1)); s.ChartType=kind;
                        s.LegendText=tx==null ? "계열 "+chart.Series.Count : (Nodes(tx,"v").Select(v=>v.Value).FirstOrDefault() ?? s.Name);
                        s.YAxisType=axis!=firstAxis ? AxisType.Secondary : AxisType.Primary;
                        var sp=Child(series,"spPr"); string rgb=sp==null ? null : (string)Nodes(sp,"srgbClr").Select(c=>c.Attribute("val")).FirstOrDefault();
                        int color; if(rgb!=null && rgb.Length==6 && Int32.TryParse(rgb,NumberStyles.HexNumber,CultureInfo.InvariantCulture,out color))
                            s.Color=Color.FromArgb(255,Color.FromArgb(color));
                        if(!bar) s.BorderWidth=3;
                        int last=values.Keys.Max();
                        for(int i=0;i<=last;i++) {
                            string v,cat; double value=0;
                            bool ok=values.TryGetValue(i,out v) && Double.TryParse(v,NumberStyles.Float,CultureInfo.InvariantCulture,out value) &&
                                !Double.IsNaN(value) && !Double.IsInfinity(value);
                            var point=new DataPoint(i+1,ok ? value : 0){IsEmpty=!ok};
                            if(cats.TryGetValue(i,out cat)) point.AxisLabel=cat;
                            s.Points.Add(point);
                        }
                    }
                }
                if(chart.Series.Count==0) throw new InvalidDataException();
                using(var png=new MemoryStream()) {chart.SaveImage(png,ChartImageFormat.Png);png.Position=0;return Picture(png);}
            }
        }
    }
}
