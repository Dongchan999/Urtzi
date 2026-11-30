using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace Urtzi {
    // One entry per opened file. Stored next to the reading positions, on this PC only.
    public sealed class RecentEntry {
        public string path, name, kind, opened;
    }
    sealed class RecentFiles {
        // Enough for the left pane's list (searchable); the start page shows far fewer.
        public const int Limit=300;
        readonly string file;
        public RecentFiles(string folder) {file=Path.Combine(folder,"recent-files.json");}
        public static string Now() {return DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture);}
        public List<RecentEntry> Load() {
            try {
                var list=new JavaScriptSerializer().Deserialize<List<RecentEntry>>(File.ReadAllText(file));
                if(list==null) return new List<RecentEntry>();
                return list.Where(e=>e!=null && !String.IsNullOrEmpty(e.path)).Take(Limit).ToList();
            }
            catch(IOException) {} catch(UnauthorizedAccessException) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            return new List<RecentEntry>();
        }
        public void Add(string path) {
            var list=Load();
            list.RemoveAll(e=>String.Equals(e.path,path,StringComparison.OrdinalIgnoreCase));
            list.Insert(0,new RecentEntry {path=path,name=Path.GetFileName(path),
                kind=Path.GetExtension(path).TrimStart('.').ToLowerInvariant(),opened=Now()});
            Save(list.Take(Limit).ToList());
        }
        public void Remove(string path) {
            var list=Load();
            if(list.RemoveAll(e=>String.Equals(e.path,path,StringComparison.OrdinalIgnoreCase))>0) Save(list);
        }
        public void Clear() {Save(new List<RecentEntry>());}
        void Save(List<RecentEntry> list) {
            string folder=Path.GetDirectoryName(file);
            string temp=Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp");
            try {
                Directory.CreateDirectory(folder);
                File.WriteAllText(temp,new JavaScriptSerializer().Serialize(list));
                try {File.Move(temp,file);} catch(IOException) {if(File.Exists(file)) File.Replace(temp,file,null);else throw;}
            } catch(IOException) {} catch(UnauthorizedAccessException) {}
            finally { try {File.Delete(temp);} catch(IOException) {} catch(UnauthorizedAccessException) {} }
        }
    }
}
