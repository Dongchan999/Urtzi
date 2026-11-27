using System;
using System.Text;
using System.IO;

namespace Urtzi {
    static class TextFile {
        static readonly Encoding Utf8=new UTF8Encoding(true,true);
        static readonly Encoding Korean=Encoding.GetEncoding(949,EncoderFallback.ExceptionFallback,DecoderFallback.ExceptionFallback);
        static readonly Encoding[] Marked={new UTF32Encoding(false,true,true),new UTF32Encoding(true,true,true),
            Utf8,new UnicodeEncoding(false,true,true),new UnicodeEncoding(true,true,true)};
        static string Decode(byte[] bytes,Encoding encoding,int skip,out string name) {
            name=encoding.CodePage==949 ? "CP949" : encoding.WebName.ToUpperInvariant();
            var text=encoding.GetString(bytes,skip,bytes.Length-skip);
            if(text.IndexOf('\0')>=0) throw new InvalidDataException("널 문자가 있는 파일입니다. 텍스트 파일의 인코딩을 확인해 주세요.");
            return text;
        }
        public static string Read(byte[] bytes,int codePage,out string name) {
            foreach(var encoding in Marked) {
                var mark=encoding.GetPreamble();
                if(bytes.Length<mark.Length || (codePage!=0 && codePage!=encoding.CodePage)) continue;
                int i=0; while(i<mark.Length && bytes[i]==mark[i]) i++;
                if(i==mark.Length) return Decode(bytes,encoding,i,out name);
            }
            if(codePage!=949) {
                try { return Decode(bytes,Utf8,0,out name); }
                catch(DecoderFallbackException) { if(codePage!=0) throw; }
            }
            return Decode(bytes,Korean,0,out name);
        }
    }
}

