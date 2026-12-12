// Bridge between Urtzi.exe and the editor core. Same host globals as native-document.js
// (measureNative, clusterNative, isLetter). Every function returns a string for .NET.
var nativeEdit = (function (engine) {
  'use strict';
  var ed = null, widths = new Map();
  function measure(font, word) {
    var cache = widths.get(font);
    if (!cache) { cache = new Map(); widths.set(font, cache); }
    var v = cache.get(word);
    if (v === undefined) { v = typeof UrtziFont !== 'undefined' ? UrtziFont.hostWidth(font, word, measureNative) : measureNative(font, word); cache.set(word, v); }
    return v;
  }
  measure.clusters = function (word) { return JSON.parse(clusterNative(word)); };
  measure.isLetter = function (ch) { return isLetter(ch.codePointAt(0)) === 1; };
  function need() { if (!ed) throw new Error('editor is not open'); return ed; }
  function done() { return ''; }
  return {
    open: function (text, width) {
      ed = UrtziEdit.create({ engine: engine, measure: measure, text: text, width: width,
        style: { fontFamily: 'Malgun Gothic', fontSize: 16, lineHeight: 26, padding: 24 } });
      return done();
    },
    key: function (name, shift, ctrl, page) { return need().key(name, { shift: !!shift, ctrl: !!ctrl, page: page }) ? '1' : ''; },
    insert: function (s) { need().insert(s); return done(); },
    compose: function (s) { need().compose(s); return done(); },
    commit: function (s) { need().commit(s); return done(); },
    cancel: function () { need().cancel(); return done(); },
    pointer: function (x, y, extend, clicks) { need().pointer(x, y, { extend: !!extend, clicks: clicks }); return done(); },
    drag: function (x, y) { need().drag(x, y); return done(); },
    undo: function () { return need().undo() ? '1' : ''; },
    redo: function () { return need().redo() ? '1' : ''; },
    selected: function () { return need().selectedText(); },
    cut: function () { return need().cut(); },
    text: function () { return need().text; },
    dirty: function () { return need().dirty ? '1' : ''; },
    markSaved: function () { need().markSaved(); return done(); },
    // Find and replace (src/EditFind.cs). JSON out; '' when nothing matches.
    find: function (query, matchCase, wholeWord, backward, incremental) {
      var r = need().find(query, { matchCase: !!matchCase, wholeWord: !!wholeWord, backward: !!backward, incremental: !!incremental });
      return r ? JSON.stringify(r) : '';
    },
    replaceNext: function (query, replacement, matchCase, wholeWord) {
      return JSON.stringify(need().replaceNext(query, replacement, { matchCase: !!matchCase, wholeWord: !!wholeWord }));
    },
    replaceAll: function (query, replacement, matchCase, wholeWord) {
      return String(need().replaceAll(query, replacement, { matchCase: !!matchCase, wholeWord: !!wholeWord }));
    },
    highlight: function (query, matchCase, wholeWord) { need().highlight(query, { matchCase: !!matchCase, wholeWord: !!wholeWord }); return done(); },
    layout: function (width, top, height) {
      var e = need(); e.setWidth(width);
      var f = e.layout({ top: top, height: height });
      return JSON.stringify({ height: f.height, commands: f.commands, caret: f.caret, composing: f.composing, dirty: e.dirty,
        length: e.text.length, selected: Math.abs(e.selection.caret - e.selection.anchor), version: f.version,
        hits: f.hits == null ? -1 : f.hits, hitIndex: f.hitIndex || 0 });
    },
  };
})(UrtziEngine);
