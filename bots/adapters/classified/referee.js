/* Classified referee — the rules worked out again from what the screen shows, and compared with
   what the app says. Written from the rulebook, never from the app's code:
     - Classified core book (CLAUDE.md §3 System Profile, the verified transcription of the book);
     - the printed Mythic Fate Chart, read from tests/fixtures/fate-chart.json (the transcription
       of the printed image, S1) — not from data-solo.js;
     - the printed Scene Adjustment table and scene test (CLAUDE.md §3.20.1).
   The tables below are restated from the book so a planted bug in the app's own copy or its
   lookup is caught here. Each check returns findings: [{ type: "rules", message, detail }]. */
const path = require("path");
const CHART = require(path.join(__dirname, "..", "..", "..", "tests", "fixtures", "fate-chart.json"));

const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
const bad = (message, detail = "") => [{ type: "rules", message, detail }];

/* ---------------------------------------------------------------- Classified, Ch.1 */

// Difficulty Factor ladder: ½, 1, 2 … 10, base 5, higher is easier; modifiers move one step and
// never leave the ladder.
const LADDER = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
function step(df, steps) {
  const i = LADDER.indexOf(Number(df));
  if (i < 0) return null;
  return LADDER[Math.max(0, Math.min(LADDER.length - 1, i + steps))];
}

// Success Chance = Base Chance (capped at 30) × Difficulty Factor; DF ½ rounds down; max 300.
function successChance(base, df) {
  const b = Math.min(30, Math.max(0, Math.floor(base)));
  return Math.min(300, df === 0.5 ? Math.floor(b / 2) : b * df);
}

// The Success Quality Table, row by row. For row n = ceil(SC/10): Superb 1..n, Great to 2n,
// Good to 5n (never past the row's top), Fair to the top (SC up to 100, else 99). A 100 always
// fails. The two typesetting slips (R2, R3) are the book's, not the rule.
function quality(roll, sc) {
  if (roll >= 100) return 5;
  const s = Math.max(1, Math.min(300, Math.floor(sc)));
  const n = Math.min(30, Math.max(1, Math.ceil(s / 10)));
  const goodTop = Math.min(5 * n, s <= 100 ? s : 98);
  const fairTop = s <= 100 ? Math.min(s, 99) : 99;
  if (roll <= n) return 1;
  if (roll <= 2 * n) return 2;
  if (roll <= goodTop) return 3;
  if (roll <= fairTop) return 4;
  return 5;
}

const QNAME = { 1: "Superb", 2: "Great", 3: "Good", 4: "Fair", 5: "Failure" };

/** The roll dialog before the dice: the Difficulty Factor it will roll at, and the chance shown. */
function rollSetup(s, { wound }) {
  const out = [];
  if (!s) return out;
  const base = num(s.base), df = num(s.df), eff = num(s.effective), sc = num(s.sc), auto = num(s.auto) || 0;
  // Standing conditions: a wound's printed penalty (Light −1, Medium −2, Heavy and Incapacitated −3).
  const standing = { none: 0, stun: 0, light: -1, medium: -2, heavy: -3, incap: -3 }[wound || "none"] ?? 0;
  if (wound && auto !== standing) out.push(...bad(`Standing penalty on the roll is ${auto}, but a ${wound} wound carries ${standing}`, `wound ${wound}`));
  const want = step(df, auto + (s.untrained === "1" ? -3 : 0));
  if (want !== null && eff !== want) out.push(...bad(`Difficulty Factor ${df} with ${auto} standing${s.untrained === "1" ? " and untrained −3" : ""} should be ${want}, the dialog rolls at ${eff}`, s.label));
  const wantSc = successChance(base, eff);
  if (sc !== wantSc) out.push(...bad(`Base ${base} × DF ${eff} should be Success Chance ${wantSc}, the dialog shows ${sc}`, s.label));
  return out;
}

/** A rolled result: the chance it was rolled at, the Quality, and any Hero Point shift. */
function rollResult(r) {
  const out = { sc: [], quality: [], hundred: [], hero: [], ladder: [], cap: [] };
  if (!r) return out;
  const roll = num(r.roll), base = num(r.base), df = num(r.df), sc = num(r.sc), startdf = num(r.startdf), steps = num(r.steps);
  if (base > 30) out.cap.push(...bad(`Base Chance ${base} is over the cap of 30`, r.label));
  if (startdf !== null && steps !== null) {
    const want = step(startdf, steps);
    if (want !== null && want !== df) out.ladder.push(...bad(`DF ${startdf} moved ${steps} steps should land on ${want}, the result says ${df}`, r.label));
  }
  const wantSc = successChance(base, df);
  if (sc !== wantSc) out.sc.push(...bad(`Base ${base} × DF ${df} = ${wantSc}, the result says Success Chance ${sc}`, r.label));
  const wantQ = quality(roll, wantSc);
  const baseQ = num(r.basequality);
  if (roll >= 100 && baseQ !== 5) out.hundred.push(...bad(`A d100 of 100 always fails; the app gave ${QNAME[baseQ]}`, `SC ${sc}`));
  else if (baseQ !== wantQ) out.quality.push(...bad(`Rolled ${roll} against Success Chance ${wantSc}: the table says ${QNAME[wantQ]}, the app says ${QNAME[baseQ]}`, r.label));
  const spent = num(r.herospent) || 0, q = num(r.quality);
  if (q !== Math.max(1, baseQ - spent)) out.hero.push(...bad(`${spent} Hero Point(s) should move ${QNAME[baseQ]} to ${QNAME[Math.max(1, baseQ - spent)]}, the app shows ${QNAME[q]}`, r.label));
  return out;
}

/** Hero Points earned on a check (Adventurous, the book's default): 1 on a Superb, never on Fire
 *  Combat or Hand-to-Hand, never on a Superb bought with Hero Points. */
function heroEarn({ quality: q, spent, combat, before, after }) {
  // `before` is read off the result once any spend is made, so only the award moves it.
  const earns = !combat && !spent && q === 1;
  const want = before + (earns ? 1 : 0);
  if (after !== want) return bad(`Hero Points went ${before} → ${after} on a ${QNAME[q]}${combat ? " combat" : ""} roll${spent ? ` with ${spent} spent` : ""}; Adventurous style says ${want}`);
  return [];
}

/* ---------------------------------------------------------------- Classified, Ch.7 */

// Wound Rank Table: Success Quality × Damage Rank.
const WOUND_TABLE = {
  1: "light medium medium heavy heavy incap incap killed killed killed killed killed",
  2: "light light medium medium heavy heavy incap incap killed killed killed killed",
  3: "stun stun light light light medium medium heavy incap incap incap incap",
  4: "stun stun stun stun light light light light light light medium heavy",
};
const RANKS = "ABCDEFGHIJKL".split("");
const ORDER = ["none", "stun", "light", "medium", "heavy", "incap", "killed"];
// Wound Rank Accumulation: old wound × new wound.
const ACCUM = {
  light: { light: "medium", medium: "heavy", heavy: "incap", incap: "incap" },
  medium: { light: "heavy", medium: "incap", heavy: "incap", incap: "killed" },
  heavy: { light: "incap", medium: "incap", heavy: "killed", incap: "killed" },
  incap: { light: "incap", medium: "killed", heavy: "killed", incap: "killed" },
};

function damage(d) {
  if (!d) return [];
  const q = num(d.quality), dr = d.dr, bonus = num(d.bonus) || 0;
  let want = "none";
  if (q < 5 && dr && RANKS.includes(dr)) {
    want = WOUND_TABLE[q].split(" ")[RANKS.indexOf(dr)];
    if (bonus) want = ORDER[Math.min(6, ORDER.indexOf(want) + bonus)];
  }
  if (q < 5 && !dr) return [];        // an action that deals no damage (a pin, a throw)
  if (d.wound !== want) return bad(`${QNAME[q]} with Damage Rank ${dr || "—"}${bonus ? ` and +${bonus} Wound Ranks` : ""} is a ${want} wound; the app says ${d.wound}`);
  return [];
}

function accumulate(was, incoming) {
  if (!incoming || incoming === "none") return was || "none";
  if (incoming === "killed") return "killed";
  if (incoming === "stun") return was && was !== "none" ? was : "none";   // a Stun never worsens a wound (A6)
  if (!was || was === "none" || was === "stun") return incoming;
  if (was === "killed") return "killed";
  return ACCUM[was][incoming];
}

function accumulation(a) {
  if (!a) return [];
  const want = accumulate(a.was, a.incoming);
  if (a.after !== want) return bad(`${a.was} plus a new ${a.incoming} should be ${want} on the accumulation table; the app says ${a.after}`);
  return [];
}

/** Hand-to-Hand base Difficulty Factor is 5 minus the target's Speed (a fixed-DF action excepted). */
function hthDF(setup, result) {
  if (!setup || setup.hth !== "1" || !result) return [];
  if (setup.action === "stand") return [];
  const want = 5 - (num(setup.targetspeed) || 0);
  if (num(result.startdf) !== want) return bad(`Hand-to-Hand against Speed ${setup.targetspeed} starts at DF ${want}; the roll started at ${result.startdf}`);
  return [];
}

/* ---------------------------------------------------------------- Mythic */

/** Fate Chart: the printed cell for these odds at this Chaos Factor, then the band the d100 lands in. */
function fate(f) {
  const out = { target: [], answer: [], event: [] };
  if (!f || f.mechanic !== "chart") return out;
  const chaos = num(f.chaos), roll = num(f.roll);
  const row = CHART.chart[f.odds];
  if (!row || chaos < 1 || chaos > 9) { out.target.push(...bad(`Fate asked at odds "${f.odds}" and Chaos Factor ${chaos}, which the printed chart has no cell for`)); return out; }
  const [exYes, target, exNo] = row[chaos - 1];
  if (num(f.target) !== target) out.target.push(...bad(`The printed chart gives ${f.odds} at Chaos Factor ${chaos} a target of ${target}; the app used ${f.target}`));
  const want = exYes !== null && roll <= exYes ? "exceptionalYes" : roll <= target ? "yes" : exNo !== null && roll >= exNo ? "exceptionalNo" : "no";
  if (f.answer !== want) out.answer.push(...bad(`Fate d100 ${roll} against ${exYes ?? "x"}/${target}/${exNo ?? "x"} is ${want}; the app says ${f.answer}`, `${f.odds}, Chaos Factor ${chaos}`));
  // Random Event: doubles 11–99 whose digit is at or under the Chaos Factor (S3).
  const doubles = roll >= 11 && roll <= 99 && roll % 11 === 0;
  const wantEvent = doubles && Math.floor(roll / 10) <= chaos;
  if ((f.event === "1") !== wantEvent) out.event.push(...bad(`Fate d100 ${roll} at Chaos Factor ${chaos} ${wantEvent ? "fires" : "does not fire"} a Random Event; the app ${f.event === "1" ? "fired one" : "did not"}`));
  return out;
}

/** Scene test: d10 over the Chaos Factor is the expected scene; at or under, odd alters and even interrupts. */
function sceneTest(t) {
  if (!t) return [];
  const roll = num(t.roll), chaos = num(t.chaos);
  const want = roll > chaos ? "expected" : roll % 2 === 1 ? "altered" : "interrupt";
  if (t.kind !== want) return bad(`Scene test d10 ${roll} against Chaos Factor ${chaos} is ${want}; the app says ${t.kind}`);
  return [];
}

// Scene Adjustment table (printed): 1–6 one adjustment each; 7–10 make two adjustments.
const ADJ = ["Remove A Character", "Add A Character", "Reduce/Remove An Activity", "Increase An Activity", "Remove An Object", "Add An Object"];
function sceneAdjust(a) {
  if (!a) return [];
  const rolls = String(a.rolls || "").split(",").filter(Boolean).map(Number);
  const names = String(a.names || "").split("|").filter(Boolean);
  if (!rolls.length) return bad("An altered scene showed no Scene Adjustment roll");
  let want;
  if (rolls[0] <= 6) want = [ADJ[rolls[0] - 1]];
  else {
    // Make 2 Adjustments: two different ones, a further 7–10 or a repeat rolled again (SA14).
    want = [];
    for (const r of rolls.slice(1)) { if (want.length >= 2) break; if (r >= 7) continue; const n = ADJ[r - 1]; if (!want.includes(n)) want.push(n); }
  }
  if (names.join("|") !== want.join("|")) return bad(`Scene Adjustment d10s ${rolls.join(", ")} give ${want.join(" + ") || "nothing"}; the app shows ${names.join(" + ")}`);
  return [];
}

/** Chaos Factor: −1 when the character was in control, +1 when not; 1–9, clamped. */
function chaosStep(c) {
  if (!c) return [];
  const from = num(c.from), to = num(c.to);
  let want = Math.max(1, Math.min(9, from + (c.control === "yes" ? -1 : 1)));
  if (c.stale === "1") want = Math.max(1, Math.min(9, want + 1));
  if (to !== want) return bad(`Chaos Factor ${from}, ${c.control === "yes" ? "in control" : "not in control"}${c.stale === "1" ? " and a cold case" : ""}, should go to ${want}; the app offers ${to}`);
  return [];
}

module.exports = { num, step, successChance, quality, rollSetup, rollResult, heroEarn, damage, accumulate, accumulation, hthDF, fate, sceneTest, sceneAdjust, chaosStep, QNAME };
