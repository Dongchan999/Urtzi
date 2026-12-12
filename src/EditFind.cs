using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace Urtzi {
    // Find and replace while editing a TXT file: Ctrl+F finds, Ctrl+H also replaces.
    // The editor core does the work (engine/urtzi-edit.js): literal text, 대소문자 구분 and
    // 낱말 단위 options, matches drawn behind the text, each 바꾸기 one undo step and 모두 바꾸기
    // one undo step for all of its replacements. Replacing is an ordinary edit, so it is saved,
    // autosaved and followed by character addresses like typing (EditVersions.cs).
    //   Enter / Shift+Enter (or F3 / Shift+F3)   next / previous match
    //   Enter in the 바꿀 글 box                  replace the selected match, select the next
    //   Ctrl+Shift+Enter                          replace all
    //   Esc                                       close (Esc again leaves the editor)
    sealed partial class Reader {
        readonly WrapPanel editFindPanel=new WrapPanel {Visibility=Visibility.Collapsed,Margin=new Thickness(4,1,4,1)};
        readonly TextBox editFindBox=new TextBox {Width=180,Margin=new Thickness(3),VerticalContentAlignment=VerticalAlignment.Center};
        readonly TextBox editReplaceBox=new TextBox {Width=180,Margin=new Thickness(3),VerticalContentAlignment=VerticalAlignment.Center};
        readonly CheckBox editMatchCase=new CheckBox {Content="대소문자 구분",Margin=new Thickness(8,0,4,0),VerticalAlignment=VerticalAlignment.Center,Focusable=false};
        readonly CheckBox editWholeWord=new CheckBox {Content="낱말 단위",Margin=new Thickness(4,0,4,0),VerticalAlignment=VerticalAlignment.Center,Focusable=false};
        readonly TextBlock editFindCount=new TextBlock {MinWidth=56,Margin=new Thickness(6,0,6,0),VerticalAlignment=VerticalAlignment.Center};
        readonly StackPanel editReplaceRow=new StackPanel {Orientation=Orientation.Horizontal,Visibility=Visibility.Collapsed};
        readonly JavaScriptSerializer findJson=new JavaScriptSerializer();

        bool EditFindOpen {get{return editFindPanel.Visibility==Visibility.Visible;}}
        bool MatchCase {get{return editMatchCase.IsChecked==true;}}
        bool WholeWord {get{return editWholeWord.IsChecked==true;}}

        void InitEditFind(DockPanel frame) {
            DockPanel.SetDock(editFindPanel,Dock.Top); frame.Children.Add(editFindPanel);
            System.Windows.Automation.AutomationProperties.SetName(editFindBox,"찾을 글");
            System.Windows.Automation.AutomationProperties.SetName(editReplaceBox,"바꿀 글");
            editFindBox.ToolTip="찾을 글 · Enter 다음, Shift+Enter 이전";
            editReplaceBox.ToolTip="바꿀 글 · Enter 하나 바꾸기, Ctrl+Shift+Enter 모두 바꾸기";
            editFindCount.Foreground=Hex("#5c6a66");
            Func<string,RoutedEventHandler,Button> button=(title,action)=>{ var b=Tool(title,action); b.Focusable=false; b.Margin=new Thickness(2); return b; };
            editFindPanel.Children.Add(new TextBlock {Text="찾기",VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(4,0,0,0)});
            editFindPanel.Children.Add(editFindBox);
            editFindPanel.Children.Add(button("이전",delegate { EditFindNext(true); }));
            editFindPanel.Children.Add(button("다음",delegate { EditFindNext(false); }));
            editFindPanel.Children.Add(editMatchCase);
            editFindPanel.Children.Add(editWholeWord);
            editFindPanel.Children.Add(editFindCount);
            editReplaceRow.Children.Add(new TextBlock {Text="바꿀 글",VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,0,0,0)});
            editReplaceRow.Children.Add(editReplaceBox);
            editReplaceRow.Children.Add(button("바꾸기",delegate { EditReplaceOne(); }));
            editReplaceRow.Children.Add(button("모두 바꾸기",delegate { EditReplaceAll(); }));
            editFindPanel.Children.Add(editReplaceRow);
            editFindPanel.Children.Add(button("닫기",delegate { CloseEditFind(true); }));
            editFindBox.TextChanged+=delegate { EditQueryChanged(); };
            editMatchCase.Click+=delegate { EditQueryChanged(); };
            editWholeWord.Click+=delegate { EditQueryChanged(); };
        }
        // Ctrl+F (replace false) or Ctrl+H (replace true). A short selection becomes the query.
        internal void ShowEditFind(bool replace) {
            if(!editing) return;
            editReplaceRow.Visibility=replace ? Visibility.Visible : Visibility.Collapsed;
            editFindPanel.Visibility=Visibility.Visible;
            string picked=editor.Selected;
            if(picked.Length>0 && picked.Length<=200 && picked.IndexOf('\n')<0 && picked!=editFindBox.Text) editFindBox.Text=picked;
            else EditQueryChanged();
            var box=replace && editFindBox.Text.Length>0 ? editReplaceBox : editFindBox;
            box.Focus(); box.SelectAll();
        }
        internal void CloseEditFind(bool focus) {
            if(!EditFindOpen) return;
            editFindPanel.Visibility=Visibility.Collapsed;
            if(editor!=null && editing) { editor.Highlight("",false,false); if(focus) editor.FocusInput(); }
        }
        // For the self-test and scripts: the boxes and options as a person would set them.
        internal void SetEditFind(string find,string replace,bool matchCase,bool wholeWord) {
            editMatchCase.IsChecked=matchCase; editWholeWord.IsChecked=wholeWord;
            editReplaceBox.Text=replace ?? "";
            if(editFindBox.Text==(find ?? "")) EditQueryChanged(); else editFindBox.Text=find ?? "";
        }
        // Typing in the 찾기 box finds as it goes, from the start of the current match.
        void EditQueryChanged() {
            if(!editing || !EditFindOpen) return;
            editor.Highlight(editFindBox.Text,MatchCase,WholeWord);
            if(editFindBox.Text.Length>0) EditFind(false,true);
        }
        internal bool EditFindNext(bool backward) { return EditFind(backward,false); }
        bool EditFind(bool backward,bool incremental) {
            if(!editing) return false;
            string query=editFindBox.Text;
            if(query.Length==0) { status.Text="찾을 글을 입력하세요."; return false; }
            var r=FindResult(editor.Find(query,MatchCase,WholeWord,backward,incremental));
            if(r==null) { status.Text="찾는 글이 없습니다: “"+Shorten(query,30)+"”"; return false; }
            if(true.Equals(Value(r,"wrapped"))) status.Text=backward ? "끝에서부터 다시 찾았습니다." : "처음부터 다시 찾았습니다.";
            return true;
        }
        // 바꾸기: replaces the match that is selected (a first press only finds it), then selects the next.
        internal bool EditReplaceOne() {
            if(!editing) return false;
            string query=editFindBox.Text;
            if(query.Length==0) { status.Text="찾을 글을 입력하세요."; return false; }
            var r=FindResult(editor.ReplaceNext(query,editReplaceBox.Text,MatchCase,WholeWord));
            bool replaced=r!=null && true.Equals(Value(r,"replaced"));
            bool more=r!=null && Value(r,"next")!=null;
            if(replaced) status.Text="바꿨습니다"+(more ? "" : " · 더 없습니다")+"　·　본문에서 Ctrl+Z로 되돌립니다";
            else if(!more) status.Text="찾는 글이 없습니다: “"+Shorten(query,30)+"”";
            return replaced;
        }
        // 모두 바꾸기: every match at once, one undo step.
        internal int EditReplaceAll() {
            if(!editing) return 0;
            string query=editFindBox.Text;
            if(query.Length==0) { status.Text="찾을 글을 입력하세요."; return 0; }
            int n=editor.ReplaceAll(query,editReplaceBox.Text,MatchCase,WholeWord);
            status.Text=n==0 ? "찾는 글이 없습니다: “"+Shorten(query,30)+"”" : n+"곳을 바꿨습니다　·　본문에서 Ctrl+Z 한 번으로 모두 되돌립니다";
            return n;
        }
        Dictionary<string,object> FindResult(string json) {
            return String.IsNullOrEmpty(json) ? null : findJson.DeserializeObject(json) as Dictionary<string,object>;
        }
        static object Value(Dictionary<string,object> d,string key) { object v; return d.TryGetValue(key,out v) ? v : null; }
        // "3 / 12" next to the options while the bar is open (called after every editor refresh).
        void ShowEditFindCount() {
            if(!EditFindOpen || editor==null || editFindBox.Text.Length==0 || editor.Hits<0) { editFindCount.Text=""; return; }
            int hits=editor.Hits, at=editor.HitIndex;
            editFindCount.Text=hits==0 ? "없음" : at>0 ? at+" / "+hits : hits+"곳";
        }
        // Keys while editing (EditMode.cs EditingKey), before the editor or a box sees them.
        void EditFindKey(KeyEventArgs e) {
            bool ctrl=(Keyboard.Modifiers & ModifierKeys.Control)!=0, shift=(Keyboard.Modifiers & ModifierKeys.Shift)!=0;
            if(ctrl && e.Key==Key.F) { ShowEditFind(false); e.Handled=true; return; }
            if(ctrl && e.Key==Key.H) { ShowEditFind(true); e.Handled=true; return; }
            if(e.Key==Key.F3) {
                if(!EditFindOpen) ShowEditFind(false);
                if(editFindBox.Text.Length>0) EditFindNext(shift);
                e.Handled=true; return;
            }
            if(!EditFindOpen) return;
            if(e.Key==Key.Escape) { CloseEditFind(true); e.Handled=true; }
            else if(e.Key==Key.Enter && ctrl && shift && editReplaceRow.Visibility==Visibility.Visible) { EditReplaceAll(); e.Handled=true; }
            else if(e.Key==Key.Enter && editReplaceBox.IsKeyboardFocused) { EditReplaceOne(); e.Handled=true; }
            else if(e.Key==Key.Enter && editFindBox.IsKeyboardFocused) { EditFindNext(shift); e.Handled=true; }
        }
    }
}
