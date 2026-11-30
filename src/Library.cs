using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace Urtzi {
    // A collection (모음) in the left list: a named space for documents, like a project.
    // Collections can be pinned and can hold collections (parent = the holding one's id).
    public sealed class DocCollection {
        public string id, name, parent;
        public bool pinned;
        public List<string> items;
    }
    public sealed class LibraryData {
        public List<DocCollection> collections;
        // List names: what the list calls a file. The file itself keeps its name, because
        // memory evidence, reading positions and the AI's citations all point at the path.
        public Dictionary<string,string> names;
    }

    // Collections and list names, on this PC only: HistoryFolder\library.json.
    sealed class Library {
        readonly string file;
        public LibraryData Data;
        public Library(string folder) { file=Path.Combine(folder,"library.json"); Load(); }
        public void Load() {
            try { Data=File.Exists(file) ? new JavaScriptSerializer().Deserialize<LibraryData>(File.ReadAllText(file,Encoding.UTF8)) : null; }
            catch(Exception) { Data=null; }
            if(Data==null) Data=new LibraryData();
            if(Data.collections==null) Data.collections=new List<DocCollection>();
            Data.collections.RemoveAll(c=>c==null || String.IsNullOrEmpty(c.id));
            foreach(var c in Data.collections) { if(c.items==null) c.items=new List<string>(); if(c.name==null) c.name="모음"; }
            Data.names=Data.names==null ? new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) : new Dictionary<string,string>(Data.names,StringComparer.OrdinalIgnoreCase);
        }
        public void Save() {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            string temp=file+"."+Guid.NewGuid().ToString("N").Substring(0,8)+".tmp";
            File.WriteAllText(temp,new JavaScriptSerializer().Serialize(Data),new UTF8Encoding(false));
            if(File.Exists(file)) File.Replace(temp,file,null); else File.Move(temp,file);
        }
        public string NameOf(string path) { string n; return path!=null && Data.names.TryGetValue(path,out n) && !String.IsNullOrWhiteSpace(n) ? n : null; }
        public void SetName(string path,string name) {
            if(String.IsNullOrWhiteSpace(name)) Data.names.Remove(path); else Data.names[path]=name.Trim();
            Save();
        }
        public DocCollection Find(string id) { return Data.collections.FirstOrDefault(c=>c.id==id); }
        // The collection a document is in, or null.
        public DocCollection Holder(string path) {
            return Data.collections.FirstOrDefault(c=>c.items.Any(i=>String.Equals(i,path,StringComparison.OrdinalIgnoreCase)));
        }
        public List<DocCollection> Children(string parent) {
            return Data.collections.Where(c=>c.parent==parent || (parent==null && c.parent!=null && Find(c.parent)==null))
                .OrderByDescending(c=>c.pinned).ThenBy(c=>c.name,StringComparer.CurrentCultureIgnoreCase).ToList();
        }
        public DocCollection Add(string name,string parent) {
            var c=new DocCollection {id="c"+Guid.NewGuid().ToString("N").Substring(0,10),name=name.Trim(),parent=parent,items=new List<string>()};
            Data.collections.Add(c); Save(); return c;
        }
        // Into a collection (out of any other), or out of every collection when id is null.
        public void Move(string path,string id) {
            foreach(var c in Data.collections) c.items.RemoveAll(i=>String.Equals(i,path,StringComparison.OrdinalIgnoreCase));
            var into=id==null ? null : Find(id);
            if(into!=null) into.items.Insert(0,path);
            Save();
        }
        // The collection goes; what it held moves up one level (its documents back to the recent list
        // when it was at the top). No file is touched.
        public void Remove(string id) {
            var c=Find(id);
            if(c==null) return;
            var up=c.parent==null ? null : Find(c.parent);
            foreach(var k in Data.collections.Where(x=>x.parent==id)) k.parent=c.parent;
            if(up!=null) up.items.AddRange(c.items);
            Data.collections.Remove(c); Save();
        }
        public int Count(string id) {
            var c=Find(id);
            return c==null ? 0 : c.items.Count+Data.collections.Where(x=>x.parent==id).Sum(x=>Count(x.id));
        }
    }

    sealed partial class Reader {
        Library libraryStore;
        internal Library Library {get{ if(libraryStore==null) libraryStore=new Library(HistoryFolder); return libraryStore; }}
        readonly HashSet<string> openCollections=new HashSet<string>();
        // Self-test hook: answers the name box (title, initial) instead of the person.
        internal Func<string,string,string> AskTextOverride;

        string AskText(string title,string label,string initial) {
            if(AskTextOverride!=null) return AskTextOverride(title,initial);
            var box=new TextBox {Text=initial ?? "",Margin=new Thickness(0,6,0,12),MinWidth=340};
            var ok=new Button {Content="확인",IsDefault=true,MinWidth=72,Margin=new Thickness(0,0,6,0)};
            var cancel=new Button {Content="취소",IsCancel=true,MinWidth=72};
            var buttons=new StackPanel {Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
            buttons.Children.Add(ok); buttons.Children.Add(cancel);
            var stack=new StackPanel {Margin=new Thickness(16)};
            stack.Children.Add(new TextBlock {Text=label,TextWrapping=TextWrapping.Wrap,MaxWidth=360});
            stack.Children.Add(box); stack.Children.Add(buttons);
            var w=new Window {Title=title,Owner=this,Content=stack,SizeToContent=SizeToContent.WidthAndHeight,ResizeMode=ResizeMode.NoResize,
                WindowStartupLocation=WindowStartupLocation.CenterOwner,ShowInTaskbar=false};
            ok.Click+=delegate { w.DialogResult=true; };
            w.Loaded+=delegate { box.Focus(); box.SelectAll(); };
            return w.ShowDialog()==true ? box.Text : null;
        }

        // ------------------------------------------------------------ actions (menus and self-test)
        internal void RenameDoc(string path) {
            string now=Library.NameOf(path) ?? DocTitle(path,Path.GetFileName(path));
            string name=AskText("목록 이름","목록에 보일 이름. 파일 이름은 바뀌지 않습니다(메모 근거와 읽던 위치가 파일에 걸려 있어서). 비우면 원래 이름으로.",now);
            if(name==null) return;
            try { Library.SetName(path,name); } catch(Exception e) { status.Text="이름을 저장하지 못했습니다: "+e.Message; return; }
            RefreshDocList();
        }
        internal DocCollection NewCollection(string parent) {
            string name=AskText("새 모음",parent==null ? "모음 이름 (예: 논문 준비, 여행, 회사)" : "안에 만들 모음 이름","");
            if(String.IsNullOrWhiteSpace(name)) return null;
            DocCollection c;
            try { c=Library.Add(name,parent); } catch(Exception e) { status.Text="모음을 만들지 못했습니다: "+e.Message; return null; }
            openCollections.Add(c.id); if(parent!=null) openCollections.Add(parent);
            RefreshDocList();
            return c;
        }
        internal void MoveDoc(string path,string collection) {
            try { Library.Move(path,collection); } catch(Exception e) { status.Text="옮기지 못했습니다: "+e.Message; return; }
            if(collection!=null) { openCollections.Add(collection); var c=Library.Find(collection); status.Text="“"+(c==null ? "" : c.name)+"” 모음으로 옮겼습니다."; }
            else { if(!Recent.Load().Any(r=>String.Equals(r.path,path,StringComparison.OrdinalIgnoreCase))) Recent.Add(path); status.Text="모음에서 뺐습니다. 최근 목록에 있습니다."; }
            RefreshDocList();
        }
        internal void RenameCollection(DocCollection c) {
            string name=AskText("모음 이름","모음 이름",c.name);
            if(String.IsNullOrWhiteSpace(name)) return;
            c.name=name.Trim();
            try { Library.Save(); } catch(Exception e) { status.Text="저장하지 못했습니다: "+e.Message; }
            RefreshDocList();
        }
        internal void PinCollection(DocCollection c,bool pin) {
            c.pinned=pin;
            try { Library.Save(); } catch(Exception e) { status.Text="저장하지 못했습니다: "+e.Message; }
            RefreshDocList();
        }
        internal void DeleteCollection(DocCollection c) {
            string message="“"+c.name+"” 모음을 지울까요?\n안의 문서와 모음은 한 단계 위로 옮겨지고, 파일은 지우지 않습니다.";
            bool yes=Confirm!=null ? Confirm(message) : MessageBox.Show(this,message,"Urtzi",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes;
            if(!yes) return;
            foreach(var path in c.parent==null ? c.items.ToList() : new List<string>())
                if(!Recent.Load().Any(r=>String.Equals(r.path,path,StringComparison.OrdinalIgnoreCase))) Recent.Add(path);
            try { Library.Remove(c.id); } catch(Exception e) { status.Text="지우지 못했습니다: "+e.Message; return; }
            RefreshDocList();
        }

        // "모음으로 옮기기" submenu for a document: every collection (indented by depth), then 새 모음.
        MenuItem MoveMenu(string path) {
            var menu=new MenuItem {Header="모음으로 옮기기"};
            var holder=Library.Holder(path);
            Action<string,int> add=null;
            add=(parent,depth)=>{
                foreach(var c in Library.Children(parent)) {
                    string id=c.id;
                    var item=new MenuItem {Header=new string(' ',depth*3)+c.name,IsEnabled=holder==null || holder.id!=id};
                    item.Click+=delegate { MoveDoc(path,id); };
                    menu.Items.Add(item);
                    add(c.id,depth+1);
                }
            };
            add(null,0);
            if(menu.Items.Count>0) menu.Items.Add(new Separator());
            var fresh=new MenuItem {Header="새 모음…"};
            fresh.Click+=delegate { var c=NewCollection(null); if(c!=null) MoveDoc(path,c.id); };
            menu.Items.Add(fresh);
            return menu;
        }
        ContextMenu CollectionMenu(DocCollection c) {
            var menu=new ContextMenu();
            var rename=new MenuItem {Header="이름 바꾸기…"}; rename.Click+=delegate { RenameCollection(c); }; menu.Items.Add(rename);
            var inner=new MenuItem {Header="안에 새 모음…"}; inner.Click+=delegate { NewCollection(c.id); }; menu.Items.Add(inner);
            var pin=new MenuItem {Header=c.pinned ? "고정 풀기" : "맨 위에 고정"}; pin.Click+=delegate { PinCollection(c,!c.pinned); }; menu.Items.Add(pin);
            menu.Items.Add(new Separator());
            var drop=new MenuItem {Header="모음 지우기 (문서는 남음)"}; drop.Click+=delegate { DeleteCollection(c); }; menu.Items.Add(drop);
            return menu;
        }
    }
}
