using System;
using System.Collections.Generic;
using System.Globalization;
using System.Xml.Linq;

namespace Urtzi {
    sealed class WordCell {
        public string text,fill,align,merge;
        public int span;
        public List<WordVisual> visuals;
        public WordEdge[] edges;
    }
    sealed class WordEdge {
        public double size;
        public string color;
        public static WordEdge Read(XElement e,XNamespace w) {
            var edge=new WordEdge {size=0.7,color="#a9b5b8"};
            if(e==null) return edge;
            string kind=(string)e.Attribute(w+"val");
            if(kind=="nil" || kind=="none") edge.size=0;
            else edge.size=Math.Max(0.5,Math.Min(8,((int?)e.Attribute(w+"sz") ?? 4)/6.0));
            edge.color=Color((string)e.Attribute(w+"color")) ?? edge.color;
            return edge;
        }
        public static string Color(string value) {
            int ignored;
            return value!=null && value.Length==6 && Int32.TryParse(value,NumberStyles.HexNumber,CultureInfo.InvariantCulture,out ignored) ? "#"+value : null;
        }
    }
}
