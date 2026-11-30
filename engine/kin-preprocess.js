// Optional offline preprocessor. Only its fixed string labels enter layoutBoard.
(function (root) {
  'use strict';
  function terms(text) {
    const tokens = String(text || '').replace(/[A-Z]/g, c => c.toLowerCase()).match(/[가-힣]+|[a-z0-9]+/g) || [];
    const words = new Set();
    for (let word of tokens) {
      if (/^[가-힣]{3,}$/.test(word)) {
        const stem = word.replace(/(으로|에서|에게|처럼|까지|부터|은|는|이|가|을|를|의|에|와|과)$/, '');
        if (stem.length >= 2) word = stem;
      }
      if (word.length >= 2) words.add(word);
    }
    return words;
  }
  function inferKin(cards) {
    const rows = cards.map(c => ({id:c.id, words:terms(c.text), kin:c.kin || ''}));
    rows.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const byId = new Map(), used = new Set(rows.map(r => r.kin));
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i];
      if (typeof a.id !== 'string' || !a.id || byId.has(a.id)) throw new Error('unique card id required');
      byId.set(a.id,a);
      if (a.kin) continue;
      let best = null, max = 0;
      for (const b of rows) {
        // Explicit labels can seed a group. Untagged seeds are considered in ID order.
        if (a === b || (!b.kin && b.id >= a.id)) continue;
        let overlap = 0;
        for (const w of a.words) if (b.words.has(w)) overlap++;
        const score = overlap / (a.words.size + b.words.size - overlap || 1);
        if (overlap >= 2 && score >= 0.28 && score > max) { best = b; max = score; }
      }
      if (best) {
        if (!best.kin) {
          let name = 'auto/' + best.id;
          while (used.has(name)) name += '~';
          best.kin = name; used.add(name);
        }
        a.kin = best.kin;
      }
    }
    return cards.map(c => Object.assign({}, c, {kin:byId.get(c.id).kin || null}));
  }
  // terms: the words a card is compared by (side-panes.js labels topics with them).
  function termList(text) { return Array.from(terms(text)); }
  if (root) root.UrtziKin = {inferKin, terms:termList};
  if (typeof module !== 'undefined' && module.exports) module.exports = {inferKin, terms:termList};
})(typeof window !== 'undefined' ? window : this);
