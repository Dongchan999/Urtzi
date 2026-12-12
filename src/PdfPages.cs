using System;

namespace Urtzi {
    // Where each PDF page starts in the text view. The Windows PDF filter gives one text chunk per
    // page (an empty one for a page without text); PdfText writes a form feed between chunks, and
    // here each form feed becomes a line break, so offsets stay the same and the text view keeps
    // one line break between pages. The two views use this to show the same page (ReadingTools.cs).
    sealed class PdfPages {
        public string Text {get; private set;}
        int[] starts;
        int count;
        // From the worker's text: line ends as the engine keeps them (\r\n → \n), form feeds as page breaks.
        public static PdfPages From(string raw) {
            string text=(raw ?? "").Replace("\r\n","\n").Replace('\r','\n');
            int breaks=0;
            foreach(char c in text) if(c=='\f') breaks++;
            var starts=new int[breaks+1]; int page=1;
            for(int i=0;i<text.Length;i++) if(text[i]=='\f') starts[page++]=i+1;
            return new PdfPages {Text=text.Replace('\f','\n'),starts=starts,count=starts.Length};
        }
        // The page count the filter's breaks give.
        public int Count {get{return count;}}
        public int Start(int page) {return starts[Math.Max(0,Math.Min(starts.Length-1,page))];}
        // Where each page starts, as the filter's breaks give them (the AI connection reports pages with it).
        public int[] Starts {get{return (int[])starts.Clone();}}
        // When the original pages say the PDF has another number of pages than the breaks found,
        // the breaks are not trusted and pages are spread evenly over the text.
        public bool Exact {get{return count==starts.Length;}}
        public void UsePageCount(int pages) {if(pages>0) count=pages;}
        // The page holding a text offset, and how far into that page (0..1) it is.
        public int PageAt(int offset,out double within) {
            offset=Math.Max(0,Math.Min(Text.Length,offset));
            if(!Exact) {
                double place=Text.Length==0 ? 0 : (double)offset/Text.Length*count;
                int p=Math.Max(0,Math.Min(count-1,(int)Math.Floor(place)));
                within=Math.Max(0,Math.Min(1,place-p)); return p;
            }
            int lo=0,hi=starts.Length-1;
            while(lo<hi) {int mid=(lo+hi+1)/2; if(starts[mid]<=offset) lo=mid; else hi=mid-1;}
            int end=lo+1<starts.Length ? starts[lo+1]-1 : Text.Length;
            int length=Math.Max(0,end-starts[lo]);
            within=length==0 ? 0 : Math.Max(0,Math.Min(1,(double)(offset-starts[lo])/length));
            return lo;
        }
        // The text offset of a place on a page (0 = its first character).
        public int OffsetAt(int page,double within) {
            page=Math.Max(0,Math.Min(count-1,page));
            within=Double.IsNaN(within) ? 0 : Math.Max(0,Math.Min(1,within));
            if(!Exact) return Math.Min(Text.Length,(int)Math.Round((page+within)/count*Text.Length));
            int start=starts[page],end=page+1<starts.Length ? starts[page+1]-1 : Text.Length;
            return start+(int)Math.Round(Math.Max(0,end-start)*within);
        }
    }
}
