using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Urtzi {
    // The reading text of a file as it was before the editor first saved over it, so that
    // character addresses and memory evidence made against that text follow it through the
    // edits (engine/text-address.js follow with oldPlain: a diff maps old offsets to new ones,
    // instead of guessing from the quoted words). Without it an address made before an edit
    // finds its text only when the words are still there word for word.
    // One file per version in %LOCALAPPDATA%\Urtzi\Reading\edit-versions, named by the first
    // 16 hex digits of the SHA-256 of the file's bytes (the document part of an address); the
    // newest 30 are kept. Like reading positions, they stay on this PC.
    static class EditVersions {
        internal const int Keep=30;
        internal const int MaxChars=4000000;
        internal static string Folder {get{return Path.Combine(Reader.HistoryFolder,"edit-versions");}}

        internal static string Doc(byte[] bytes) {
            using(var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").Substring(0,16).ToLowerInvariant();
        }
        static string FileFor(string doc) {
            if(doc==null || doc.Length<16) return null;
            doc=doc.Substring(0,16).ToLowerInvariant();
            foreach(char c in doc) if(!Uri.IsHexDigit(c)) return null;
            return Path.Combine(Folder,doc+".json");
        }
        // Remembers plain as the reading text of these bytes (the file at path). False when the
        // text is too long or the folder cannot be written; editing goes on either way.
        internal static bool Remember(byte[] bytes,string path,string plain) {
            if(bytes==null || plain==null || plain.Length>MaxChars) return false;
            try {
                Directory.CreateDirectory(Folder);
                string file=FileFor(Doc(bytes));
                if(File.Exists(file)) { File.SetLastWriteTimeUtc(file,DateTime.UtcNow); return true; }
                string json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue}.Serialize(new Dictionary<string,object> {{"path",path},{"plain",plain}});
                string temp=file+"."+Guid.NewGuid().ToString("N").Substring(0,8)+".tmp";
                try {
                    File.WriteAllText(temp,json,new UTF8Encoding(false));
                    if(!File.Exists(file)) File.Move(temp,file);   // another Urtzi window may have kept the same version
                } finally { if(File.Exists(temp)) File.Delete(temp); }
                Prune();
                return true;
            } catch(IOException) { return false; } catch(UnauthorizedAccessException) { return false; }
        }
        static void Prune() {
            foreach(var f in new DirectoryInfo(Folder).GetFiles("*.json").OrderByDescending(x=>x.LastWriteTimeUtc).Skip(Keep))
                try { f.Delete(); } catch(IOException) {} catch(UnauthorizedAccessException) {}
        }
        // The kept text for a document part (16 hex digits, or a whole SHA-256), or null; path is
        // the file it was read from.
        internal static string Plain(string doc,out string path) {
            path=null;
            string file=FileFor(doc);
            if(file==null) return null;
            try {
                if(!File.Exists(file)) return null;
                var d=new JavaScriptSerializer {MaxJsonLength=int.MaxValue}.DeserializeObject(File.ReadAllText(file,Encoding.UTF8)) as Dictionary<string,object>;
                if(d==null) return null;
                object p, t;
                if(d.TryGetValue("path",out p)) path=p as string;
                return d.TryGetValue("plain",out t) ? t as string : null;
            } catch(Exception e) {
                if(e is IOException || e is UnauthorizedAccessException || e is ArgumentException || e is InvalidOperationException) return null;
                throw;
            }
        }
        internal static void Forget(string doc) {
            string file=FileFor(doc);
            try { if(file!=null && File.Exists(file)) File.Delete(file); } catch(IOException) {} catch(UnauthorizedAccessException) {}
        }
    }
}
