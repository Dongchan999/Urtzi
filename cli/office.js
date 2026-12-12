'use strict';
// Word (.docx) and PDF files are read by the Windows app's own readers, never by a second
// copy of them here: src/WordText.cs gives the Word rows (engine/word-pages.js joins them
// into the reading text) and src/PdfWorker.cs gives the PDF text view's text. So a character
// address (docs/ADDRESS.md) means the same characters in Urtzi.exe and for an AI.
// Urtzi.exe --mcp replaces this file with host functions (mcp/chakra-host.js); under Node
// there is no such reader, and these say so.
function unavailable(what) {
  const e = new Error(what + ' files are read by the Windows app (Urtzi.exe); the command line reads html, svg, txt, xlsx and hwpx');
  e.usage = true;
  return e;
}
module.exports = {
  available: false,
  // [{paragraphs:[{text, cells?, table?, visuals?}, …]}, …] as src/WordText.cs reads them.
  wordSections() { throw unavailable('Word (.docx)'); },
  // { text, starts }: the text view's text (one line break between pages) and where each page starts.
  pdfText() { throw unavailable('PDF'); },
};
