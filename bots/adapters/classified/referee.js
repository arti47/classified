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
  if (incoming === "stun") return was && was !== "none" ? was : "stun";   // a Stun never worsens a wound (A6); on the unhurt it lands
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


/* ---------------------------------------------------------------- Classified, the rest of the book
   Restated from the book's tables (CLAUDE.md §3, the verified transcription), not read from the
   app, so a planted fault in the app's copy or its lookup disagrees with them. */

const DR = "ABCDEFGHIJKL".split("");
const drShift = (r, n) => { const i = DR.indexOf(r); if (i < 0) return null; const j = i + n; return j < 0 ? null : DR[Math.min(11, j)]; };
// Hand-to-Hand Damage Rank by Strength: under 9 A, 9–13 B, 14–15 C (Ch.2).
const hthBase = (str) => (str < 9 ? "A" : str <= 13 ? "B" : "C");

/** Damage Rank shifts: close (and point-blank) +1, long −1, silencer −1, hollow point +1, burst
 *  uses the burst rank; Hand-to-Hand from Strength plus the weapon's bonus, a kick +1. Below A is
 *  no effect, above L stays L (A7). */
function damageRankShifts(a) {
  if (!a) return [];
  let want;
  if (a.hth === "1") {
    if (a.weapondr) want = a.weapondr;
    else want = drShift(hthBase(num(a.str)), (num(a.drbonus) || 0) + (a.action === "kick" ? 1 : 0));
  } else {
    let dr = a.burst === "1" && a.weapondrburst ? a.weapondrburst : a.weapondr;
    let n = 0;
    if (a.range === "close" || a.range === "point") n += 1;
    if (a.range === "long") n -= 1;
    if (a.silencer === "1") n -= 1;
    if (a.hollow === "1") n += 1;
    want = drShift(dr, n);
  }
  if ((want || "") !== (a.dr || "")) return bad(`${a.hth === "1" ? `Hand-to-Hand at Strength ${a.str}` : `Weapon Damage Rank ${a.weapondr}`} with ${a.range || a.action}${a.silencer === "1" ? ", silencer" : ""}${a.hollow === "1" ? ", hollow points" : ""} is Damage Rank ${want || "none"}; the app says ${a.dr || "none"}`);
  return [];
}

/** Misfire: a roll inside the weapon's printed Misfire range jams it; a 100 in Fire Combat wrecks it. */
function misfire(d) {
  if (!d || d.firearm !== "1") return [];
  const roll = num(d.roll);
  const [lo, hi] = String(d.mis || "").split("-").map(Number);
  const jam = !!d.mis && roll >= lo && roll <= (hi || lo);
  const out = [];
  if ((d.jammed === "1") !== jam) out.push(...bad(`A d100 of ${roll} against Misfire range ${d.mis || "none"} ${jam ? "jams" : "does not jam"} the weapon; the app ${d.jammed === "1" ? "jammed it" : "did not"}`));
  if ((d.wrecked === "1") !== (roll === 100)) out.push(...bad(`A Fire Combat d100 of ${roll} ${roll === 100 ? "wrecks" : "does not wreck"} the weapon; the app ${d.wrecked === "1" ? "wrecked it" : "did not"}`));
  return out;
}

// Body armour: Damage Rank steps off by what struck (firearm / cutting / blunt), Ch.7.
const ARMOUR = {
  lvl1: { firearm: 2, cutting: 1, blunt: 0 }, lvl2: { firearm: 3, cutting: 2, blunt: 1 }, lvl3: { firearm: 4, cutting: 3, blunt: 2 },
  lvl4: { firearm: 5, cutting: 5, blunt: 5 }, mesh: { firearm: 2, cutting: 0, blunt: 0 }, bespoke: { firearm: 3, cutting: 2, blunt: 1 },
  eod: { firearm: 6, cutting: 6, blunt: 6 }, raincoat: { firearm: 3, cutting: 2, blunt: 1 },
};
const KIND_COLUMN = { firearm: "firearm", cutting: "cutting", blunt: "blunt", bare: "blunt" };

/** A hit on the agent before the reductions: armour off the Damage Rank (never against a Targeted
 *  Blow or Specific Fire, which add two Wound Ranks), then the Wound Rank Table. */
function armour(h) {
  if (!h) return [];
  const steps = h.armour && h.targeted !== "1" ? (ARMOUR[h.armour] || {})[KIND_COLUMN[h.kind]] || 0 : 0;
  const reduced = steps ? drShift(h.dr, -steps) : h.dr;
  let want = reduced ? WOUND_TABLE[num(h.quality)].split(" ")[RANKS.indexOf(reduced)] : "none";
  if (h.targeted === "1" && want !== "none") want = ORDER[Math.min(6, ORDER.indexOf(want) + 2)];
  const out = [];
  if (num(h.steps) !== steps) out.push(...bad(`${h.armour || "No armour"} against a ${h.kind} hit takes ${steps} Damage Rank steps; the app took ${h.steps}`));
  if (h.wound !== want) out.push(...bad(`${QNAME[h.quality]} at Damage Rank ${h.dr}${steps ? ` less ${steps} for armour` : ""}${h.targeted === "1" ? ", targeted" : ""} is ${want}; the app says ${h.wound}`));
  return out;
}

/** After the hit: a Strength 14–15 shrug-off takes two ranks off a bare-handed or blunt wound on a
 *  success; Hero Points take one rank each; then it accumulates. */
function hitReductions(w, { str, kind }) {
  if (!w) return { shrug: [], hero: [] };
  const out = { shrug: [], hero: [] };
  const down = (k, n) => ORDER[Math.max(0, ORDER.indexOf(k) - n)];
  const raw = w.raw || w.incoming;
  let want = raw;
  const canShrug = raw !== "none" && (kind === "blunt" || kind === "bare") && str >= 14;
  if (w.shrug !== undefined && w.shrug !== "" && !canShrug) out.shrug.push(...bad(`A shrug-off was offered at Strength ${str} against a ${kind} hit; the book allows it only at Strength 14–15 against bare hands or a blunt weapon`));
  if (canShrug && (w.shrug === undefined || w.shrug === "")) out.shrug.push(...bad(`Strength ${str} against a ${kind} ${raw} should be offered the shrug-off`));
  if (w.shrug && num(w.shrug) < 5) want = down(want, 2);
  if (w.aftershrug !== undefined && w.aftershrug !== want) out.shrug.push(...bad(`A ${QNAME[w.shrug] || "—"} shrug-off of a ${raw} leaves ${want}; the app says ${w.aftershrug}`));
  const spent = num(w.spent) || 0;
  want = down(want, spent);
  if (w.incoming !== want) out.hero.push(...bad(`${spent} Hero Point(s) off a ${w.aftershrug || raw} leave ${want}; the app applied ${w.incoming}`));
  if (num(w.herobefore) - spent !== num(w.heroafter)) out.hero.push(...bad(`Spending ${spent} Hero Point(s) from ${w.herobefore} should leave ${num(w.herobefore) - spent}; the app shows ${w.heroafter}`));
  return out;
}

// Stun Table: d100 1–20 one round, 21–40 two, 41–60 three, 61–80 four, 81–90 five, 91–100 six.
const stunRoundsFor = (r) => (r <= 20 ? 1 : r <= 40 ? 2 : r <= 60 ? 3 : r <= 80 ? 4 : r <= 90 ? 5 : 6);
function stunTable(w) {
  if (!w || !w.stunroll) return [];
  const want = stunRoundsFor(num(w.stunroll));
  if (num(w.stunrounds) !== want) return bad(`A Stun Table d100 of ${w.stunroll} is ${want} round(s); the app says ${w.stunrounds}`);
  return [];
}

// Pain Resistance: Light DF 7, Medium DF 5, Heavy DF 3 Willpower; none at Stun or Incapacitated.
const PAIN = { light: 7, medium: 5, heavy: 3 };
function painResistance({ wound, paindf }) {
  const want = PAIN[wound] || null;
  if ((num(paindf) || null) !== want) return bad(`A ${wound} calls for Pain Resistance at ${want ? `DF ${want}` : "no roll"}; the app says ${paindf || "none"}`);
  return [];
}

// Scars: Medium 5%, Heavy 15%, Incapacitated 25%; location on d100; +20 Reputation each.
const SCAR = { medium: 5, heavy: 15, incap: 25 };
const SCAR_LOC = [[5, "Face"], [10, "Neck"], [30, "Back"], [49, "Chest"], [59, "Left Arm"], [69, "Right Arm"], [79, "Left Leg"], [89, "Right Leg"], [95, "Right Hand"], [100, "Left Hand"]];
function scars(w) {
  if (!w) return [];
  const chance = SCAR[w.after] || 0, out = [];
  if (num(w.scarchance) !== chance) out.push(...bad(`A ${w.after} carries a ${chance}% scar chance; the app used ${w.scarchance}%`));
  if (!chance || !w.scarroll) return out;
  const scarred = num(w.scarroll) <= chance;
  if ((w.scarred === "1") !== scarred) out.push(...bad(`A scar d100 of ${w.scarroll} against ${chance}% ${scarred ? "scars" : "does not scar"}; the app ${w.scarred === "1" ? "scarred" : "did not"}`));
  if (w.scarred === "1") {
    const loc = SCAR_LOC.find(([m]) => num(w.locroll) <= m)[1];
    if (w.loc !== loc) out.push(...bad(`Scar location d100 ${w.locroll} is ${loc}; the app says ${w.loc}`));
    if (num(w.repafter) - num(w.repbefore) !== 20) out.push(...bad(`A visible scar is +20 Reputation; the app moved it ${w.repbefore} → ${w.repafter}`));
  }
  return out;
}

/** Opposed procedures: the actor's Quality becomes the opponent's Difficulty Factor. */
const OPPOSED = { seduction: { mult: 1, fail: 10 }, disguise: { mult: 1, fail: 10 }, tailing: { mult: 2, fail: 10 } };
function opposed(o) {
  if (!o) return [];
  const q = num(o.actorq);
  let want;
  if (o.proc === "stealth") want = q === 4 ? "5" : q >= 5 ? "auto" : "none";     // only a Fair hands observers a DF 5 check
  else {
    const p = OPPOSED[o.proc];
    if (!p) return [];
    want = String(q >= 5 ? p.fail : (step(q * p.mult, 0) ?? Math.min(10, q * p.mult)));
  }
  if (String(o.df) !== want) return bad(`${o.proc}: an actor's ${QNAME[q]} hands the opponent ${want === "auto" ? "an automatic spot" : want === "none" ? "no check" : `Difficulty Factor ${want}`}; the app says ${o.df}`);
  return [];
}

// Cross-reference tables (Ch.9). Persuade and Coercion rows by Willpower: <6, 6–8, 9–11, 12–13, 14, 15.
const wilRow = (w) => (w <= 5 ? 0 : w <= 8 ? 1 : w <= 11 ? 2 : w <= 13 ? 3 : w <= 14 ? 4 : 5);
const PERSUADE = ["YYYP", "YYPN", "YPPN", "PPPN", "PPNN", "PNNN"];
const COERCION = ["11223", "12234", "22345", "34555", "34555", "35555"];
const REPUTATION = ["PNNN", "YPPN", "YYPP", "YYYP"];          // by Reputation: ≤50, 51–100, 101–150, over 150
const REACTION = { 1: "helpful", 2: "friendly", 3: "neutral", 4: "unfriendly", 5: "opposed" };
const GAMBLING = {
  baccarat: ["WWWWW", ["St", "St", "St", "St", "St"], "123FF", "134FF", "144FF"],
  blackjack: [["Nat", "Nat", "Nat", "Nat", "Nat"], "1223F", "2234F", "2344F", "234FF"],
  chemin: ["WWWWW", "2234F", "234FF", "2334F", "234FF"],
  poker: [["1*", "1", "1", "2", "2"], "12223", "12334", "2334F", "344FF"],
};
function crossReference(o) {
  if (!o) return [];
  const q = num(o.quality);
  let want;
  if (o.proc === "persuade") want = q >= 5 ? "N" : PERSUADE[wilRow(num(o.wil))][q - 1];
  else if (o.proc === "interrogation" || o.proc === "torture") want = COERCION[wilRow(num(o.wil))][q - 1];
  else if (o.proc === "reputation") { const r = num(o.rep); want = q >= 5 ? "N" : REPUTATION[r <= 50 ? 0 : r <= 100 ? 1 : r <= 150 ? 2 : 3][q - 1]; }
  else if (o.proc === "reaction") want = REACTION[q];
  else if (o.proc === "gambling") { const row = GAMBLING[o.game][num(o.q1) - 1]; want = row[num(o.q2) - 1]; }
  else return [];
  if (String(o.code) !== String(want)) return bad(`${o.proc}: ${o.proc === "gambling" ? `${QNAME[o.q1]} then ${QNAME[o.q2]} at ${o.game}` : `${QNAME[q]}${o.wil ? ` against Willpower ${o.wil}` : ""}${o.rep ? ` against Reputation ${o.rep}` : ""}`} reads ${want}; the app says ${o.code}`);
  return [];
}

// Chases (Ch.8): Control DFs, Follow/Escape range steps, the Accident Table by bid.
const CONTROL = { turn180: 4, fastturn: 4, follow: 6, stunt: 3, ram: 4 };
const FOLLOW_STEPS = { 1: 4, 2: 3, 3: 2, 4: 1 };
const ACCIDENT = {
  turn180: "IIHHMMLL", fastturn: "MMMLLLLL", follow: "IHHMMLLL", stunt: "KKIIHHMM", ram: "KIHHMMLL",
};
const ACC_WOUND = { L: "light", M: "medium", H: "heavy", I: "incap", K: "killed" };
const bidCol = (b) => (b <= 0.5 ? 0 : Math.min(7, Math.max(1, Math.round(b))));
function chases(c, acc) {
  const out = [];
  if (c) {
    const q = num(c.quality);
    if (num(c.controldf) !== CONTROL[c.maneuver]) out.push(...bad(`${c.maneuver}'s Control check is DF ${CONTROL[c.maneuver]}; the app says ${c.controldf}`));
    const needed = (q >= 5 ? 1 : 0) + (c.pl && num(c.bid) < num(c.pl) ? 1 : 0);
    if (num(c.checks) !== needed) out.push(...bad(`A ${QNAME[q]} at bid ${c.bid}${c.pl ? ` (Performance Limit ${c.pl})` : ""} needs ${needed} Control check(s); the app asks ${c.checks}`));
    if (c.maneuver === "follow" && q < 5 && num(c.steps) !== FOLLOW_STEPS[q]) out.push(...bad(`Follow/Escape at ${QNAME[q]} moves the range ${FOLLOW_STEPS[q]} steps; the app says ${c.steps}`));
    if (c.maneuver === "fastturn" && q < 5 && num(c.oppdf) !== Math.min(10, q * 2)) out.push(...bad(`A Fast Turn at ${QNAME[q]} gives the pursuer Perception at DF ${q * 2}; the app says ${c.oppdf}`));
  }
  if (acc) {
    const want = ACC_WOUND[ACCIDENT[acc.maneuver][bidCol(num(acc.bid))]];
    if (acc.vehicle !== want) out.push(...bad(`A failed ${acc.maneuver} at bid ${acc.bid} is a ${want} to the vehicle; the app says ${acc.vehicle}`));
    const occ = ORDER[Math.max(0, ORDER.indexOf(want) - 1 - (acc.seatbelt === "1" ? 1 : 0))];
    if (acc.occupant !== occ) out.push(...bad(`Occupants take one rank less${acc.seatbelt === "1" ? " and a seat belt one more" : ""}: ${occ}; the app says ${acc.occupant}`));
  }
  return out;
}

// Carrying Capacity by Strength: ≤5 60–100 lbs, 6–10 101–150, 11–13 151–210, 14 211–280, 15 281–350.
const CARRY = [[5, 100, "60-100 lbs"], [10, 150, "101-150 lbs"], [13, 210, "151-210 lbs"], [14, 280, "211-280 lbs"], [15, 350, "281-350 lbs"]];
function encumbrance(c) {
  if (!c) return [];
  const [, max, range] = CARRY.find(([m]) => num(c.str) <= m) || CARRY[4];
  const out = [];
  if (num(c.max) !== max || c.range !== range) out.push(...bad(`Strength ${c.str} carries ${range} (at most ${max} lbs); the app says ${c.range}, ${c.max}`));
  if ((c.over === "1") !== (num(c.carried) > max)) out.push(...bad(`${c.carried} lbs against ${max} is ${num(c.carried) > max ? "over" : "within"} the limit; the app says ${c.over === "1" ? "over" : "within"}`));
  return out;
}

/** Declaration slowest-first, Action fastest-first, ties by d100 with the low roll declaring first. */
function initiative(o) {
  if (!o) return [];
  const ids = o.ids.split(","), sp = o.speeds.split(",").map(Number), tb = o.ties.split(",").map(Number);
  const rows = ids.map((id, i) => ({ id, s: sp[i], t: tb[i] }));
  const decl = [...rows].sort((a, b) => a.s - b.s || a.t - b.t).map((r) => r.id);
  const want = o.phase === "declaration" ? decl : decl.slice().reverse();
  if (want.join(",") !== ids.join(",")) return bad(`The ${o.phase} order should run ${o.phase === "declaration" ? "slowest" : "fastest"} first with ties by d100; the app's order differs`, `Speeds ${o.speeds}, d100 ${o.ties}`);
  return [];
}

/** End Mission and End Session, on the dossier before and after. */
function lifecycle(kind, before, after, { rank, outcome, roleplay }) {
  const out = [];
  if (kind === "mission") {
    const xp = 500 + ({ rookie: -125, agent: 0, special: 500 }[rank] || 0) + ({ success: 500, partial: 0, failure: -375 }[outcome] || 0) + roleplay;
    if (after.xp - before.xp !== xp) out.push(...bad(`End Mission pays ${xp} experience; the dossier gained ${after.xp - before.xp}`));
    if (after.rep - before.rep !== 3) out.push(...bad(`End Mission adds 3 Reputation; the dossier gained ${after.rep - before.rep}`));
    if (after.hero - before.hero !== (outcome === "success" ? 1 : 0)) out.push(...bad(`A ${outcome} pays ${outcome === "success" ? 1 : 0} Hero Point; the dossier gained ${after.hero - before.hero}`));
    if (after.missions - before.missions !== 1) out.push(...bad("End Mission should count one more mission"));
    if (after.gate) out.push(...bad("End Mission should unlock the one-advance-per-mission gate"));
  } else if (kind === "session") {
    if (after.exhausted) out.push(...bad("End Session should clear exhaustion"));
    if (after.firstAid) out.push(...bad("End Session should re-arm First Aid for new wounds"));
  }
  return out;
}

/* ---------------------------------------------------------------- NPCs (Ch.12) */

// The Primary Opponent's characteristic table (1d10), the Villain-rank modifier (+4), and the
// rank dice for Villain Points (9 + 1d10 − 5) and Reputation (136 + 4d10 − 10).
const OPPONENT_ROWS = [[4, 11, 11, 10, 9], [5, 8, 10, 9, 9], [11, 3, 4, 11, 11], [7, 8, 8, 11, 11], [8, 7, 11, 5, 8], [5, 7, 8, 8, 10], [9, 7, 9, 7, 9], [6, 7, 7, 10, 11], [6, 7, 9, 10, 10], [5, 6, 10, 9, 11]];
const NPC_POINTS = { rookie: [0, -4], agent: [4, -5], special: [9, -5] };
const NPC_REP = { rookie: [29, -10], agent: [81, -10], special: [136, -10] };
const RANK_MOD = { opponent: { rookie: 0, special: 4 } };
function npcGeneration(n) {
  if (!n) return [];
  const out = [];
  const [pb, po] = NPC_POINTS[n.rank];
  const wantPts = Math.max(0, pb + num(n.pointsroll) + po);
  if (num(n.points) !== wantPts) out.push(...bad(`${n.rank} points ${pb} + d10 ${n.pointsroll} ${po} = ${wantPts}; the block says ${n.points}`));
  const [rb, ro] = NPC_REP[n.rank];
  const wantRep = Math.max(0, rb + ro + String(n.reprolls).split(",").map(Number).reduce((a, b) => a + b, 0));
  if (num(n.rep) !== wantRep) out.push(...bad(`Reputation ${rb} + dice ${n.reprolls} ${ro} = ${wantRep}; the block says ${n.rep}`));
  if (n.stereotype === "opponent") {
    const mod = (RANK_MOD.opponent[n.rank] || 0);
    const want = OPPONENT_ROWS[num(n.row) - 1].map((v) => Math.max(1, Math.min(15, v + mod))).join(",");
    if (n.attrs !== want) out.push(...bad(`Primary Opponent row ${n.row} at ${n.rank} is ${want}; the block says ${n.attrs}`));
  }
  return out;
}

/* ---------------------------------------------------------------- Mythic, the rest */

// Random Event Focus table (printed): 1–5 Remote, 6–10 Ambiguous, 11–20 New NPC, 21–40 NPC Action,
// 41–45 NPC Negative, 46–50 NPC Positive, 51–55 Toward a Thread, 56–65 Away From, 66–70 Close,
// 71–80 PC Negative, 81–85 PC Positive, 86–100 Current Context.
const FOCUS = [[5, "remote"], [10, "ambiguous"], [20, "newnpc"], [40, "npcaction"], [45, "npcnegative"], [50, "npcpositive"], [55, "threadtoward"], [65, "threadaway"], [70, "threadclose"], [80, "pcnegative"], [85, "pcpositive"], [100, "context"]];
function eventFocus(e) {
  if (!e) return [];
  const want = FOCUS.find(([m]) => num(e.focusroll) <= m)[1];
  if (e.focus !== want) return bad(`Event Focus d100 ${e.focusroll} is ${want}; the app says ${e.focus}`);
  return [];
}

/** Meaning Tables: the word is the table's entry at the d100. Checked on the nine Mythic Magazine
 *  tables against the fixture extracted from the report; authored tables have no printed source. */
const MM38 = require(path.join(__dirname, "..", "..", "..", "tests", "fixtures", "mm38-tables.json"));
const MM38_KEY = { action1: "action1", action2: "action2", descriptor1: "descriptor1", descriptor2: "descriptor2", locations: "locations", characters: "characters", objects: "objects", genre: "genre", tone: "tone" };
function meaning(m) {
  if (!m) return { checked: false, out: [] };
  const rolls = String(m.rolls).split(",").map(Number), words = String(m.words).split("|");
  const tables = [m.table, m.second || m.table];
  const out = []; let checked = false;
  tables.forEach((t, i) => {
    const list = MM38[MM38_KEY[t]];
    if (!list) return;
    checked = true;
    if (list[rolls[i] - 1] !== words[i]) out.push(...bad(`${t} at d100 ${rolls[i]} is "${list[rolls[i] - 1]}"; the app gave "${words[i]}"`));
  });
  return { checked, out };
}

/** Adventure Lists: d100 across 25 slots (four numbers each), entries repeated by weight. */
function adventureList(l) {
  if (!l) return [];
  const slot = Math.ceil(Math.max(1, Math.min(100, num(l.roll))) / 4);
  const expanded = [];
  for (const e of String(l.entries || "").split(",").filter(Boolean)) { const [id, w] = e.split("*"); for (let i = 0; i < num(w); i++) expanded.push(id); }
  if (expanded.length > 25) return bad(`A list holds at most 25 slots; this one fills ${expanded.length}`);
  const want = expanded.length ? expanded[(slot - 1) % expanded.length] : "";
  if ((l.picked || "") !== want) return bad(`d100 ${l.roll} is slot ${slot}; with the weights entered that is ${want || "an empty slot"}, the app picked ${l.picked || "nothing"}`);
  return [];
}

module.exports = {
  damageRankShifts, misfire, armour, hitReductions, stunTable, painResistance, scars, opposed, crossReference, chases, encumbrance, initiative, lifecycle, npcGeneration, eventFocus, meaning, adventureList,
  num, step, successChance, quality, rollSetup, rollResult, heroEarn, damage, accumulate, accumulation, hthDF, fate, sceneTest, sceneAdjust, chaosStep, QNAME };
