using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Urtzi {
    sealed class ReadingPosition {
        public int offset=-1,page,pages;
        public double displacement,fraction,zoom=1,paperY,paperX;
        public bool paper=true;
    }
    sealed class ReadingHistory {
        readonly string folder;
        public ReadingHistory(string directory) {folder=directory;}
        public string Key(string path) {
            var file=new FileInfo(path);
            string identity=file.FullName.ToUpperInvariant()+"\n"+file.Length+"\n"+file.LastWriteTimeUtc.Ticks;
            using(var sha=SHA256.Create())
                return Path.Combine(folder,BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(identity))).Replace("-","")+".json");
        }
        public ReadingPosition Read(string key) {
            try {return new JavaScriptSerializer().Deserialize<ReadingPosition>(File.ReadAllText(key)) ?? new ReadingPosition();}
            catch(IOException) {} catch(UnauthorizedAccessException) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            return new ReadingPosition();
        }
        public void Write(string key,ReadingPosition value) {
            if(key==null) return;
            string temp=Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp");
            try {
                Directory.CreateDirectory(folder);
                File.WriteAllText(temp,new JavaScriptSerializer().Serialize(value));
                try {File.Move(temp,key);} catch(IOException) {if(File.Exists(key)) File.Replace(temp,key,null);else throw;}
            } catch(IOException) {} catch(UnauthorizedAccessException) {}
            finally { try {File.Delete(temp);} catch(IOException) {} catch(UnauthorizedAccessException) {} }
        }
    }
}
