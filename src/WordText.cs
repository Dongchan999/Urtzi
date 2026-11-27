using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Packaging;
using System.Linq;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Urtzi {
    static class WordText {
        const string Office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
        const string StrictOffice = "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument";
        static readonly XNamespace Transitional = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        static readonly XNamespace Strict = "http://purl.oclc.org/ooxml/wordprocessingml/main";
        static readonly XNamespace Compatibility = "http://schemas.openxmlformats.org/markup-compatibility/2006";

        public static List<WordSection> Read(string path) {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var package = Package.Open(file, FileMode.Open, FileAccess.Read)) {
                var main = package.GetRelationships().FirstOrDefault(r => r.TargetMode == TargetMode.Internal &&
                    (r.RelationshipType == Office || r.RelationshipType == StrictOffice));
                if (main == null) throw new InvalidDataException("DOCX 본문을 찾을 수 없습니다.");
                var target = PackUriHelper.ResolvePartUri(new Uri("/", UriKind.Relative), main.TargetUri);
                var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 32000000 };
                var part=package.GetPart(target);
                using (var stream = part.GetStream())
                using (var reader = XmlReader.Create(stream, settings)) {
                    var root = XElement.Load(reader, LoadOptions.PreserveWhitespace);
                    XNamespace w = root.Name.Namespace;
                    if ((w != Strict && w != Transitional) || root.Name != w + "document" || root.Element(w + "body") == null)
                        throw new InvalidDataException("DOCX 본문 구조를 읽을 수 없습니다.");
                    XElement styles=null;
                    const string stylesType="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
                    const string strictStylesType="http://purl.oclc.org/ooxml/officeDocument/relationships/styles";
                    var rel=part.GetRelationships().FirstOrDefault(r=>r.TargetMode==TargetMode.Internal &&
                        (r.RelationshipType==stylesType || r.RelationshipType==strictStylesType));
                    if(rel!=null) using(var ss=package.GetPart(PackUriHelper.ResolvePartUri(target,rel.TargetUri)).GetStream())
                        using(var sr=XmlReader.Create(ss,settings)) styles=XElement.Load(sr);
                    var formatting=new WordFormatting(w,styles);
                    var sections=new List<WordSection>();
                    var section=new WordSection();
                    var body=root.Element(w+"body");
                    foreach(var block in Blocks(body,w,formatting,new WordMedia(package,part))) {
                        section.paragraphs.Add(block.Item1);
                        if(block.Item2==null) continue;
                        formatting.SetSection(section,block.Item2);
                        sections.Add(section); section=new WordSection();
                    }
                    formatting.SetSection(section,body.Element(w+"sectPr"));
                    sections.Add(section);
                    return sections;
                }
            }
        }

        // Follow visible content containers in document order, including inserted revisions.
        static IEnumerable<XElement> Visible(XElement parent, XNamespace w) {
            foreach (var child in parent.Elements()) {
                if (child.Name == Compatibility + "AlternateContent") {
                    var fallback = child.Element(Compatibility + "Fallback");
                    if (fallback != null) foreach (var item in Visible(fallback, w)) yield return item;
                    continue;
                }
                if (child.Name.Namespace != w) continue;
                switch (child.Name.LocalName) {
                    case "sdt": case "sdtContent": case "ins": case "moveTo": case "customXml":
                    case "hyperlink": case "smartTag": case "fldSimple":
                        foreach (var item in Visible(child, w)) yield return item;
                        break;
                    default: yield return child; break;
                }
            }
        }
        static IEnumerable<Tuple<WordParagraph,XElement>> Blocks(XElement parent, XNamespace w,WordFormatting formatting,WordMedia media) {
            foreach (var block in Visible(parent, w)) {
                if (block.Name == w + "p") {
                    var line = new StringBuilder(); var row=new WordParagraph();
                    var props=block.Element(w+"pPr");
                    formatting.Apply(row,props);
                    foreach (var run in Visible(block, w).Where(e => e.Name == w + "r"))
                        foreach (var part in run.Elements()) {
                            if (part.Name == w + "t") line.Append(part.Value);
                            else if (part.Name == w + "tab") line.Append('\t');
                            else if (part.Name == w + "br" || part.Name == w + "cr") {
                                if((string)part.Attribute(w+"type")=="page") row.breaks.Add(line.Length);
                                line.Append('\n');
                            }
                            else if (part.Name == w + "noBreakHyphen") line.Append('\u2011');
                            else if(part.Name==w+"drawing") {
                                if(row.visuals==null) row.visuals=new List<WordVisual>();
                                row.visuals.Add(media.Load(part,line.Length));
                            }
                        }
                    row.text=line.ToString();
                    yield return Tuple.Create(row,props==null ? null : props.Element(w+"sectPr"));
                } else if (block.Name == w + "tbl") {
                    var rows=Visible(block,w).Where(e=>e.Name==w+"tr").ToArray();
                    int table=++media.tables;
                    var grid=block.Elements(w+"tblGrid").Elements(w+"gridCol").Select(c=>Math.Max(0,(int?)c.Attribute(w+"w") ?? 0)).ToArray();
                    var borders=block.Elements(w+"tblPr").Elements(w+"tblBorders").FirstOrDefault();
                    for(int r=0;r<rows.Length;r++) {
                        var result=new WordParagraph {table=table,grid=r==0 ? grid : null,cells=new List<WordCell>()};
                        var cells=Visible(rows[r],w).Where(e=>e.Name==w+"tc").ToArray();
                        for(int c=0;c<cells.Length;c++) {
                            var cell=cells[c]; var pr=cell.Element(w+"tcPr");
                            var parts=Blocks(cell,w,formatting,media).Select(b=>b.Item1).ToArray();
                            var target=new WordCell {text=String.Join("\n",parts.Select(p=>p.text)), span=1,edges=new WordEdge[4]};
                            var jc=cell.Elements(w+"p").Elements(w+"pPr").Elements(w+"jc").FirstOrDefault();
                            target.align=jc==null ? null : (string)jc.Attribute(w+"val");
                            var cb=pr==null ? null : pr.Element(w+"tcBorders");
                            var side=new[]{"top","right","bottom","left"};
                            string[] defaults={r==0 ? "top":"insideH", c==cells.Length-1 ? "right":"insideV",r==rows.Length-1 ? "bottom":"insideH",c==0 ? "left":"insideV"};
                            for(int i=0;i<4;i++) target.edges[i]=WordEdge.Read((cb==null ? null : cb.Element(w+side[i])) ??
                                (borders==null ? null : borders.Element(w+defaults[i])),w);
                            if(pr!=null) {
                                var sh=pr.Element(w+"shd"); var span=pr.Element(w+"gridSpan"); var merge=pr.Element(w+"vMerge");
                                target.fill=sh==null ? null : WordEdge.Color((string)sh.Attribute(w+"fill"));
                                if(span!=null) target.span=Math.Max(1,Math.Min(128,(int?)span.Attribute(w+"val") ?? 1));
                                if(merge!=null) target.merge=(string)merge.Attribute(w+"val") ?? "continue";
                            }
                            int offset=0;
                            foreach(var p in parts) {
                                if(p.visuals!=null) foreach(var v in p.visuals) {
                                    if(target.visuals==null) target.visuals=new List<WordVisual>();
                                    v.at+=offset; target.visuals.Add(v);
                                }
                                offset+=p.text.Length+1;
                            }
                            result.cells.Add(target);
                        }
                        result.text=String.Join("\t",result.cells.Select(c=>c.text));
                        yield return Tuple.Create(result,(XElement)null);
                    }
                }
            }
        }
    }
}
