// Ascent rules: which of a puzzle's six conditions a name meets, and how much altitude a set of picks earns.
// One implementation shared by the game, Deeple Studio, the puzzle checker (tools/ascent/solve.cjs) and the tests.
// Works in the browser (window.AscentRules) and in Node (module.exports).
(function (root) {
  "use strict";
  const PER_HOLD = 1000, HOLDS = 6, PICKS = 3;

  // Letters of a name for letter conditions: accents folded, case ignored, only a-z counted ("Côte d'Ivoire" ->
  // "cotedivoire"). The name judged is the one the player committed: the listed name or listed other name they typed.
  const fold = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/œ/g, "oe");
  const letters = s => fold(s).replace(/[^a-z]/g, "");
  const words = s => fold(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const VOWELS = new Set("aeiou");

  // Condition types. Each takes the condition (its arguments) and the answer (name as committed, plus facts).
  // Letter conditions are deterministic; "fact" conditions read the answer bank (each fact verified by an editor).
  const TYPES = {
    starts_with: { label: "Starts with", args: ["letters"], test: (c, a) => [...fold(c.letters)].some(l => letters(a.name).startsWith(l)), text: c => `Starts with ${list(c.letters)}` },
    ends_with: { label: "Ends with", args: ["letters"], test: (c, a) => [...fold(c.letters)].some(l => letters(a.name).endsWith(l)), text: c => `Ends with ${list(c.letters)}` },
    contains: { label: "Contains the letter", args: ["letters"], test: (c, a) => [...fold(c.letters)].every(l => letters(a.name).includes(l)), text: c => `Contains the letter${c.letters.length > 1 ? "s" : ""} ${list(c.letters, "and")}` },
    lacks: { label: "Has no", args: ["letters"], test: (c, a) => [...fold(c.letters)].every(l => !letters(a.name).includes(l)), text: c => `Has no ${list(c.letters, "or")}` },
    contains_seq: { label: "Contains the sequence", args: ["seq"], test: (c, a) => letters(a.name).includes(letters(c.seq)), text: c => `Contains “${fold(c.seq).toUpperCase()}”` },
    length_min: { label: "At least N letters", args: ["n"], test: (c, a) => letters(a.name).length >= +c.n, text: c => `${c.n} or more letters` },
    length_max: { label: "At most N letters", args: ["n"], test: (c, a) => letters(a.name).length <= +c.n, text: c => `${c.n} letters or fewer` },
    length_eq: { label: "Exactly N letters", args: ["n"], test: (c, a) => letters(a.name).length === +c.n, text: c => `Exactly ${c.n} letters` },
    double_letter: { label: "A double letter", args: [], test: (c, a) => /(.)\1/.test(letters(a.name)), text: () => "Has a double letter (like the OO in moon)" },
    vowels_min: { label: "At least N vowels", args: ["n"], test: (c, a) => [...letters(a.name)].filter(x => VOWELS.has(x)).length >= +c.n, text: c => `${c.n} or more vowels (A E I O U)` },
    words_min: { label: "At least N words", args: ["n"], test: (c, a) => words(a.name).length >= +c.n, text: c => `${c.n} or more words` },
    same_ends: { label: "Starts and ends with the same letter", args: [], test: (c, a) => { const w = letters(a.name); return w.length > 1 && w[0] === w[w.length - 1]; }, text: () => "Starts and ends with the same letter" },
    fact: { label: "A fact about it", args: ["key"], test: (c, a) => !!(a.facts && a.facts[c.key] === true), text: c => c.text || c.key },
  };
  const list = (s, join = "or") => { const L = [...fold(s).toUpperCase()]; return L.length <= 1 ? L.join("") : L.slice(0, -1).join(", ") + ` ${join} ` + L[L.length - 1]; };

  // The conditions a committed name meets, as a 6-bit mask (bit i = condition i).
  function mask(puzzle, answer, name) {
    const a = { name: name || answer.name, facts: answer.facts || {} };
    let m = 0;
    puzzle.conditions.forEach((c, i) => { const t = TYPES[c.type]; if (t && t.test(c, a)) m |= 1 << i; });
    return m;
  }
  const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };
  // Altitude for a sequence of picks (masks): each condition counts once, the first time it is met.
  function climb(masks) {
    let held = 0; const steps = [];
    for (const m of masks) { const fresh = m & ~held; steps.push({ mask: m, fresh, gain: bits(fresh) * PER_HOLD, repeat: m & held }); held |= m; }
    return { held, altitude: bits(held) * PER_HOLD, holds: bits(held), steps, summit: held === (1 << HOLDS) - 1 };
  }
  const conditionText = c => c.text || (TYPES[c.type] ? TYPES[c.type].text(c) : c.type);

  const API = { PER_HOLD, HOLDS, PICKS, TYPES, fold, letters, words, mask, bits, climb, conditionText };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.AscentRules = API;
})(typeof window !== "undefined" ? window : globalThis);
