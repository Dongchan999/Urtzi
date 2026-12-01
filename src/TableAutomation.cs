using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;

namespace Urtzi {
    public class AccessibleCell { public string text;public int row,col,span,depth;public bool header,rowHeader; }
    public class AccessibleTable { public string name;public int rows,cols;public AccessibleCell[] cells; }
    sealed class ReaderPeer:FrameworkElementAutomationPeer {
        readonly Engine engine;
        List<AutomationPeer> tables;
        internal ReaderPeer(DocumentView owner,Engine e):base(owner){engine=e;}
        // A new document: forget the old tables now. InvalidatePeer alone refreshes the children later
        // (on the dispatcher), so a UI Automation client that already holds this peer (a screen reader,
        // or any app listening to UI Automation) could read the previous document's tables meanwhile.
        internal void Reset(){tables=null;ResetChildrenCache();InvalidatePeer();}
        protected override string GetClassNameCore(){return "UrtziDocument";}
        protected override AutomationControlType GetAutomationControlTypeCore(){return AutomationControlType.Document;}
        protected override string GetNameCore(){return "읽기 문서";}
        protected override List<AutomationPeer> GetChildrenCore(){
            if(tables==null)tables=engine.Tables().Select(t=>(AutomationPeer)new GridPeer(t)).ToList();
            return tables;
        }
    }
    // The table and its cells are not WPF elements: they are drawn by the engine. Their peers used
    // to borrow an element that is never shown (new Grid(), new TextBlock()), and on some Windows
    // builds (seen on 24H2 26100.4652) UI Automation would not wrap such peers: GetItem and the
    // header lists gave null. They now stand on their own (AutomationPeer), like WPF's own item
    // peers, and reach the window through the document's peer (their parent).
    abstract class DrawnPeer:AutomationPeer {
        protected override string GetAcceleratorKeyCore(){return "";}
        protected override string GetAccessKeyCore(){return "";}
        protected override string GetAutomationIdCore(){return "";}
        protected override Rect GetBoundingRectangleCore(){return Rect.Empty;}
        protected override Point GetClickablePointCore(){return new Point(double.NaN,double.NaN);}
        protected override string GetHelpTextCore(){return "";}
        protected override string GetItemStatusCore(){return "";}
        protected override string GetItemTypeCore(){return "";}
        protected override AutomationPeer GetLabeledByCore(){return null;}
        protected override AutomationOrientation GetOrientationCore(){return AutomationOrientation.None;}
        protected override bool HasKeyboardFocusCore(){return false;}
        protected override bool IsContentElementCore(){return true;}
        protected override bool IsControlElementCore(){return true;}
        protected override bool IsEnabledCore(){return true;}
        protected override bool IsKeyboardFocusableCore(){return false;}
        protected override bool IsOffscreenCore(){return false;}
        protected override bool IsPasswordCore(){return false;}
        protected override bool IsRequiredForFormCore(){return false;}
        protected override void SetFocusCore(){}
    }
    sealed class GridPeer:DrawnPeer,ITableProvider {
        readonly AccessibleTable table;
        readonly List<CellPeer> cells;
        internal GridPeer(AccessibleTable t){
            table=t;cells=t.cells.Select(c=>new CellPeer(this,c)).ToList();
        }
        protected override List<AutomationPeer> GetChildrenCore(){return cells.Cast<AutomationPeer>().ToList();}
        protected override string GetClassNameCore(){return "Table";}
        protected override string GetNameCore(){return table.name;}
        protected override AutomationControlType GetAutomationControlTypeCore(){return AutomationControlType.Table;}
        public override object GetPattern(PatternInterface p){return p==PatternInterface.Table || p==PatternInterface.Grid?this:null;}
        public int RowCount{get{return table.rows;}} public int ColumnCount{get{return table.cols;}}
        public RowOrColumnMajor RowOrColumnMajor{get{return RowOrColumnMajor.RowMajor;}}
        public IRawElementProviderSimple GetItem(int row,int column){
            if(row<0||row>=RowCount||column<0||column>=ColumnCount)throw new ArgumentOutOfRangeException();
            var c=cells.FirstOrDefault(p=>row>=p.Row && row<p.Row+p.RowSpan && column>=p.Column && column<p.Column+p.ColumnSpan);
            return c==null?null:ProviderFromPeer(c);
        }
        internal IRawElementProviderSimple[] Headers(bool row,int index){
            return cells.Where(p=>p.Data.header && p.Data.rowHeader==row && (index<0 ||
                (row?index>=p.Row && index<p.Row+p.RowSpan:index>=p.Column && index<p.Column+p.ColumnSpan)))
                .Select(p=>ProviderFromPeer(p)).ToArray();
        }
        internal IRawElementProviderSimple Wrap(AutomationPeer p){return ProviderFromPeer(p);}
        public IRawElementProviderSimple[] GetColumnHeaders(){return Headers(false,-1);}
        public IRawElementProviderSimple[] GetRowHeaders(){return Headers(true,-1);}
    }
    sealed class CellPeer:DrawnPeer,ITableItemProvider {
        readonly GridPeer grid;
        internal readonly AccessibleCell Data;
        internal CellPeer(GridPeer p,AccessibleCell c){grid=p;Data=c;}
        protected override List<AutomationPeer> GetChildrenCore(){return null;}
        protected override string GetClassNameCore(){return "TableCell";}
        protected override string GetNameCore(){return Data.text;}
        protected override AutomationControlType GetAutomationControlTypeCore(){return Data.header?AutomationControlType.HeaderItem:AutomationControlType.DataItem;}
        public override object GetPattern(PatternInterface p){return p==PatternInterface.TableItem || p==PatternInterface.GridItem?this:null;}
        public int Row{get{return Data.row;}} public int Column{get{return Data.col;}}
        public int RowSpan{get{return Data.depth;}} public int ColumnSpan{get{return Data.span;}}
        public IRawElementProviderSimple ContainingGrid{get{return grid.Wrap(grid);}}
        public IRawElementProviderSimple[] GetColumnHeaderItems(){return grid.Headers(false,Column);}
        public IRawElementProviderSimple[] GetRowHeaderItems(){return grid.Headers(true,Row);}
    }
}
