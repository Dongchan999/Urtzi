using System;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Media;

namespace Urtzi {
    static class VectorDrawing {
        static Point PointAt(object[] p,int i) {
            return new Point(Convert.ToDouble(p[i],CultureInfo.InvariantCulture),Convert.ToDouble(p[i+1],CultureInfo.InvariantCulture));
        }
        static void Path(StreamGeometryContext g,Command c) {
            var d=c.d;
            if(d==null) return;
            int i=0; Point start=new Point();
            while(i<d.Length) {
                if((string)d[i][0]=="M") start=PointAt(d[i++],1);
                int end=i;
                while(end<d.Length && (string)d[end][0]!="M" && (string)d[end][0]!="Z") end++;
                bool closed=end<d.Length && (string)d[end][0]=="Z";
                g.BeginFigure(start,c.fill!=null,closed);
                while(i<end) {
                    var p=d[i++];
                    switch((string)p[0]) {
                        case "L":g.LineTo(PointAt(p,1),true,false);break;
                        case "Q":g.QuadraticBezierTo(PointAt(p,1),PointAt(p,3),true,false);break;
                        case "C":g.BezierTo(PointAt(p,1),PointAt(p,3),PointAt(p,5),true,false);break;
                    }
                }
                if(closed) i++;
            }
        }
        static Point CirclePoint(Command c,double angle) {
            return new Point(c.cx+c.r*Math.Cos(angle),c.cy+c.r*Math.Sin(angle));
        }
        static void Arc(StreamGeometryContext g,Command c) {
            double sweep=c.a1-c.a0;
            if(c.r<=0 || sweep==0) return;
            var direction=sweep>0 ? SweepDirection.Clockwise : SweepDirection.Counterclockwise;
            var size=new Size(c.r,c.r);
            bool full=Math.Abs(sweep)>=2*Math.PI;
            var start=CirclePoint(c,c.a0);
            bool sector=!full && c.fill!=null;
            g.BeginFigure(sector ? new Point(c.cx,c.cy) : start,c.fill!=null,full || sector);
            if(sector) g.LineTo(start,true,false);
            if(full) {
                g.ArcTo(CirclePoint(c,c.a0+Math.Sign(sweep)*Math.PI),size,0,false,direction,true,false);
                g.ArcTo(start,size,0,false,direction,true,false);
            } else g.ArcTo(CirclePoint(c,c.a1),size,0,Math.Abs(sweep)>Math.PI,direction,true,false);
        }
        public static void Draw(DrawingContext dc,Command c,FontBook fonts) {
            if(c.shape==null) {
                var geometry=new StreamGeometry {FillRule=FillRule.Nonzero};
                using(var g=geometry.Open()) { if(c.t=="arc") Arc(g,c); else Path(g,c); }
                geometry.Freeze();c.shape=geometry;
                if(c.stroke!=null && c.sw>0) {
                    var cap=c.cap=="round" ? PenLineCap.Round : c.cap=="square" ? PenLineCap.Square : PenLineCap.Flat;
                    var pen=new Pen(fonts.Color(c.stroke),c.sw) {StartLineCap=cap,EndLineCap=cap,DashCap=cap,MiterLimit=4,
                        LineJoin=c.join=="round"?PenLineJoin.Round:c.join=="bevel"?PenLineJoin.Bevel:PenLineJoin.Miter};
                    if(c.dash!=null && c.dash.Length>0) pen.DashStyle=new DashStyle(c.dash.Select(x=>x/c.sw),0);
                    pen.Freeze();c.vectorPen=pen;
                }
            }
            dc.DrawGeometry(fonts.Color(c.fill),c.vectorPen,c.shape);
        }
    }
}
