using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace Urtzi {
    // A font file the person chose (.ttf, .otf, .ttc). The engine measures with that file's
    // own widths (engine/font-metrics.js) and the window draws with it, so the command line,
    // Claude Desktop (--font) and the app lay text out the same way. Default: Windows' fonts.
    sealed partial class Reader {
        // Self-test hook: returns a font file path instead of the file dialog (null = cancelled).
        internal Func<string> PickFontFile;
        internal string FontProblem;
        const long MaxFontBytes=64L*1024*1024;
        static readonly JavaScriptSerializer FontJson=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
        static string FontCacheFolder {get{return Path.Combine(HistoryFolder,"fonts");}}

        static string Sha256(byte[] bytes) { using(var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant(); }
        static byte[] FontBytes(string file) {
            var info=new FileInfo(file);
            if(!info.Exists) throw new FileNotFoundException("글꼴 파일이 없습니다: "+file);
            if(info.Length>MaxFontBytes) throw new InvalidDataException("글꼴 파일이 64MB보다 큽니다.");
            return File.ReadAllBytes(file);
        }
        // Metrics JSON for one face, from the cache (by the file's SHA-256) or parsed by the engine.
        string FontMetrics(string file,int index) {
            byte[] bytes=FontBytes(file);
            string cache=Path.Combine(FontCacheFolder,Sha256(bytes)+"-"+index+".json");
            try { if(File.Exists(cache)) return File.ReadAllText(cache,Encoding.UTF8); } catch(IOException) {}
            string json=engine.FontLoad(Convert.ToBase64String(bytes),index);
            try { Directory.CreateDirectory(FontCacheFolder); File.WriteAllText(cache,json,new UTF8Encoding(false)); } catch(IOException) {}
            return json;
        }
        // Applies the settings' font to this window's engine and drawing; returns the family or null.
        internal string ApplyFont() {
            var s=LoadSettings();
            FontProblem=null;
            if(!String.IsNullOrEmpty(s.font)) {
                try {
                    string json=FontMetrics(s.font,s.fontIndex);
                    var m=(Dictionary<string,object>)FontJson.DeserializeObject(json);
                    if(fonts.UseFile(s.font,(string)m["family"],m.ContainsKey("winFamily") ? (string)m["winFamily"] : null)) {
                        engine.FontUse(json);
                        return (string)m["family"];
                    }
                    FontProblem="Windows가 이 글꼴 파일의 글꼴("+(string)m["family"]+")을 그리지 못해 기본 글꼴을 씁니다.";
                } catch(Exception e) { FontProblem="글꼴 파일을 쓸 수 없어 기본 글꼴을 씁니다: "+e.Message; }
            }
            fonts.UseFile(null,null,null); engine.FontUse("");
            return null;
        }
        internal double EngineWidth(string font,string text) { return engine.FontWidth(font,text); }
        // For the settings page: what is chosen, its faces, and how much of Korean it covers.
        Dictionary<string,object> FontInfo(UrtziSettingsData s) {
            if(String.IsNullOrEmpty(s.font)) return null;
            var info=new Dictionary<string,object>{{"file",s.font},{"name",Path.GetFileName(s.font)},{"index",s.fontIndex},{"problem",FontProblem}};
            try {
                var m=(Dictionary<string,object>)FontJson.DeserializeObject(FontMetrics(s.font,s.fontIndex));
                info["family"]=m["family"]; info["subfamily"]=m["subfamily"]; info["faces"]=m["faces"]; info["mapped"]=m["mapped"];
                if(Convert.ToInt32(m["faces"])>1) info["faceList"]=FontJson.DeserializeObject(engine.FontFaces(Convert.ToBase64String(FontBytes(s.font))));
            } catch(Exception e) { info["problem"]=e.Message; }
            return info;
        }
        // settings links: font-pick, font-face?i=, font-reset. Returns the status line.
        string FontAction(string action,Dictionary<string,string> args,UrtziSettingsData s) {
            if(action=="font-reset") { s.font=null; s.fontIndex=0; SaveSettings(s); ApplyFont(); return "기본 글꼴(Windows 글꼴)로 돌아갔습니다."; }
            if(action=="font-face") {
                string v; int i;
                if(String.IsNullOrEmpty(s.font) || !args.TryGetValue("i",out v) || !Int32.TryParse(v,out i) || i<0 || i>999) return "글꼴 번호가 올바르지 않습니다.";
                s.fontIndex=i; SaveSettings(s);
                string family=ApplyFont();
                return family!=null ? family+"로 바꿨습니다." : FontProblem;
            }
            // font-pick
            string file=PickFontFile!=null ? PickFontFile() : null;
            if(PickFontFile==null) {
                var dialog=new OpenFileDialog {Title="글꼴 파일 고르기",Filter="글꼴 파일 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|모든 파일 (*.*)|*.*",CheckFileExists=true};
                if(dialog.ShowDialog(this)==true) file=dialog.FileName;
            }
            if(String.IsNullOrEmpty(file)) return null;
            file=Path.GetFullPath(file);
            // A collection: prefer the Korean face (Noto Sans CJK's KR, Source Han's K …).
            int index=0;
            try {
                var list=((object[])FontJson.DeserializeObject(engine.FontFaces(Convert.ToBase64String(FontBytes(file))))).Cast<Dictionary<string,object>>().ToList();
                var kr=list.FirstOrDefault(f=>System.Text.RegularExpressions.Regex.IsMatch((string)f["family"]," (KR|K)$|Korean|고딕|명조"));
                if(kr!=null) index=Convert.ToInt32(kr["index"]);
            } catch(Exception e) { return "이 파일은 글꼴로 쓸 수 없습니다: "+e.Message; }
            string old=s.font; int oldIndex=s.fontIndex;
            s.font=file; s.fontIndex=index; SaveSettings(s);
            string used=ApplyFont();
            if(used==null) { string problem=FontProblem; s.font=old; s.fontIndex=oldIndex; SaveSettings(s); ApplyFont(); return problem; }
            return used+" 글꼴로 측정하고 그립니다. Claude Desktop에도 같은 글꼴을 쓰려면 ‘다시 연결’을 누르세요.";
        }
    }
}
