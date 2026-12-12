using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace Urtzi {
    static class PdfText {
        const int EndOfChunks = unchecked((int)0x80041700);
        const int NoMoreText = unchecked((int)0x80041701);
        const int LastText = 0x41709;
        const int Password = unchecked((int)0x8004170B);
        static readonly Guid Storage = new Guid("b725f130-47ef-101a-a5f1-02608c9eebac");

        [StructLayout(LayoutKind.Sequential)]
        struct Property { public uint kind; public IntPtr value; }
        [StructLayout(LayoutKind.Sequential)]
        struct FullProperty { public Guid set; public Property property; }
        [StructLayout(LayoutKind.Sequential)]
        struct Chunk {
            public uint id, breakType, flags, locale;
            public FullProperty attribute;
            public uint source, start, length;
        }
        [ComImport, Guid("89BCB740-6119-101A-BCB7-00DD010655AF"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFilter {
            [PreserveSig] int Init(uint flags, uint count, [In] ref FullProperty attributes, out uint outputFlags);
            [PreserveSig] int GetChunk(out Chunk chunk);
            [PreserveSig] int GetText(ref uint count, IntPtr buffer);
        }
        [ComImport, Guid("00000109-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IPersistStream {
            void GetClassID(out Guid id);
            [PreserveSig] int IsDirty();
            void Load(IStream stream);
        }
        [ComImport, Guid("b824b49d-22ac-4161-ac8a-9916e8fa3f7f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IInitializeWithStream { void Initialize(IStream stream, uint mode); }
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true, PreserveSig = false)]
        static extern void SHCreateStreamOnFileEx(string path, uint mode, uint attributes,
            [MarshalAs(UnmanagedType.Bool)] bool create, IStream template, out IStream stream);

        static void Check(int hr) {
            if (hr == Password) throw new InvalidDataException("암호로 보호된 PDF입니다.");
            if (hr < 0) throw new InvalidDataException(String.Format("Windows PDF 필터가 본문을 읽지 못했습니다 (0x{0:X8}).", hr));
        }
        public static string Read(string path) {
            var cls = Type.GetTypeFromCLSID(new Guid("6C337B26-3E38-4F98-813B-FBA18BAB64F5"));
            object handler;
            try { handler = Activator.CreateInstance(cls); }
            catch (COMException e) { throw new InvalidDataException("Windows PDF 텍스트 필터를 시작할 수 없습니다.", e); }
            IStream stream = null;
            try {
                SHCreateStreamOnFileEx(Path.GetFullPath(path), 0x20, 0, false, null, out stream);
                var initializer = handler as IInitializeWithStream;
                if (initializer != null) initializer.Initialize(stream, 0);
                else ((IPersistStream)handler).Load(stream);
                var filter = (IFilter)handler;
                int result;
                var contents = new FullProperty { set = Storage, property = new Property { kind = 1, value = new IntPtr(19) } };
                uint flags;
                Check(filter.Init(1 | 2 | 4 | 8, 1, ref contents, out flags));
                const int capacity = 4096;
                IntPtr buffer = Marshal.AllocCoTaskMem(capacity * 2);
                try {
                    var text = new StringBuilder();
                    Chunk chunk;
                    int pages = 0;
                    while ((result = filter.GetChunk(out chunk)) != EndOfChunks) {
                        Check(result);
                        if ((chunk.flags & 1) == 0 || chunk.attribute.set != Storage ||
                            chunk.attribute.property.kind != 1 || chunk.attribute.property.value.ToInt64() != 19) continue;
                        // One text chunk per page (an empty one for a page without text): a form feed
                        // between pages lets the reader tell where each page starts (PdfPages.cs).
                        bool first = pages == 0;
                        if (pages++ > 0) text.Append('\f');
                        do {
                            uint length = capacity;
                            result = filter.GetText(ref length, buffer);
                            if (result == NoMoreText) break;
                            Check(result);
                            if (length > capacity) throw new InvalidDataException("PDF 필터의 문자 수가 올바르지 않습니다.");
                            if (length == 0) break;
                            string piece = Marshal.PtrToStringUni(buffer, (int)length).TrimEnd('\0').Replace('\f', '\n');
                            if (piece.Length == 0) continue;
                            if (first && text.Length > 0 && chunk.breakType != 0) {
                                if (chunk.breakType >= 3 && text[text.Length - 1] != '\n' && text[text.Length - 1] != '\r') text.Append('\n');
                                else if (chunk.breakType < 3 && !Char.IsWhiteSpace(text[text.Length - 1]) && !Char.IsWhiteSpace(piece[0])) text.Append(' ');
                            }
                            text.Append(piece);
                            if(text.Length>PdfWorker.MaxCharacters) throw new InvalidDataException("PDF 본문이 400만 자를 넘습니다.");
                            first = false;
                        } while (result != LastText);
                    }
                    string body = text.ToString().Replace('\u2029', '\n').Replace('\u2028', '\n');
                    if (String.IsNullOrWhiteSpace(body))
                        throw new InvalidDataException("추출할 본문 글자가 없습니다. 스캔 PDF라면 먼저 OCR로 텍스트 층을 추가하세요.");
                    return body;
                } finally { Marshal.FreeCoTaskMem(buffer); }
            } catch (COMException e) {
                Check(e.ErrorCode);
                throw;
            } finally {
                Marshal.FinalReleaseComObject(handler);
                if (stream != null) Marshal.ReleaseComObject(stream);
            }
        }
    }
}
