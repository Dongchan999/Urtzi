using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Web.Script.Serialization;

namespace Urtzi {
    // An Excel workbook (.xlsx) is a zip of XML parts. The app only unzips the parts under
    // xl/ and hands them to engine/sheet-reader.js, the same parser the command line uses.
    static class SheetFile {
        const long MaxUnpacked=200L*1024*1024;
        public static string Parts(string path) {
            string json=PartsJson(path,"xl/");
            if(!json.Contains("\"xl/workbook.xml\"")) throw new InvalidDataException("Excel 통합 문서(.xlsx)가 아닙니다.");
            return json;
        }
        // The XML parts whose names start with prefix, as JSON text (also for Urtzi.exe --mcp).
        public static string PartsJson(string path,string prefix) {
            var parts=new Dictionary<string,string>(); long total=0;
            using(var zip=ZipFile.OpenRead(path)) {
                foreach(var entry in zip.Entries) {
                    string name=entry.FullName.Replace('\\','/');
                    if(!name.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)) continue;
                    if(!name.EndsWith(".xml",StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".rels",StringComparison.OrdinalIgnoreCase) &&
                       !name.EndsWith(".hpf",StringComparison.OrdinalIgnoreCase) && name!="mimetype") continue;   // .hpf, mimetype: Hangul HWPX packages
                    total+=entry.Length;
                    if(total>MaxUnpacked) throw new InvalidDataException("통합 문서를 풀면 200MB가 넘습니다.");
                    using(var reader=new StreamReader(entry.Open(),new UTF8Encoding(false),true)) parts[name]=reader.ReadToEnd();
                }
            }
            return new JavaScriptSerializer {MaxJsonLength=int.MaxValue}.Serialize(parts);
        }
    }
}
