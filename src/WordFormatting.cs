using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Urtzi {
    sealed class WordParagraph {
        public string text="", leader;
        public int heading, toc, tab=-1;
        public bool pageBefore;
        public List<int> breaks=new List<int>();
        public List<WordVisual> visuals;
        public List<WordCell> cells;
        public int table;
        public int[] grid;
    }
    sealed class WordSection {
        // Page measurements are in twentieths of a point.
        public int width=11906,height=16838,left=1440,right=1440,top=1440,bottom=1440;
        public string start="nextPage";
        public List<WordParagraph> paragraphs=new List<WordParagraph>();
    }
    sealed class WordFormatting {
        readonly XNamespace w;
        readonly Dictionary<string,XElement> styles=new Dictionary<string,XElement>();
        string defaultStyle;
        public WordFormatting(XNamespace ns,XElement root) {
            w=ns;
            if(root==null) return;
            foreach(var style in root.Elements(w+"style")) {
                string id=(string)style.Attribute(w+"styleId");
                if(id==null || (string)style.Attribute(w+"type")!="paragraph") continue;
                styles[id]=style;
                if((string)style.Attribute(w+"default")=="1") defaultStyle=id;
            }
        }
        string Val(XElement e) {return e==null ? null : (string)e.Attribute(w+"val");}
        int Number(XElement e,string key,int fallback) {
            int value;
            return e!=null && Int32.TryParse((string)e.Attribute(w+key),out value) ? value : fallback;
        }
        public void SetSection(WordSection section,XElement properties) {
            if(properties==null) return;
            var size=properties.Element(w+"pgSz"); var margin=properties.Element(w+"pgMar");
            section.width=Number(size,"w",section.width); section.height=Number(size,"h",section.height);
            string orientation=size==null ? null : (string)size.Attribute(w+"orient");
            if((orientation=="landscape" && section.width<section.height) ||
                (orientation=="portrait" && section.width>section.height)) {
                int oldWidth=section.width; section.width=section.height; section.height=oldWidth;
            }
            section.left=Number(margin,"left",section.left); section.right=Number(margin,"right",section.right);
            section.top=Number(margin,"top",section.top); section.bottom=Number(margin,"bottom",section.bottom);
            section.start=Val(properties.Element(w+"type")) ?? "nextPage";
        }
        static int Level(string name,string pattern) {
            var match=Regex.Match(name ?? "",pattern,RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
            return match.Success ? Int32.Parse(match.Groups[1].Value) : 0;
        }
        public void Apply(WordParagraph row,XElement direct) {
            string id=direct==null ? defaultStyle : Val(direct.Element(w+"pStyle")) ?? defaultStyle;
            var chain=new Stack<XElement>();
            var seen=new HashSet<string>();
            XElement style;
            while(id!=null && seen.Add(id) && styles.TryGetValue(id,out style)) {
                chain.Push(style); id=Val(style.Element(w+"basedOn"));
            }
            var stops=new SortedDictionary<int,string>();
            if(id!=null) ApplyName(row,id);
            foreach(var item in chain) {
                ApplyName(row,(string)item.Attribute(w+"styleId"));
                ApplyName(row,Val(item.Element(w+"name")));
                ApplyProperties(row,item.Element(w+"pPr"),stops);
            }
            ApplyProperties(row,direct,stops);
            if(stops.Count>0) {row.tab=stops.Last().Key; row.leader=stops.Last().Value;}
            else if(row.toc>0) row.leader="dot";
        }
        void ApplyName(WordParagraph row,string name) {
            int h=Level(name,@"^(?:heading|제목)\s*([1-9])$");
            int t=Level(name,@"^(?:toc|목차)\s*([1-9])$");
            if(h>0) row.heading=h;
            if(t>0) row.toc=t;
        }
        void ApplyProperties(WordParagraph row,XElement props,SortedDictionary<int,string> stops) {
            if(props==null) return;
            int outline=Number(props.Element(w+"outlineLvl"),"val",-1);
            if(outline>=0) row.heading=outline<=8 ? outline+1 : 0;
            var before=props.Element(w+"pageBreakBefore");
            if(before!=null) row.pageBefore=!new[]{"0","false","off"}.Contains(Val(before));
            var tabs=props.Element(w+"tabs");
            if(tabs==null) return;
            foreach(var tab in tabs.Elements(w+"tab")) {
                int pos=Number(tab,"pos",-1);
                if(pos<0) continue;
                if(Val(tab)=="right" || Val(tab)=="end") stops[pos]=(string)tab.Attribute(w+"leader") ?? "none";
                else stops.Remove(pos);
            }
        }
    }
}
