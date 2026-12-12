using System;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;

namespace Urtzi {
    // TXT editing: Ctrl+E (or the 편집 button) switches the open text file to the engine-drawn
    // editor, Ctrl+S writes it back in the file's own encoding and line ends, Esc returns to reading.
    // Autosave (설정 → 편집, on unless turned off): 2 seconds after typing stops, or every 30
    // seconds while typing goes on, the same save runs without asking anything. It never
    // overwrites a file another program changed and never changes the encoding; then it stops
    // and leaves the question to Ctrl+S. One save at a time (a dialog of Ctrl+S lets the timer
    // tick underneath it).
    sealed partial class Reader {
        EditorHost editor;
        readonly Grid stage=new Grid();
        bool editing;
        int currentCodePage;
        DateTime editStamp;
        static readonly TimeSpan AutoSaveIdle=TimeSpan.FromSeconds(2), AutoSaveLongest=TimeSpan.FromSeconds(30), AutoSaveRetry=TimeSpan.FromSeconds(10);
        readonly DispatcherTimer autoSave=new DispatcherTimer {Interval=AutoSaveIdle};
        bool autoSaveOn=true, autoSavePaused, saving, versionKept;
        DateTime dirtySince=DateTime.MinValue; int scheduledVersion=-1;
        // The file as it was when editing began: kept on the first save (EditVersions.cs), so
        // addresses and evidence made against it follow the edits.
        byte[] editStartBytes; string editStartPlain;
        readonly Button editButton=new Button {Content="편집",ToolTip="TXT 편집 (Ctrl+E)",Visibility=Visibility.Collapsed,Margin=new Thickness(4),Padding=new Thickness(8,2,8,2)};

        internal bool Editing {get{return editing;}}
        internal EditorHost Editor {get{return editor;}}
        internal bool AutoSavePaused {get{return autoSavePaused;}}

        void InitEditing(DockPanel tools) {
            autoSave.Tick+=delegate { autoSave.Stop(); AutoSaveNow(); };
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
                editor.Report=delegate(string msg) { status.Text=msg; ShowEditFindCount(); };
                editor.SaveState=SaveState;
                editor.Changed=EditorChanged;
                editor.SaveRequested=delegate { SaveEdits(); };
                editor.ExitRequested=delegate { LeaveEditor(true); };
                stage.Children.Add(editor);
            }
            SaveReading();
            try { editStamp=File.GetLastWriteTimeUtc(currentPath); } catch(IOException) {} catch(UnauthorizedAccessException) {}
            autoSaveOn=!LoadSettings().autoSaveOff; autoSavePaused=false; versionKept=false;
            dirtySince=DateTime.MinValue; scheduledVersion=-1; autoSave.Stop();
            editStartBytes=currentTextBytes; editStartPlain=engine.Plain ?? "";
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
            if(ask && editor.Dirty && autoSaveOn && !autoSavePaused) AutoSaveNow();
            if(ask && editor.Dirty) {
                var answer=MessageBox.Show(this,"바뀐 내용을 저장할까요?",Path.GetFileName(currentPath),MessageBoxButton.YesNoCancel);
                if(answer==MessageBoxResult.Cancel) { editor.FocusInput(); return false; }
                if(answer==MessageBoxResult.Yes && !SaveEdits()) return false;
            }
            autoSave.Stop(); CloseEditFind(false);
            editing=false; editor.Visibility=Visibility.Collapsed; view.Visibility=Visibility.Visible; encodingButton.IsEnabled=true;
            string name; ShowDecoded(currentTextBytes,Path.GetFileName(currentPath),TextFile.Read(currentTextBytes,currentCodePage,out name),name);
            UpdateEditButton(); RefreshPanes();
            return true;
        }
        // Writes through a temporary file in the same folder, then replaces the original.
        // auto: an autosave, which asks nothing (see the top of this file).
        internal bool SaveEdits(bool auto=false) {
            if(!editing || saving) return false;
            saving=true;
            try { return WriteEdits(auto); } finally { saving=false; }
        }
        bool WriteEdits(bool auto) {
            string text=editor.Text; byte[] bytes;
            try { bytes=TextFile.Encode(text,currentTextBytes,currentCodePage); }
            catch(EncoderFallbackException) {
                if(auto) { PauseAutoSave("CP949로 저장할 수 없는 글자가 있습니다. Ctrl+S로 저장하면 UTF-8로 바꿀지 묻습니다."); return false; }
                if(MessageBox.Show(this,"CP949로 저장할 수 없는 글자가 있습니다.\nUTF-8로 바꿔 저장할까요?","저장",MessageBoxButton.YesNo)!=MessageBoxResult.Yes) return false;
                bytes=new UTF8Encoding(true).GetPreamble();
                var body=new UTF8Encoding(false).GetBytes(text.Replace("\n",Environment.NewLine));
                Array.Resize(ref bytes,3+body.Length); Buffer.BlockCopy(body,0,bytes,3,body.Length);
            }
            try {
                if(File.Exists(currentPath) && File.GetLastWriteTimeUtc(currentPath)!=editStamp) {
                    if(auto) { PauseAutoSave("다른 프로그램이 이 파일을 바꿨습니다. Ctrl+S를 누르면 덮어쓸지 묻습니다."); return false; }
                    if(MessageBox.Show(this,"다른 프로그램에서 이 파일이 바뀌었습니다. 덮어쓸까요?","저장",MessageBoxButton.YesNo)!=MessageBoxResult.Yes) return false;
                }
                if(!versionKept) { EditVersions.Remember(editStartBytes,currentPath,editStartPlain); versionKept=true; }
                string temp=Path.Combine(Path.GetDirectoryName(currentPath),"."+Path.GetFileName(currentPath)+"."+Guid.NewGuid().ToString("N").Substring(0,8)+".tmp");
                File.WriteAllBytes(temp,bytes);
                try {
                    if(File.Exists(currentPath)) File.Replace(temp,currentPath,null); else File.Move(temp,currentPath);
                } finally { if(File.Exists(temp)) File.Delete(temp); }
                editStamp=File.GetLastWriteTimeUtc(currentPath);
            } catch(Exception e) {
                if(!(e is IOException) && !(e is UnauthorizedAccessException)) throw;
                if(auto) {
                    // Often a passing lock (a backup or sync program): try again a little later.
                    status.Text="자동 저장하지 못해 잠시 뒤 다시 해 봅니다: "+e.Message;
                    scheduledVersion=-1; autoSave.Interval=AutoSaveRetry; autoSave.Start(); return false;
                }
                MessageBox.Show(this,e.Message,"저장할 수 없습니다"); return false;
            }
            currentTextBytes=bytes;
            string name; TextFile.Read(bytes,currentCodePage,out name);
            if(name=="UTF-8" && currentCodePage==949) currentCodePage=0;
            historyKey=history.Key(currentPath);
            autoSave.Stop(); autoSavePaused=false; dirtySince=DateTime.MinValue; scheduledVersion=-1;
            editor.MarkSaved();
            if(!auto) status.Text="저장했습니다 · "+name;
            return true;
        }
        // Autosave: what the editor's status line says about saving.
        string SaveState(bool dirty) {
            if(!dirty) return autoSaveOn ? "저장됨 (자동 저장)" : "저장됨";
            if(autoSavePaused) return "자동 저장 멈춤 · Ctrl+S로 저장";
            return autoSaveOn ? "곧 자동 저장" : "저장 안 됨 (Ctrl+S)";
        }
        // After each change: save 2 seconds after the last one, but no later than 30 seconds
        // after the first unsaved one.
        void EditorChanged() {
            if(!editing || !autoSaveOn || autoSavePaused) return;
            if(!editor.FrameDirty) { autoSave.Stop(); dirtySince=DateTime.MinValue; scheduledVersion=-1; return; }
            int version=editor.Version;
            if(version==scheduledVersion) return;   // a caret move: the timer keeps running
            scheduledVersion=version;
            var now=DateTime.UtcNow;
            if(dirtySince==DateTime.MinValue) dirtySince=now;
            var left=dirtySince+AutoSaveLongest-now;
            autoSave.Stop();
            autoSave.Interval=left>=AutoSaveIdle ? AutoSaveIdle : left>TimeSpan.Zero ? left : TimeSpan.FromMilliseconds(1);
            autoSave.Start();
        }
        // The autosave itself (also called on leaving the editor). False when nothing was saved.
        internal bool AutoSaveNow() {
            autoSave.Stop();
            if(!editing || saving || autoSavePaused || !editor.Dirty) return false;
            if(editor.Composing) { scheduledVersion=-1; autoSave.Interval=AutoSaveIdle; autoSave.Start(); return false; }
            return SaveEdits(true);
        }
        void PauseAutoSave(string why) {
            autoSavePaused=true; autoSave.Stop();
            editor.Refresh(false);
            status.Text="자동 저장을 멈췄습니다. "+why;
        }
        // Keys while editing: most go to the editor's input box; a few stay with the window.
        bool EditingKey(KeyEventArgs e) {
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0;
            if(ctrl && e.Key==Key.E) { if(editing) LeaveEditor(true); else EnterEditor(); e.Handled=true; return true; }
            if(!editing) return false;
            if(ctrl && e.Key==Key.O) { Choose(); e.Handled=true; }
            else if(ctrl && e.Key==Key.S) { SaveEdits(); e.Handled=true; }
            else EditFindKey(e);
            return true;
        }
    }
}
