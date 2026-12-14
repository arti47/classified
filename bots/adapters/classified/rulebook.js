/* Rules checks (npx play-bots rules) — written from the rulebook, never from the app's code.
   Classified's core book (CLAUDE.md §3, the verified transcription) and, for the solo layer, the
   printed Mythic GME pages (the Fate Chart fixture). Every roll goes through the real screen: the
   dice are set first through the app's one hook, window.__pbDice, which core.js's die() reads.

   The agent is Aidan Hunter, the published Special Agent (PER 14, DEX 12, STR 9, Fire Combat
   rank 11 → Base Chance 24), recruited through the first-run screens on every fresh page. */
const ref = require("./referee");

const wait = (u, ms) => u.wait(ms);

/** Press the visible control with this label, top dialog first — as a person would. */
async function press(u, label, { exact = false } = {}) {
  const ok = await u.eval(([t, exact]) => {
    const vis = (e) => e.getClientRects().length && !e.closest("[hidden]");
    const ms = [...document.querySelectorAll(".modal")].filter(vis);
    const roots = ms.length ? [ms[ms.length - 1]] : [document.getElementById("screen"), document];
    const lab = (e) => (e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    const want = t.toLowerCase();
    for (const root of roots) {
      if (!root) continue;
      const cs = [...root.querySelectorAll("button, summary, [role=button], label.toggle-row")].filter((e) => vis(e) && !e.disabled);
      const h = cs.find((e) => lab(e) === want) || (!exact && (cs.find((e) => lab(e).startsWith(want)) || cs.find((e) => lab(e).includes(want))));
      if (h) { h.scrollIntoView({ block: "center" }); h.click(); return true; }
    }
    return false;
  }, [label, exact]);
  if (!ok) throw new Error(`No control labelled "${label}" on the screen`);
  await wait(u, 220);
}

/** Close whatever dialogs are open: a locked step takes its primary, a result takes Done. */
async function closeAll(u) {
  for (let i = 0; i < 10; i++) {
    const d = await u.read("dialog");
    if (!d) return;
    if (await u.has("roll-done")) { await u.tap("roll-done"); await wait(u, 200); continue; }
    if (d.locked === "1") { await u.tap("dialog-action", { where: { kind: "primary" } }).catch(() => {}); await wait(u, 250); continue; }
    await u.closeDialogs(); await wait(u, 150);
  }
}

async function recruit(u) {
  await u.tap("recruit", { where: { name: "Aidan Hunter" } }); await wait(u, 200);
  await u.tap("look-next"); await wait(u, 200);
  await u.tap("play-mode", { where: { mode: "solo" } }); await wait(u, 400);
}

async function nav(u, route) {
  const owner = { sheet: "sheet", mission: "mission", combat: "mission", gm: "gm", settings: "files", files: "files" }[route] || route;
  if (!(await u.has("nav", { route }))) { await u.tap("nav", { where: { route: owner } }); await wait(u, 200); }
  await u.tap("nav", { where: { route } });
  await wait(u, 250);
}

/** A check from the dossier's Roll button: pick its tile, set the Difficulty Factor, roll, read. */
const TILE = { "Perception 14": "attr:per", "Fire Combat": "skill:firecombat" };
async function sheetRoll(u, label, { df = null, done = true } = {}) {
  await closeAll(u);
  await nav(u, "sheet");
  await press(u, "Roll", { exact: true });
  await u.tap("tile", { where: { key: "skill" } }); await wait(u, 250);
  await u.tap("tile", { where: { key: TILE[label] } }); await wait(u, 250);
  if (df !== null) await press(u, `Difficulty Factor ${df}`, { exact: true });
  const setup = await u.read("roll-setup");
  await u.tap("roll-go");
  await u.waitFor("roll-result", null, 3000);
  const r = await u.read("roll-result");
  if (!r) throw new Error(`"${label}" produced no result`);
  r.setup = setup;
  if (done) { await u.tap("roll-done"); await wait(u, 150); await closeAll(u); }
  return r;
}

/** Into a running solo scene, ready to ask Fate (Chaos Factor 5). */
async function intoScene(u, { testRoll = null } = {}) {
  await nav(u, "mission");
  if ((await u.read("mission-go") || {}).phase === "none") { await u.tap("mission-go"); await wait(u, 400); }
  await u.tap("mission-go"); await wait(u, 700);          // Brief me
  await closeAll(u);
  await nav(u, "mission");
  await u.tap("mission-go"); await wait(u, 600);          // Start scene 1: the slate
  await u.type("scene-expect", "Meet the contact").catch(() => {});
  if (testRoll !== null) await u.dice([[10, testRoll]]);  // the scene test's d10, set (the UI pictures)
  await press(u, "Test the scene");
  await wait(u, 300);
  for (let i = 0; i < 4; i++) {                           // follow the locked chain to Play scene
    const d = await u.read("dialog");
    if (!d) break;
    if (await press(u, "Play scene").then(() => true).catch(() => false)) break;
    await u.tap("dialog-action", { where: { kind: "primary" } }).catch(() => {});
    await wait(u, 300);
  }
  await closeAll(u);
}

/** Ask Fate at the given odds (the dial's index) and read the answer. */
async function askFate(u, odds = "4") {
  await nav(u, "mission");
  await u.tap("mission-go"); await wait(u, 200);          // What do you do?
  await press(u, "Ask the oracle");
  await u.type("fate-question", "Is it so?");
  await u.type("fate-odds", odds);
  await u.tap("fate-ask"); await wait(u, 500);
  const f = await u.read("fate-result");
  if (!f) throw new Error("Fate gave no answer on screen");
  await closeAll(u);
  if (await u.has("beat-skip")) { await u.tap("beat-skip").catch(() => {}); await wait(u, 150); }
  return f;
}

const fixHero = async (u) => (await u.read("agent")) || {};

// The Success Quality Table, from the book (Ch.1): row n = ceil(SC / 10).
const superbChance = (sc) => Math.min(Math.max(1, Math.ceil(Math.min(sc, 300) / 10)), 99) / 100;
const successChance = (sc) => Math.min(Math.max(sc, 0), 99) / 100;   // a 100 always fails

/** A Perception check case: Base 14 at the given DF, the d100 set first, the Quality expected. */
const pcase = (id, kind, roll, want, { df = 5, note = "" } = {}) => ({
  id, kind, rule: roll >= 100 ? "hundred-fails" : "quality-bands", cite: "Rulebook — Ch.1, Success Quality Table",
  dice: [[100, roll]],
  run: (u) => sheetRoll(u, "Perception 14", { df: df === 5 ? null : df }),
  expect: (r) => {
    const out = [];
    const sc = ref.successChance(14, df === "½" ? 0.5 : df);
    if (+r.roll !== roll) out.push(`the dice were set to ${roll} and the result shows ${r.roll}`);
    if (+r.sc !== sc) out.push(`Perception 14 at DF ${df} is Success Chance ${sc}; the app shows ${r.sc}`);
    if (+r.basequality !== want) out.push(`${roll} against ${sc}${note} is ${ref.QNAME[want]}; the app says ${ref.QNAME[r.basequality]}`);
    return out;
  },
});

/** A Fate Chart case at 50/50 and Chaos Factor 5 (target 50; Exceptional Yes 1–10, No 91–100). */
const fcase = (id, roll, want, event = null) => ({
  id, kind: "edge", rule: event === null ? "fate-answer" : "fate-event", cite: "Mythic GME — printed Fate Chart (50/50, Chaos Factor 5)",
  setup: intoScene, dice: [[100, roll]],
  run: (u) => askFate(u, "4"),
  expect: (f) => {
    const out = [];
    if (+f.roll !== roll) out.push(`the dice were set to ${roll} and Fate shows ${f.roll}`);
    if (f.odds !== "fifty" && +f.target !== 50) out.push(`the case expects 50/50 at Chaos Factor 5 (target 50); the app asked ${f.odds} at ${f.chaos}, target ${f.target}`);
    if (want && f.answer !== want) out.push(`d100 ${roll} against 50 is ${want}; the app says ${f.answer}`);
    if (event !== null && (f.event === "1") !== event) out.push(`d100 ${roll} at Chaos Factor ${f.chaos} ${event ? "fires" : "does not fire"} a Random Event; the app ${f.event === "1" ? "fired one" : "did not"}`);
    return out;
  },
});

// NPC characteristic tables (Ch.12), one d10 row per stereotype: STR DEX WIL PER INT.
const NPC_ROWS = {
  civilian: [[8,7,9,7,8],[7,6,8,6,7],[6,5,6,7,7],[6,5,7,5,6],[6,6,5,4,6],[5,6,4,7,5],[6,5,5,6,5],[6,6,5,5,7],[5,5,5,5,6],[7,7,6,6,6]],
  covert: [[9,11,9,9,10],[9,8,9,12,8],[10,9,9,10,9],[9,10,11,9,9],[10,10,9,9,8],[10,9,9,9,10],[10,11,8,9,9],[9,10,9,10,8],[11,9,10,9,9],[9,10,9,10,11]],
  foil: [[7,6,8,8,9],[6,8,7,6,7],[6,8,8,9,10],[8,9,7,6,7],[7,6,6,7,8],[9,7,7,8,6],[8,7,7,8,6],[6,7,8,7,6],[7,7,7,9,7],[9,9,8,8,6]],
  henchman: [[9,10,6,8,8],[10,7,10,7,6],[6,7,8,7,7],[10,9,8,7,6],[10,6,7,6,6],[9,8,9,6,6],[9,8,7,6,10],[6,10,10,10,6],[7,10,7,10,7],[7,8,9,10,8]],
  opponent: [[4,11,11,10,9],[5,8,10,9,9],[11,3,4,11,11],[7,8,8,11,11],[8,7,11,5,8],[5,7,8,8,10],[9,7,9,7,9],[6,7,7,10,11],[6,7,9,10,10],[5,6,10,9,11]],
  security: [[11,11,8,9,7],[8,9,9,8,8],[8,9,9,8,8],[9,10,7,10,9],[10,9,9,10,8],[9,9,9,11,6],[9,8,8,9,9],[10,8,8,9,8],[11,10,9,8,9],[10,10,9,8,7]],
  technician: [[5,9,6,9,10],[5,9,6,9,8],[6,10,5,6,8],[7,8,6,7,12],[7,9,6,7,10],[6,10,5,8,11],[6,8,7,8,14],[6,11,7,6,9],[5,12,6,7,9],[6,11,7,8,9]],
};
// The rank modifier on every characteristic: Punk the stereotype's own, Villain its own, Criminal none.
const NPC_MOD = { civilian: [-3, 0], contact: [-3, 3], covert: [-3, 3], foil: [-4, 0], henchman: [-5, 5], opponent: [0, 4], security: [-4, 4], technician: [-3, 0] };
const NPC_TABLE_OF = { contact: "covert" };
const NPC_PTS = { rookie: [0, -4], agent: [4, -5], special: [9, -5] };
const NPC_REP = { rookie: [29, -10, 3], agent: [81, -10, 4], special: [136, -10, 4] };
const speedOf = (per, dex) => { const s = per + dex; return s <= 7 ? 0 : s <= 15 ? 1 : s <= 23 ? 2 : 3; };

/** The GM screen's NPC generator: turn the GM screen on if needed, pick a stereotype and a rank
 * (random when not given), read the stat block it shows. */
async function genNPC(u, stKey = null, rkKey = null) {
  await closeAll(u);
  if (!(await u.has("nav", { route: "gm" }))) {
    await nav(u, "settings").catch(async () => { await u.tap("nav", { where: { route: "files" } }); await press(u, "Settings"); });
    await press(u, "GM screen");
  }
  await nav(u, "gm");
  await press(u, "Generate NPC");
  const st = await u.all("option");
  await u.tap("option", { where: { key: stKey || st[Math.floor(Math.random() * st.length)].key } }); await wait(u, 200);
  const rk = await u.all("option");
  await u.tap("option", { where: { key: rkKey || rk[Math.floor(Math.random() * rk.length)].key } }); await wait(u, 300);
  const n = await u.read("npc");
  await closeAll(u);
  if (!n) throw new Error("The generator showed no stat block");
  return n;
}

function checkNPC(n) {
  const out = [];
  const st = n.stereotype, rank = n.rank;
  const rows = NPC_ROWS[NPC_TABLE_OF[st] || st];
  const [punk, villain] = NPC_MOD[st] || [0, 0];
  const mod = rank === "rookie" ? punk : rank === "special" ? villain : 0;
  if (rows) {
    const want = rows[+n.row - 1].map((v) => Math.max(1, Math.min(15, v + mod))).join(",");
    if (n.attrs !== want) out.push(`${st} row ${n.row} at ${rank} is ${want}; the block says ${n.attrs}`);
  }
  const [pb, po] = NPC_PTS[rank];
  if (+n.points !== Math.max(0, pb + +n.pointsroll + po)) out.push(`${rank} points ${pb} + d10 ${n.pointsroll} ${po} should be ${Math.max(0, pb + +n.pointsroll + po)}; the block says ${n.points}`);
  const [rb, ro, dice] = NPC_REP[rank];
  const rr = String(n.reprolls).split(",").filter(Boolean).map(Number);
  if (rr.length !== dice || rr.some((x) => x < 1 || x > 10)) out.push(`${rank} Reputation rolls ${dice}d10; the block shows ${n.reprolls}`);
  if (+n.rep !== Math.max(0, rb + ro + rr.reduce((a, b) => a + b, 0))) out.push(`Reputation ${rb} + ${n.reprolls} ${ro} should be ${rb + ro + rr.reduce((a, b) => a + b, 0)}; the block says ${n.rep}`);
  const [, dex, , per] = String(n.attrs).split(",").map(Number);
  if (+n.speed !== speedOf(per, dex)) out.push(`PER ${per} + DEX ${dex} is Speed ${speedOf(per, dex)}; the block says ${n.speed}`);
  return out;
}

module.exports = {
  setDice: "(list) => { window.__pbDice = (window.__pbDice || []).concat(list); }",
  setup: recruit,

  dice: [
    // The d100 is two ten-sided dice read as 1–100 (Ch.1): every face equally likely.
    { id: "d100-faces", rule: "quality-bands", rolls: 600, roll: (u) => sheetRoll(u, "Perception 14"), value: (r) => +r.roll, expect: { faces: 100 } },
    // Success Chance 70: a success (Fair or better) on 1–70.
    { id: "success-odds", rule: "success-chance", from: "d100-faces", expect: { p: (r) => successChance(+r.sc), hit: (r) => +r.basequality < 5 } },
    // Superb on 1–n of the row (n = 7 at Success Chance 70).
    { id: "superb-odds", rule: "quality-bands", from: "d100-faces", expect: { p: (r) => superbChance(+r.sc), hit: (r) => +r.basequality === 1 } },
    // The Fate Chart's d100, and Yes at or under the printed target.
    { id: "fate-d100", rule: "fate-answer", rolls: 300, prepare: intoScene, roll: (u) => askFate(u, "4"), value: (f) => +f.roll, expect: { faces: 100 } },
    { id: "fate-yes-odds", rule: "fate-target", from: "fate-d100", expect: { p: (f) => +f.target / 100, hit: (f) => /^(yes|exceptionalYes)$/.test(f.answer) } },
  ],

  cases: [
    // Every stereotype's Villain modifier, one generated Villain each (a random sample can miss one).
    ...Object.keys(NPC_MOD).filter((k) => NPC_MOD[k][1]).map((st) => ({
      id: `npc-villain-${st}`, kind: "edge", rule: "npc-generation", cite: "Rulebook — Ch.12, NPC creation, rank modifiers",
      run: (u) => genNPC(u, st, "special"),
      expect: (n) => checkNPC(n),
    })),
    // Chapter One's worked example: a Fire Combat roll of 34 is Good at DF 6 and Great at DF 7.
    // The book's agent has Base Chance 25; Aidan's is 24 (rank 11), which reads the same bands.
    ...[[6, 3], [7, 2]].map(([df, want]) => ({
      id: `ch1-example-df${df}`, kind: "example", rule: "quality-bands", cite: "Rulebook — Ch.1, the worked Fire Combat example",
      dice: [[100, 34]],
      run: (u) => sheetRoll(u, "Fire Combat", { df }),
      expect: (r) => {
        const sc = ref.successChance(+r.base, df);
        const out = [];
        if (+r.sc !== sc) out.push(`Base ${r.base} × DF ${df} = ${sc}; the app shows ${r.sc}`);
        if (+r.basequality !== want) out.push(`34 against ${sc} is ${ref.QNAME[want]} (the book's example); the app says ${ref.QNAME[r.basequality]}`);
        return out;
      },
    })),
    // The band edges at Success Chance 70 (row 7): Superb 1–7, Great 8–14, Good 15–35, Fair 36–70.
    pcase("best-face", "edge", 1, 1),
    pcase("superb-top", "edge", 7, 1),
    pcase("great-bottom", "edge", 8, 2),
    pcase("great-top", "edge", 14, 2),
    pcase("good-bottom", "edge", 15, 3),
    pcase("good-top", "edge", 35, 3),
    pcase("fair-bottom", "edge", 36, 4),
    pcase("on-the-target", "edge", 70, 4, { note: " (exactly on the Success Chance)" }),
    pcase("one-past", "edge", 71, 5),
    pcase("worst-face", "edge", 100, 5),
    // Above 100 only a 100 fails (Ch.1): DF 9 makes it 126.
    pcase("over-100-99", "edge", 99, 4, { df: 9 }),
    pcase("over-100-100", "edge", 100, 5, { df: 9 }),
    // DF ½ halves the Base Chance, rounded down: 14 → 7 (Ch.1).
    pcase("df-half-7", "edge", 7, 4, { df: "½" }),
    pcase("df-half-8", "edge", 8, 5, { df: "½" }),
    // A standing −1 (a Light Wound) and a +1 situation (Close range) cancel: DF stays 5 (Ch.1, Ch.7).
    {
      id: "modifiers-cancel", kind: "edge", rule: "df-ladder", cite: "Rulebook — Ch.1 Difficulty Factor; Ch.7 Wounds, Fire Combat modifiers",
      async setup(u) {
        await nav(u, "sheet");
        await press(u, "open the wound panel");
        await press(u, "Light Wound", { exact: true });
        await closeAll(u);
      },
      dice: [[100, 99]],
      async run(u) {
        await nav(u, "sheet");
        await press(u, "Roll", { exact: true });
        await u.tap("tile", { where: { key: "skill" } }); await wait(u, 250);
        await u.tap("tile", { where: { key: "skill:firecombat" } }); await wait(u, 250);
        await press(u, "Situation");
        await press(u, "Close range");
        await u.tap("roll-go");
        await u.waitFor("roll-result", null, 3000);
        return u.read("roll-result");
      },
      expect: (r) => {
        const out = [];
        if (+r.df !== 5) out.push(`a Light Wound's −1 and Close range's +1 cancel to DF 5; the roll was made at DF ${r.df}`);
        const want = ref.quality(99, ref.successChance(+r.base, 5));
        if (+r.basequality !== want) out.push(`99 against ${ref.successChance(+r.base, 5)} is ${ref.QNAME[want]}; the app says ${ref.QNAME[r.basequality]}`);
        return out;
      },
    },
    // A Superb on a non-combat check earns a Hero Point under Adventurous (Ch.2).
    {
      id: "superb-earns", kind: "edge", rule: "hero-earn", cite: "Rulebook — Ch.2, Hero Points (Adventurous)", dice: [[100, 1]],
      async run(u) { const before = +(await fixHero(u)).hero; const r = await sheetRoll(u, "Perception 14"); return { r, before, after: +(await fixHero(u)).hero }; },
      expect: ({ r, before, after }) => (after === before + 1 ? [] : [`a Superb Perception check should earn one Hero Point: ${before} → ${before + 1}; the app gives ${after}`]),
    },
    // Fate at 50/50, Chaos Factor 5: target 50, Exceptional Yes 1–10, Exceptional No 91–100.
    fcase("fate-on-target", 50, "yes"),
    fcase("fate-one-past", 51, "no"),
    fcase("fate-exyes-top", 10, "exceptionalYes"),
    fcase("fate-exyes-past", 11, "yes"),
    fcase("fate-exno-bottom", 91, "exceptionalNo"),
    fcase("fate-exno-below", 90, "no"),
    // Doubles at or under the Chaos Factor fire a Random Event; above it they do not (S3).
    fcase("fate-doubles-on-cf", 55, null, true),
    fcase("fate-doubles-over-cf", 66, null, false),
  ],

  random: [
    // Any check through the dice picker: every result read against the book's table.
    {
      id: "any-check", rule: "quality-bands", rules: ["success-chance", "base-cap", "df-ladder", "hundred-fails"], count: 60,
      async make(u) {
        await closeAll(u);
        await nav(u, "sheet");                                  // the dossier's Roll: no scene needed
        await press(u, "Roll", { exact: true });
        await u.tap("tile", { where: { key: "skill" } }); await wait(u, 250);
        const tiles = (await u.all("tile")).filter((t) => /^(skill|attr):/.test(t.key));
        const t = tiles[Math.floor(Math.random() * tiles.length)];
        await u.tap("tile", { where: { key: t.key } }); await wait(u, 200);
        const setup = await u.read("roll-setup");
        await u.tap("roll-go");
        await u.waitFor("roll-result", null, 3000);
        const r = await u.read("roll-result");
        await closeAll(u);
        return { r, setup };
      },
      check: ({ r, setup }) => {
        const v = ref.rollResult(r);
        return [...v.sc, ...v.quality, ...v.hundred, ...v.cap, ...v.ladder, ...ref.rollSetup(setup, {})].map((f) => f.message);
      },
    },
    // NPCs from the GM screen's generator, every stereotype and rank, against the Ch.12 tables.
    {
      id: "npc-tables", rule: "npc-generation", count: 60,
      async make(u) {
        return genNPC(u);
      },
      check: checkNPC,
    },
  ],

  // Numbers in the data files the checks above must notice when they change.
  data: [
    { file: "data.js", pattern: "export const BASE_DIFFICULTY_FACTOR = (\\d+);" },
    { file: "data.js", pattern: "\\{ max: 7, value: 0 \\}, \\{ max: 15, value: (\\d+) \\}" },
    { file: "data-npcs.js", pattern: "special: \\{ base: (\\d+), dice: 10, offset: -5" },
    { file: "data-npcs.js", pattern: "agent: \\{ base: (\\d+), dice: 4, sides: 10" },
    { file: "data-npcs.js", pattern: "\\{ key:\"henchman\", name:\"Henchman\", rookieMod:-5, villainMod:(\\d+)" },
  ],
};

// The same moves, for the UI and UX blocks (not part of the rulebook contract).
Object.defineProperty(module.exports, "helpers", { value: { press, closeAll, recruit, nav, sheetRoll, intoScene, askFate } });
