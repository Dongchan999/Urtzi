using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using Windows.Data.Pdf;
using Windows.Storage.Streams;
using Windows.Foundation;

namespace Urtzi {
    sealed class PdfSheet {
        public int Page, Count;
        public double Width;
        public BitmapSource Image;
        [DllImport("shcore.dll",CharSet=CharSet.Unicode,ExactSpelling=true,PreserveSig=false)]
        static extern void CreateRandomAccessStreamOnFile(string path,uint mode,ref Guid iid,[MarshalAs(UnmanagedType.IUnknown)] out object stream);
        static void Wait(IAsyncInfo op) {
            while(op.Status==AsyncStatus.Started) Thread.Sleep(8);
        }
        static T Result<T>(IAsyncOperation<T> op) {
            Wait(op); try {return op.GetResults();} finally {op.Close();}
        }
        // Only the child calls the Windows PDF parser. The reader receives one bounded JPEG.
        public static string Render(string path,int index) {
            var iid=typeof(IRandomAccessStream).GUID; object raw;
            CreateRandomAccessStreamOnFile(Path.GetFullPath(path),0,ref iid,out raw);
            using(var input=(IRandomAccessStream)raw) {
                var doc=Result(PdfDocument.LoadFromStreamAsync(input));
                if(doc.PageCount==0) throw new InvalidDataException("표시할 PDF 쪽이 없습니다.");
                uint n=Math.Min((uint)Math.Max(0,index),doc.PageCount-1);
                using(var page=doc.GetPage(n))
                using(var output=new InMemoryRandomAccessStream()) {
                    double w=page.Size.Width,h=page.Size.Height;
                    double scale=Math.Min(2,2100/Math.Max(w,h));
                    var options=new PdfPageRenderOptions {DestinationWidth=(uint)Math.Max(1,w*scale),DestinationHeight=(uint)Math.Max(1,h*scale),BitmapEncoderId=Windows.Graphics.Imaging.BitmapEncoder.JpegEncoderId};
                    var action=page.RenderToStreamAsync(output,options);
                    Wait(action);try {action.GetResults();}finally{action.Close();}
                    if(output.Size>2800000) throw new InvalidDataException("PDF 쪽 이미지가 읽기 한도를 넘었습니다.");
                    output.Seek(0);
                    using(var src=new DataReader(output)) {
                        uint size=(uint)output.Size;
                        var load=src.LoadAsync(size);Wait(load);try {if(load.GetResults()!=size) throw new EndOfStreamException();} finally {load.Close();}
                        var bytes=new byte[size];src.ReadBytes(bytes);
                        return String.Format(CultureInfo.InvariantCulture,"{0} {1} {2:R}\n",n,doc.PageCount,w)+Convert.ToBase64String(bytes);
                    }
                }
            }
        }
        public static PdfSheet Read(string path,int page,CancellationToken token) {
            var info=new ProcessStartInfo(Assembly.GetExecutingAssembly().Location,
                "--page "+page.ToString(CultureInfo.InvariantCulture)+" \""+Path.GetFullPath(path)+"\"");
            var data=PdfWorker.Run(info,30000,token,true);
            int newline=data.IndexOf('\n'); var head=data.Substring(0,newline).Split(' ');
            using(var stream=new MemoryStream(Convert.FromBase64String(data.Substring(newline+1)))) {
                var b=new BitmapImage();b.BeginInit();b.CacheOption=BitmapCacheOption.OnLoad;b.StreamSource=stream;b.EndInit();b.Freeze();
                return new PdfSheet {Page=Int32.Parse(head[0]),Count=Int32.Parse(head[1]),Width=Double.Parse(head[2],CultureInfo.InvariantCulture),Image=b};
            }
        }
    }
}
