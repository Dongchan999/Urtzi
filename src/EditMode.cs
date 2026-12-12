using System;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace Urtzi {
    // TXT editing: Ctrl+E (or the 편집 button) switches the open text file to the engine-drawn
    // editor, Ctrl+S writes it back in the file's own encoding and line ends, Esc returns to reading.
    sealed partial class Reader {
        EditorHost editor;
        readonly Grid stage=new Grid();
        bool editing;
        int currentCodePage;
        DateTime editStamp;
        readonly Button editButton=new Button {Content="편집",ToolTip="TXT 편집 (Ctrl+E)",Visibility=Visibility.Collapsed,Margin=new Thickness(4),Padding=new Thickness(8,2,8,2)};

        internal bool Editing {get{return editing;}}
        internal EditorHost Editor {get{return editor;}}

        void InitEditing(DockPanel tools) {
            editButton.Click+=delegate { if(editing) LeaveEditor(true); else EnterEditor(); };
            DockPanel.SetDock(editButton,Dock.Right); tools.Children.Add(editButton);
            Closing+=delegate(object sender,System.ComponentModel.CancelEventArgs e) { if(editing && !LeaveEditor(true)) e.Cancel=true; };
        }
        bool CanEdit {get{return currentPath!=null && currentTextBytes!=null && !onStart;}}
        void UpdateEditButton() {
            editButton.Visibility=CanEdit || editing ? Visibility.Visible : Visibility.Collapsed;
            editButton.Content=editing ? "읽기" : "편집";
            RefreshGrade();
            RefreshHidden();
        }
        internal void EnterEditor() {
            if(editing) return;
            if(!CanEdit) { status.Text="TXT 파일을 열었을 때 편집할 수 있습니다."; return; }
            if(editor==null) {
                editor=new EditorHost(engine,fonts) {Visibility=Visibility.Collapsed};
                editor.ScrollChanged=view.ScrollChanged;
                editor.Report=delegate(string msg) { status.Text=msg; };
                editor.SaveRequested=delegate { SaveEdits(); };
                editor.ExitRequested=delegate { LeaveEditor(true); };
                stage.Children.Add(editor);
            }
            SaveReading();
            try { editStamp=File.GetLastWriteTimeUtc(currentPath); } catch(IOException) {} catch(UnauthorizedAccessException) {}
            view.Visibility=Visibility.Collapsed; editor.Visibility=Visibility.Visible;
            editing=true; encodingButton.IsEnabled=false; findPanel.Visibility=Visibility.Collapsed;
            editor.UpdateLayout();
            editor.Open(engine.Plain ?? "");
            label.Text=Path.GetFileName(currentPath)+" · 편집 중";
            UpdateEditButton(); editor.FocusInput(); RefreshPanes();
        }
        // Returns false when the user cancels. Asks before dropping unsaved changes.
        internal bool LeaveEditor(bool ask) {
            if(!editing) return true;
            if(ask && editor.Dirty) {
                var answer=MessageBox.Show(this,"바뀐 내용을 저장할까요?",Path.GetFileName(currentPath),MessageBoxButton.YesNoCancel);
                if(answer==MessageBoxResult.Cancel) { editor.FocusInput(); return false; }
                if(answer==MessageBoxResult.Yes && !SaveEdits()) return false;
            }
            editing=false; editor.Visibility=Visibility.Collapsed; view.Visibility=Visibility.Visible; encodingButton.IsEnabled=true;
            string name; ShowDecoded(currentTextBytes,Path.GetFileName(currentPath),TextFile.Read(currentTextBytes,currentCodePage,out name),name);
            UpdateEditButton(); RefreshPanes();
            return true;
        }
        // Writes through a temporary file in the same folder, then replaces the original.
        internal bool SaveEdits() {
            if(!editing) return false;
            string text=editor.Text; byte[] bytes;
            try { bytes=TextFile.Encode(text,currentTextBytes,currentCodePage); }
            catch(EncoderFallbackException) {
                if(MessageBox.Show(this,"CP949로 저장할 수 없는 글자가 있습니다.\nUTF-8로 바꿔 저장할까요?","저장",MessageBoxButton.YesNo)!=MessageBoxResult.Yes) return false;
                bytes=new UTF8Encoding(true).GetPreamble();
                var body=new UTF8Encoding(false).GetBytes(text.Replace("\n",Environment.NewLine));
                Array.Resize(ref bytes,3+body.Length); Buffer.BlockCopy(body,0,bytes,3,body.Length);
            }
            try {
                if(File.Exists(currentPath) && File.GetLastWriteTimeUtc(currentPath)!=editStamp &&
                    MessageBox.Show(this,"다른 프로그램에서 이 파일이 바뀌었습니다. 덮어쓸까요?","저장",MessageBoxButton.YesNo)!=MessageBoxResult.Yes) return false;
                string temp=Path.Combine(Path.GetDirectoryName(currentPath),"."+Path.GetFileName(currentPath)+"."+Guid.NewGuid().ToString("N").Substring(0,8)+".tmp");
                File.WriteAllBytes(temp,bytes);
                try {
                    if(File.Exists(currentPath)) File.Replace(temp,currentPath,null); else File.Move(temp,currentPath);
                } finally { if(File.Exists(temp)) File.Delete(temp); }
                editStamp=File.GetLastWriteTimeUtc(currentPath);
            } catch(Exception e) {
                if(!(e is IOException) && !(e is UnauthorizedAccessException)) throw;
                MessageBox.Show(this,e.Message,"저장할 수 없습니다"); return false;
            }
            currentTextBytes=bytes;
            string name; TextFile.Read(bytes,currentCodePage,out name);
            if(name=="UTF-8" && currentCodePage==949) currentCodePage=0;
            historyKey=history.Key(currentPath);
            editor.MarkSaved(); status.Text="저장했습니다 · "+name;
            return true;
        }
        // Keys while editing: most go to the editor's input box; a few stay with the window.
        bool EditingKey(KeyEventArgs e) {
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0;
            if(ctrl && e.Key==Key.E) { if(editing) LeaveEditor(true); else EnterEditor(); e.Handled=true; return true; }
            if(!editing) return false;
            if(ctrl && e.Key==Key.O) { Choose(); e.Handled=true; }
            return true;
        }
    }
}
