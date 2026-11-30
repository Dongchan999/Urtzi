using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Media;

namespace Urtzi {
    sealed class FontBook {
        static readonly CultureInfo Korean = CultureInfo.GetCultureInfo("ko-KR");
        static readonly Regex FontPattern = new Regex(@"^(italic )?(\S+) ([\d.]+)px (.+)$");
        readonly Dictionary<string,Typeface> faces = new Dictionary<string,Typeface>();
        readonly Dictionary<string,double> sizes = new Dictionary<string,double>();
        readonly Dictionary<string,Brush> colors = new Dictionary<string,Brush>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,FormattedText> runs = new Dictionary<string,FormattedText>();
        // A font file the person chose: draws everything but monospace text (the engine measures
        // with the same file's widths, engine/font-metrics.js). null = Windows' fonts.
        FontFamily custom;
        internal string CustomFamily {get{return custom==null ? null : custom.Source;}}
        // Returns false when WPF cannot find that family in the file.
        public bool UseFile(string file,string family,string altFamily) {
            faces.Clear(); sizes.Clear(); runs.Clear(); custom=null;
            if(file==null) return true;
            var folder=new Uri(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(file)).TrimEnd('\\')+"\\");
            foreach(var name in new[]{family,altFamily}) {
                if(String.IsNullOrEmpty(name)) continue;
                var ff=new FontFamily(folder,"./"+System.IO.Path.GetFileName(file)+"#"+name);
                GlyphTypeface glyphs;
                if(new Typeface(ff,FontStyles.Normal,FontWeights.Normal,FontStretches.Normal).TryGetGlyphTypeface(out glyphs)) { custom=ff; return true; }
            }
            return false;
        }
        static bool Monospace(string families) { return Regex.IsMatch(families,@"(^|[\s,'""])(monospace|ui-monospace|consolas|courier( new)?|d2coding)(['"",]|\s*$)",RegexOptions.IgnoreCase); }
        static string Family(string raw) {
            string name = raw.Split(',')[0].Trim().Trim('\'','"');
            switch(name.ToLowerInvariant()) {
                case "system-ui": case "sans-serif": return "Malgun Gothic";
                case "serif": case "ui-serif": return "Batang";
                case "monospace": case "ui-monospace": return "Consolas";
                default: return name;
            }
        }
        public Brush Color(string value) {
            if(String.IsNullOrEmpty(value)) return null;
            Brush b; if(colors.TryGetValue(value,out b)) return b;
            try {
                if(value.StartsWith("rgba(",StringComparison.OrdinalIgnoreCase)) {
                    var a=value.Substring(5,value.Length-6).Split(',');
                    b=new SolidColorBrush(System.Windows.Media.Color.FromArgb((byte)(255*double.Parse(a[3],CultureInfo.InvariantCulture)),byte.Parse(a[0]),byte.Parse(a[1]),byte.Parse(a[2])));
                } else b=(Brush)new BrushConverter().ConvertFromInvariantString(value);
            } catch { b=null; }   // a color Windows cannot read paints nothing (text falls back to black in Run)
            if(b!=null && b.CanFreeze) b.Freeze(); colors[value]=b; return b;
        }
        public FormattedText Run(string font,string text,string color) {
            string key=font+"\0"+color+"\0"+text;
            FormattedText ft; if(runs.TryGetValue(key,out ft)) return ft;
            Typeface face;
            if(!faces.TryGetValue(font,out face)) {
                var m=FontPattern.Match(font);
                double size=m.Success ? double.Parse(m.Groups[3].Value,CultureInfo.InvariantCulture) : 16;
                int w; if(!m.Success || !int.TryParse(m.Groups[2].Value,out w)) w=400;
                var family=custom!=null && !(m.Success && Monospace(m.Groups[4].Value)) ? custom : new FontFamily(m.Success ? Family(m.Groups[4].Value) : "Malgun Gothic");
                face=new Typeface(family,
                    m.Groups[1].Success ? FontStyles.Italic : FontStyles.Normal,
                    FontWeight.FromOpenTypeWeight(Math.Max(1,Math.Min(999,w))),FontStretches.Normal);
                faces[font]=face; sizes[font]=Math.Max(0.1,Math.Min(4096,size));
            }
            ft = new FormattedText(text,Korean,FlowDirection.LeftToRight,face,sizes[font],Color(color) ?? Brushes.Black,1.0);
            if(runs.Count>=8192) runs.Clear();
            runs[key]=ft; return ft;
        }
        public double Width(string font,string text) { return text.Length==0 ? 0 : Run(font,text,"#000").WidthIncludingTrailingWhitespace; }
        public double Prefix(Command cmd,int length) {
            if(length<=0) return 0;
            if(length>=cmd.text.Length) return cmd.width;
            return Math.Min(cmd.width,Width(cmd.font,cmd.text.Substring(0,length)));
        }
        public int Nearest(Command cmd,double dx) {
            if(dx<=0) return 0;
            if(dx>=cmd.width) return cmd.text.Length;
            int[] edges=StringInfo.ParseCombiningCharacters(cmd.text);
            int lo=0,hi=edges.Length;
            while(lo<hi) {
                int mid=(lo+hi)/2, start=edges[mid], end=mid+1<edges.Length ? edges[mid+1] : cmd.text.Length;
                if(dx < (Prefix(cmd,start)+Prefix(cmd,end))/2) hi=mid; else lo=mid+1;
            }
            return lo==edges.Length ? cmd.text.Length : edges[lo];
        }
    }
}
