// Ascent: recognising what the player typed as one of the day's names, before anything is committed.
// What the player learns from this step is only "recognised as X" / "did you mean X?" / "not in today's guide": never
// which conditions X meets (that is only revealed once the pick is committed, so typing can't be used to preview).
// Normalisation matches the server's private.norm (supabase/0002): lower case, accents removed, "&" as "and",
// apostrophes dropped, everything else not a letter or digit a space, and a leading "a", "an", "the" or "some" ignored.
(function (root) {
  "use strict";
  const norm = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^(a|an|the|some) /, "");
  // Other forms people type for the same name: plural and singular, and common US/UK spelling differences.
  function forms(k) {
    const out = new Set([k]), w = k.split(" "), last = w[w.length - 1], head = w.slice(0, -1).join(" "), j = x => (head ? head + " " : "") + x;
    if (/ies$/.test(last)) out.add(j(last.slice(0, -3) + "y"));
    if (/(s|x|z|ch|sh|o)es$/.test(last)) out.add(j(last.slice(0, -2)));
    if (/s$/.test(last) && !/ss$/.test(last)) out.add(j(last.slice(0, -1)));
    if (/[^aeiou]y$/.test(last)) out.add(j(last.slice(0, -1) + "ies")); else if (/(s|x|z|ch|sh)$/.test(last)) out.add(j(last + "es")); else out.add(j(last + "s"));
    for (const [a, b] of [["colour", "color"], ["our", "or"], ["ise", "ize"], ["yse", "yze"], ["tre", "ter"], ["ogue", "og"], ["ae", "e"], ["oe", "e"], ["ll", "l"]]) {
      if (k.includes(a)) out.add(k.split(a).join(b));
    }
    return [...out];
  }
  function editCost(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i), prev2 = null;
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let low = i;
      for (let j = 1; j <= b.length; j++) {
        let c = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c = Math.min(c, prev2[j - 2] + 1);   // swapped letters
        cur.push(c); if (c < low) low = c;
      }
      if (low > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  // The day's names: [{ answer_id, name, canon }] -> a matcher.
  function create(names) {
    const index = new Map();      // key -> name entry (first listed wins)
    for (const n of names) { const k = norm(n.name); if (k && !index.has(k)) index.set(k, n); }
    const variants = new Map();   // plural/spelling forms -> entry, only where they don't collide with a real name
    for (const [k, n] of index) for (const f of forms(k)) if (!index.has(f) && !variants.has(f)) variants.set(f, n);
    const keys = [...index.keys()];
    return {
      // -> { status: "ok", entry } | { status: "suggest", entry } | { status: "unknown" } | { status: "empty" }
      judge(text) {
        const k = norm(text);
        if (!k) return { status: "empty" };
        if (index.has(k)) return { status: "ok", entry: index.get(k), exact: true };
        if (variants.has(k)) return { status: "ok", entry: variants.get(k) };
        for (const f of forms(k)) if (index.has(f)) return { status: "ok", entry: index.get(f) };
        // A slip: one letter off (two for long names), the only close name, sharing the first letter.
        const max = k.length >= 9 ? 2 : k.length >= 4 ? 1 : 0;
        if (!max) return { status: "unknown" };
        let best = null, bestCost = max + 1, tie = false;
        for (const key of keys) {
          if (key[0] !== k[0] || Math.abs(key.length - k.length) > max) continue;
          const c = editCost(k, key, max);
          if (c < bestCost) { best = key; bestCost = c; tie = false; } else if (c === bestCost && best && index.get(key).answer_id !== index.get(best).answer_id) tie = true;
        }
        if (best && bestCost <= max && !tie) return { status: "suggest", entry: index.get(best) };
        return { status: "unknown" };
      },
      size: index.size,
    };
  }
  const API = { norm, forms, editCost, create };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.AscentMatch = API;
})(typeof window !== "undefined" ? window : globalThis);
