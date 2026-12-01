using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Security.Cryptography;
using System.Text;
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
        readonly string mutexName;
        public RecentFiles(string folder) {
            file=Path.Combine(folder,"recent-files.json");
            using(var sha=SHA256.Create())
                mutexName="Urtzi.Recent."+BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(file).ToUpperInvariant())));
        }
        public static string Now() {return DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm",CultureInfo.InvariantCulture);}
        public List<RecentEntry> Load() {
            try {
                List<RecentEntry> list;
                using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read | FileShare.Delete))
                using(var reader=new StreamReader(stream))
                    list=new JavaScriptSerializer().Deserialize<List<RecentEntry>>(reader.ReadToEnd());
                if(list==null) return new List<RecentEntry>();
                return list.Where(e=>e!=null && !String.IsNullOrEmpty(e.path)).Take(Limit).ToList();
            }
            catch(IOException) {} catch(UnauthorizedAccessException) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            return new List<RecentEntry>();
        }
        public void Add(string path) {
            Update(list=>{
                list.RemoveAll(e=>String.Equals(e.path,path,StringComparison.OrdinalIgnoreCase));
                list.Insert(0,new RecentEntry {path=path,name=Path.GetFileName(path),
                    kind=Path.GetExtension(path).TrimStart('.').ToLowerInvariant(),opened=Now()});
                if(list.Count>Limit) list.RemoveRange(Limit,list.Count-Limit);
                return true;
            });
        }
        public void Remove(string path) {RemoveMany(new[]{path});}
        public void RemoveMany(IEnumerable<string> paths) {
            var removed=new HashSet<string>(paths,StringComparer.OrdinalIgnoreCase);
            Update(list=>list.RemoveAll(e=>removed.Contains(e.path))>0);
        }
        public void Clear() { Update(list=>{list.Clear(); return true;}); }
        void Update(Func<List<RecentEntry>,bool> change) {
            using(var mutex=new Mutex(false,mutexName)) {
                try { mutex.WaitOne(); } catch(AbandonedMutexException) {}
                try {
                    var list=Load();
                    if(change(list)) Save(list);
                } finally { mutex.ReleaseMutex(); }
            }
        }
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
