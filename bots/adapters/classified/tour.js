/* The tour — one bot plays a long, steered solo campaign that uses every function the app has
   and every rule the book gives it at least once, and records each step for the walkthrough
   (bots/reports/tour/steps.json + a screenshot per step; bots/tour-page.cjs builds the page).

   Decided with the user (CLAUDE.md §1.6): one long mission steered by a checklist, then the
   between-mission rules and a second mission; an agent built in the wizard to show creation and
   a published agent to play; a story on top with the dice, the rule and the referee's verdict
   folded under every step.

   Mostly it presses controls by their visible label, as a person would, and reads the data-bot
   tags for the numbers. Where a rule case needs particular dice (a 100, an Exceptional answer, an
   interrupt) it turns on Manual dice entry in Settings and types physical dice, which is how a
   player at a real table would put those numbers in. Every referee check goes through
   ctx.verify, so the run's Rules coverage counts it. */
const fs = require("fs");
const path = require("path");
const F = require("./flows");
const ref = require("./referee");

const OUT = path.join(__dirname, "..", "..", "reports", "tour");
const wait = (ctx, ms = 150) => ctx.page.waitForTimeout(ms);

/** Tap a tagged control the tour needs; a missing one is a stall, never a silent no-op. */
async function tap(ctx, name, where) {
  const ok = await ctx.need(ctx.bots[0], name, where ? { where } : null, "Tour:");
  await wait(ctx, 120);
  await answerDice(ctx);
  return ok;
}

/** A Settings toggle, set to on or off (it remembers, so a blind tap could turn it the wrong way). */
async function setToggle(ctx, name, key, on) {
  const now = await ctx.page.evaluate((k) => !!JSON.parse(localStorage.getItem("classified.settings") || "{}")[k], key);
  if (now === on) return;
  await go(ctx, "settings");
  await press(ctx, name);
}

const T = { steps: [], taps: [], dice: [], verdicts: [], queue: [], covers: new Set(), verified: new Set(), section: "", n: 0, hit: null };

/* ---------------------------------------------------------------- the recorder */

function reset() {
  T.steps = []; T.taps = []; T.dice = []; T.verdicts = []; T.queue = []; T.covers = new Set(); T.verified = new Set(); T.section = ""; T.n = 0; T.hit = null;
  SEEN.clear();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
}

function section(name, intro) { T.section = name; T.steps.push({ kind: "section", title: name, intro }); }

/** Close a step: a screenshot of the screen as it stands, the taps and dice since the last step,
 *  and every referee verdict, under a story line, a rule and a citation. */
async function step(ctx, meta) {
  T.n += 1;
  const file = `s${String(T.n).padStart(3, "0")}.jpg`;
  try { await ctx.page.screenshot({ path: path.join(OUT, "shots", file), type: "jpeg", quality: 55 }); } catch (_) {}
  for (const c of meta.covers || []) T.covers.add(c);
  T.steps.push({ kind: "step", n: T.n, section: T.section, title: meta.title, story: meta.story || "", how: meta.how || "",
    rule: meta.rule || "", cite: meta.cite || "", covers: meta.covers || [], taps: T.taps, dice: T.dice, verdicts: T.verdicts, shot: file,
    reading: meta.reading || null });
  T.taps = []; T.dice = []; T.verdicts = [];
  ctx.log(ctx.bots[0], `step ${T.n}: ${meta.title}`);
}

/** ctx.verify, recorded on the current step as a verdict. */
function hookVerify(ctx) {
  if (ctx._tourHooked) return;
  ctx._tourHooked = true;
  const orig = ctx.verify;
  ctx.verify = async (bot, id, list) => {
    T.verdicts.push({ rule: id, ok: !(list && list.length), message: list && list.length ? list.map((f) => f.message).join("; ") : "" });
    T.covers.add("rule:" + id);
    T.verified.add(id);
    return orig(bot, id, list);
  };
}

/* ---------------------------------------------------------------- touching the screen */

/** Press the visible control with this label — in the top dialog first — like a person would. */
async function press(ctx, label, { exact = false, need = true, within = null } = {}) {
  const r = await ctx.page.evaluate(([t, exact, within]) => {
    const vis = (e) => e.getClientRects().length && !e.closest("[hidden]");
    const ms = [...document.querySelectorAll(".modal")].filter(vis);
    const roots = within ? [...document.querySelectorAll(within)].filter(vis) : ms.length ? [ms[ms.length - 1]] : [document.getElementById("screen"), document];
    const lab = (e) => (e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim();
    const want = t.toLowerCase();
    for (const root of roots) {
      if (!root) continue;
      const cs = [...root.querySelectorAll("button, summary, [role=button], label.toggle-row")].filter((e) => vis(e) && !e.disabled);
      const L = (e) => lab(e).toLowerCase();
      const h = cs.find((e) => L(e) === want) || (!exact && (cs.find((e) => L(e).startsWith(want)) || cs.find((e) => L(e).includes(want))));
      if (h) { h.scrollIntoView({ block: "center" }); h.click(); return lab(h).slice(0, 70); }
    }
    return null;
  }, [label, exact, within]);
  if (r === null) {
    if (need) await ctx.find("stall", `Could not find "${label}" on the screen`, await where(ctx), ctx.bots[0]);
    return false;
  }
  T.taps.push(r);
  await wait(ctx, 260);
  await answerDice(ctx);
  return true;
}

async function where(ctx) {
  return ctx.page.evaluate(() => {
    const m = [...document.querySelectorAll(".modal")].filter((e) => e.getClientRects().length).pop();
    return m ? "dialog: " + (m.querySelector("h2") || {}).textContent : "screen: " + location.hash;
  }).catch(() => "");
}

/** Fill a field (the top dialog's first empty one, or by placeholder/aria-label). */
async function type(ctx, text, hint) {
  const ok = await ctx.page.evaluate(([t, hint]) => {
    const vis = (e) => e.getClientRects().length && !e.closest("[hidden]");
    const ms = [...document.querySelectorAll(".modal")].filter(vis);
    const root = ms.length ? ms[ms.length - 1] : document.getElementById("screen");
    const fs = [...root.querySelectorAll("input[type=text], input:not([type]), input[type=number], input[type=search], textarea")].filter(vis);
    const f = hint ? fs.find((e) => ((e.placeholder || "") + " " + (e.getAttribute("aria-label") || "")).toLowerCase().includes(hint.toLowerCase())) : (fs.find((e) => !e.value) || fs[0]);
    if (!f) return false;
    f.value = t; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, [String(text), hint || ""]);
  if (ok) T.taps.push(`typed “${text}”`);
  return ok;
}

async function topTitle(ctx) {
  const d = await ctx.screen.read("dialog");
  return d ? d.title : null;
}

/** Manual dice entry: type the queued physical dice, or roll one ourselves. */
async function answerDice(ctx) {
  for (let i = 0; i < 40; i++) {
    if ((await topTitle(ctx)) !== "Manual dice") return;
    const prompt = await ctx.page.evaluate(() => (document.querySelector('.modal:last-of-type .field-label') || {}).textContent || "").catch(() => "");
    const top = /1-10\)/.test(prompt) ? 10 : 100;
    // A queued die is [pattern, value] for one kind of roll (the scene test, a Fate d100, a
    // check's d100), so the rolls in between — a setting line, a word pair — take their own.
    const qi = T.queue.findIndex((e) => (Array.isArray(e) ? e[0].test(prompt) : true));
    const v = qi >= 0 ? (Array.isArray(T.queue[qi]) ? T.queue.splice(qi, 1)[0][1] : T.queue.splice(qi, 1)[0]) : ctx.rng.int(1, top);
    await ctx.screen.type("prompt-input", String(v));
    T.dice.push(`${prompt.replace(/^Enter your /, "").replace(/ result.*/, "")}: ${v}`);
    await tap(ctx, "dialog-action", { label: "Use result" });
    await wait(ctx, 200);
  }
}

/** The dossier as stored — for the bundles that change numbers the screen does not all show. */
async function dossier(ctx) {
  return ctx.page.evaluate(() => {
    const id = localStorage.getItem("classified.activeCharacter");
    let all = JSON.parse(localStorage.getItem("classified.characters") || "[]");
    if (!Array.isArray(all)) all = Object.values(all);
    const c = all.find((x) => x.id === id) || null;
    return c && { xp: (c.xp && c.xp.total) || 0, rep: c.reputation || 0, hero: c.state.heroPoints || 0, missions: c.missions || 0,
      gate: !!((c.advancedThisMission.skills || []).length || (c.advancedThisMission.attributes || []).length),
      exhausted: !!c.state.exhausted, firstAid: !!c.state.firstAidUsed, wound: c.state.wound, rank: c.identity.rank, str: Number(c.attributes.str) };
  });
}

/** Referee every tagged result on screen, once each: the procedures whose numbers the book fixes. */
const SEEN = new Set();
async function sweep(ctx) {
  const p = ctx.bots[0];
  const once = async (name, fn) => {
    for (const r of await ctx.screen.all(name)) {
      const k = name + JSON.stringify(r);
      if (SEEN.has(k)) continue;
      SEEN.add(k);
      await fn(r);
    }
  };
  await once("outcome", (o) => ctx.verify(p, "cross-reference", ref.crossReference(o)));
  await once("opposed", (o) => ctx.verify(p, "opposed-procedures", ref.opposed(o)));
  await once("chase", (c) => ctx.verify(p, "chases", ref.chases(c, null)));
  await once("accident", (a) => ctx.verify(p, "chases", ref.chases(null, a)));
  await once("damage", async (d) => { if (d.firearm === "1") await ctx.verify(p, "misfire", ref.misfire(d)); });
  await once("npc", (n) => ctx.verify(p, "npc-generation", ref.npcGeneration(n)));
  await once("event", (e) => ctx.verify(p, "event-focus", ref.eventFocus(e)));
  await once("meaning", async (m) => { const v = ref.meaning(m); if (v.checked) await ctx.verify(p, "meaning-tables", v.out); });
  await once("list-roll", (l) => ctx.verify(p, "adventure-lists", ref.adventureList(l)));
  await once("encounter-order", (o) => ctx.verify(p, "initiative-order", ref.initiative(o)));
  await once("carry", (c) => ctx.verify(p, "encumbrance", ref.encumbrance(c)));
  await once("wound-applied", async (w) => {
    if (w.incoming && w.incoming !== "none") await ctx.verify(p, "wound-accumulation", ref.accumulation(w));
    await ctx.verify(p, "pain-resistance", ref.painResistance({ wound: w.after, paindf: w.paindf }));
    if (w.stunroll) await ctx.verify(p, "stun-table", ref.stunTable(w));
    if (w.scarroll || Number(w.scarchance)) await ctx.verify(p, "scars", ref.scars(w));
    if (w.raw !== undefined && T.hit) {
      const v = ref.hitReductions(w, T.hit);
      if (T.hit.kind === "bare" || T.hit.kind === "blunt") await ctx.verify(p, "strength-shrug", v.shrug);
      await ctx.verify(p, "hero-spends", v.hero);
    }
  });
}

/** Press Done down a chain of results (a seduction stage and its resistance, two gambling hands),
 *  refereeing each, and stop on the last dialog so the step's picture shows how it ended. */
async function finishChain(ctx) {
  for (let i = 0; i < 6; i++) {
    await sweep(ctx);
    if (!(await ctx.screen.has("roll-done"))) break;
    const d = await ctx.screen.all("dialog");
    await tap(ctx, "roll-done"); T.taps.push("Done");
    await wait(ctx, 400);
    await answerDice(ctx);
    if ((await ctx.screen.all("dialog")).length < d.length && !(await ctx.screen.has("roll-done"))) break;
  }
  await sweep(ctx);
}

async function closeAll(ctx) {
  for (let i = 0; i < 8; i++) {
    await sweep(ctx);
    const d = await ctx.screen.read("dialog");
    if (!d) return;
    if (d.locked === "1") { await tap(ctx, "dialog-action", { kind: "primary" }); await wait(ctx, 200); await answerDice(ctx); continue; }
    if (await ctx.screen.has("roll-done")) { await tap(ctx, "roll-done"); await wait(ctx, 200); continue; }
    if (!(await ctx.screen.closeDialogs(1))) await tap(ctx, "dialog-action", { kind: "primary" });
    await wait(ctx, 150);
  }
}

async function go(ctx, route) {
  await closeAll(ctx);
  if (!(await ctx.screen.has("nav", { route }))) {
    const owner = { sheet: "sheet", gear: "sheet", advance: "sheet", create: "sheet", mission: "mission", solo: "mission", combat: "mission", rules: "files", play: "files", log: "files", settings: "files", files: "files", gm: "gm" }[route];
    if (owner && owner !== route) await tap(ctx, "nav", { route: owner });
    await wait(ctx, 250);
    if (route === "rules" || route === "play" || route === "log" || route === "settings") {
      const label = { rules: "Rules", play: "Training", log: "Roll log", settings: "Settings" }[route];
      if (!(await ctx.screen.has("nav", { route }))) { await press(ctx, label); return; }
    }
  }
  await tap(ctx, "nav", { route });
  await wait(ctx, 300);
}

async function setManualDice(ctx, on, values = []) {
  await go(ctx, "settings");
  const now = await ctx.page.evaluate(() => JSON.parse(localStorage.getItem("classified.settings") || "{}").manualDice === true);
  if (now !== on) await press(ctx, "Manual dice entry");
  T.queue = values.slice();
}

/** The roll dialog → Roll → result: referee it and finish, reading the dice into the step. */
async function rollAndFinish(ctx, { spend = false } = {}) {
  const p = ctx.bots[0];
  const a = await F.agent(ctx);
  const setup = await ctx.screen.read("roll-setup");
  if (setup) await ctx.verify(p, "df-standing", ref.rollSetup(setup, { wound: a && a.wound }));
  if (setup) await press(ctx, "Roll", { exact: true });
  await wait(ctx, 600);
  const r = await ctx.screen.read("roll-result");
  if (!r) return null;
  T.dice.push(`d100 ${r.roll} against Success Chance ${r.sc} (Base ${r.base} × DF ${r.df})`);
  const v = ref.rollResult(r);
  await ctx.verify(p, "df-ladder", v.ladder);
  await ctx.verify(p, "success-chance", v.sc);
  await ctx.verify(p, "base-cap", v.cap);
  await ctx.verify(p, Number(r.roll) >= 100 ? "hundred-fails" : "quality-bands", Number(r.roll) >= 100 ? v.hundred : v.quality);
  const d = await ctx.screen.read("damage");
  if (d) await ctx.verify(p, "wound-rank", ref.damage(d));
  await sweep(ctx);
  let res = r;
  if (spend && Number(r.quality) > 1 && (await ctx.screen.has("hero-spend"))) {
    await tap(ctx, "hero-spend"); T.taps.push("Spend 1 → improve"); await wait(ctx, 150);
    res = await ctx.screen.read("roll-result");
    await ctx.verify(p, "hero-shift", ref.rollResult(res).hero);
  }
  return res;
}

/** Done on a result, checking the Hero Point award. */
async function done(ctx, r) {
  if (!r) { await closeAll(ctx); return; }
  const p = ctx.bots[0];
  const before = Number(r.hero);
  await sweep(ctx);
  await tap(ctx, "roll-done"); T.taps.push("Done");
  await wait(ctx, 300);
  const a = await F.agent(ctx);
  if (r.hero !== "" && a) await ctx.verify(p, "hero-earn", ref.heroEarn({ quality: Number(r.quality), spent: Number(r.herospent), combat: r.combat === "1", before, after: Number(a.hero) }));
  await answerDice(ctx);
}

const Q = ref.QNAME;
const WN = { none: "no wound", stun: "Stun", light: "Light Wound", medium: "Medium Wound", heavy: "Heavy Wound", incap: "Incapacitated", killed: "Killed" };
const qn = (r) => (r ? Q[r.quality] : "—");

/** Take a hit on the open dossier: the hit dialog, armour, a shrug-off, Hero Points, then it lands. */
async function takeHit(ctx, { quality, dr, kind, targeted = false, armour = "None", shrug = null, spend = 0 }) {
  const p = ctx.bots[0];
  const a = await dossier(ctx);
  T.hit = { kind, str: a.str };
  await press(ctx, "From a hit");
  await press(ctx, Q[quality] + " (");
  await press(ctx, dr, { exact: true });
  await press(ctx, { firearm: "Firearm", cutting: "Blade or point", blunt: "Blunt weapon", bare: "Bare hands" }[kind], { exact: true });
  if (targeted) { await ctx.page.evaluate(() => { const l = [...document.querySelectorAll(".modal label")].find((x) => /Targeted Blow/.test(x.textContent)); if (l) l.querySelector("input").click(); }); T.taps.push("Targeted Blow / Specific Fire"); await wait(ctx, 150); }
  await press(ctx, armour, { exact: true });
  const h = await ctx.screen.read("hit-setup");
  if (h) await ctx.verify(p, "armour", ref.armour(h));
  await tap(ctx, "hit-go"); T.taps.push("Take the hit"); await wait(ctx, 300);
  if (shrug !== null) {
    await press(ctx, "Roll Strength");
    await wait(ctx, 500);
    const r = await ctx.screen.read("roll-result");
    if (r) { T.dice.push(`Strength d100 ${r.roll} against Success Chance ${r.sc}`); await done(ctx, r); }
  }
  if (await ctx.screen.has("prompt-input")) {
    await ctx.screen.type("prompt-input", String(spend)); T.taps.push(`spend ${spend} Hero Point(s)`);
    await press(ctx, "Spend", { exact: true });
    await wait(ctx, 400);
  }
  await answerDice(ctx);
  const w = await ctx.screen.read("wound-applied");
  await sweep(ctx);
  return { h, w };
}

/* ---------------------------------------------------------------- the beat */

const LINES = [
  "the corridor goes quiet, too quiet", "a door clicks shut somewhere below", "I keep my hand near the pistol",
  "the contact's smile does not reach his eyes", "rain hammers the window of the safe house", "the tram bell covers my footsteps",
  "somebody has been through the files before me", "the cipher clerk will not meet my eye", "a car idles across the street, lights off",
];
let lineI = 0;

/** Write a line on the newest result (or skip), and take the step for it. */
async function beat(ctx, { skip = false } = {}) {
  await go(ctx, "mission");
  if (!(await ctx.screen.has("beat-box"))) return null;
  const box = await ctx.screen.read("beat-box");
  if (skip) { await tap(ctx, "beat-skip"); T.taps.push("Skip"); await wait(ctx, 200); return null; }
  const line = (box.starter || "") + LINES[lineI++ % LINES.length] + ".";
  await ctx.screen.type("beat-box", line); T.taps.push(`wrote “${line}”`);
  await tap(ctx, "beat-write"); T.taps.push("Write it");
  await wait(ctx, 250);
  const card = (await ctx.screen.all("feed-card"))[0];
  if (!card || card.story !== line) await ctx.find("consistency", "The line written on a beat is not what its card shows", "", ctx.bots[0]);
  return line;
}

/* ---------------------------------------------------------------- the tour itself */

async function play(ctx) {
  reset();
  hookVerify(ctx);
  const p = ctx.bots[0];
  const act = (label, fn) => ctx.act(p, label, async () => { try { await fn(); } finally { await answerDice(ctx); } });

  /* ================================================================ 1. recruitment and creation */
  section("1 · Recruitment and the creation wizard", "A first launch is a recruitment, not a menu. The tour builds an agent of its own in the wizard to show every creation rule, then recruits one of the book's published agents — wider skills — to play the mission.");

  await act("first launch", async () => {
    await step(ctx, { title: "The first screen: choose your agent", story: "The app opens on a recruitment: five published agents to swipe, and a card to build your own. No menu, no sign-in.",
      how: "Nothing to tap yet.", covers: ["fn:recruitment"] });
    await press(ctx, "Build my own");
    await press(ctx, "Rookie");
    await press(ctx, "Female", { exact: true });
    await press(ctx, "Roll a name");
    const name = await ctx.page.evaluate(() => (document.querySelector('#screen input[type=text]') || {}).value || "");
    ctx.mem.builtName = name;
    const b = await ctx.screen.read("wiz-budget");
    await step(ctx, { title: "Rank, gender and a rolled name", story: `A Rookie gets ${b.budget} Creation Points and 3 Hero Points. Choosing Female picks the given-name table; Roll a name gives "${name}" — a d100 given name and a d100 surname.`,
      rule: "Rank sets Creation Points (Rookie 300, Agent 600, Special Agent 900) and starting Hero Points (3 / 6 / 9). Every character starts with Charisma and Driving at rank 1.", cite: "Core Ch.2; names are the app's own tables (R12)",
      covers: ["fn:wizard", "fn:name-roll", "rule:hero-start", "rule:creation"] });
    await ctx.verify(p, "hero-start", b && Number(b.budget) === 300 ? [] : [{ message: `A Rookie's budget reads ${b && b.budget}, the book says 300` }]);
  });

  await act("traits", async () => {
    await press(ctx, "Next", { exact: true });
    await press(ctx, "5'8\"");
    await press(ctx, "135-149 lbs");
    await press(ctx, "Attractive");
    const b = await ctx.screen.read("wiz-budget");
    await step(ctx, { title: "Height, weight and appearance", story: `Being unremarkable is expensive. She is 5'8"–5'9" (16 CP, +5 Reputation), 135–149 lbs (16 CP, +5) and Attractive (12 CP, +20). Traits now cost ${b.physical} CP.`,
      rule: "Height and weight are separate purchases from the Physical Traits Table; Average is dearest, extremes cheapest but they add Reputation. Appearance also sets the Seduction modifier.", cite: "Core Ch.2, Physical Traits Table (R4, A11)", covers: ["fn:wizard-traits", "rule:creation"] });
    await ctx.verify(p, "creation", Number(b.physical) === 16 + 16 + 12 ? [] : [{ message: `Traits cost ${b.physical} CP; the table gives 16 + 16 + 12 = 44` }]);
  });

  await act("characteristics", async () => {
    await press(ctx, "Next", { exact: true });
    for (const [k, n] of [["str", 9], ["dex", 3], ["per", 3]]) for (let i = 0; i < n; i++) { await tap(ctx, "wiz-up", { key: k }); await wait(ctx, 80); }
    T.taps.push("STR +9, DEX +3, PER +3");
    const b = await ctx.screen.read("wiz-budget");
    const cost = { 5: 0, 6: 10, 7: 20, 8: 30, 9: 40, 10: 50, 11: 60, 12: 80, 13: 100, 14: 120, 15: 140 };
    const want = cost[14] + cost[8] + cost[8];
    await ctx.verify(p, "creation", Number(b.attributes) === want ? [] : [{ message: `Characteristics STR 14, DEX 8, PER 8 cost ${b.attributes}; the table gives ${want}` }]);
    await step(ctx, { title: "Characteristics", story: `Everything starts at 5. Strength to 14 — strong enough to shrug off a blow — and DEX and PER to 8: ${b.attributes} Creation Points, ${b.remaining} left.`,
      rule: "Point-buy: 6 = 10, 7 = 20, 8 = 30 … 12 = 80, 13 = 100, 14 = 120, 15 = 140 Creation Points.", cite: "Core Ch.2 (§3.4)", covers: ["fn:wizard-characteristics", "rule:creation"] });
  });

  await act("profession", async () => {
    await press(ctx, "Next", { exact: true });
    await press(ctx, "Journalist");
    await tap(ctx, "wiz-up", { key: "years" }); await wait(ctx, 120);
    await tap(ctx, "wiz-up", { key: "years" }); await wait(ctx, 120);
    T.taps.push("Years +2");
    const foe = await ctx.page.evaluate(() => [...document.querySelectorAll("#screen .chip")].filter((e) => !e.disabled).slice(0, 2).map((e) => { e.click(); return e.textContent.trim(); }));
    T.taps.push(...foe.map((f) => "Field: " + f));
    await wait(ctx, 200);
    const b = await ctx.screen.read("wiz-budget");
    await step(ctx, { title: "Profession, years and Fields of Experience", story: `Two years as a Journalist: age 27, +12 Reputation, ${b.profession} bonus points for the profession's own skills, and two Fields of Experience (${foe.join(", ") || "—"}).`,
      rule: "Each profession year gives 2 Creation Points for that profession's skills, one Field of Experience slot, 6 Reputation and a year of age from 25. Two General Fields may stand in for one profession Field.", cite: "Core Ch.2 (§3.7, L10)", covers: ["fn:wizard-profession", "rule:creation"] });
  });

  await act("skills", async () => {
    await press(ctx, "Next", { exact: true });
    for (const [k, n] of [["stealth", 3], ["firecombat", 2], ["perception", 0], ["evasion", 1]]) for (let i = 0; i < n; i++) { await tap(ctx, "wiz-up", { key: k }); await wait(ctx, 80); }
    T.taps.push("Stealth to 3, Fire Combat to 2, Evasion 1");
    const up = await ctx.screen.read("wiz-up", { key: "firecombat" });
    const b = await ctx.screen.read("wiz-budget");
    await ctx.verify(p, "creation", up && Number(up.max) === 10 ? [] : [{ message: `Fire Combat (DEX 8, PER 8) has a rank cap of ${up && up.max}; the book gives the highest underlying characteristic + 2 = 10` }]);
    await step(ctx, { title: "Skills", story: `Stealth to rank 3, Fire Combat 2, Evasion 1. Each new skill costs 10 Creation Points and each further rank 2; skills now cost ${b.skills} CP, ${b.remaining} left.`,
      rule: "10 CP to acquire, 2 per further rank; rank cap = highest underlying characteristic + 2 (Language uncapped); Base Chance = formula + rank, capped at 30.", cite: "Core Ch.3 (§3.6)", covers: ["fn:wizard-skills", "rule:creation", "rule:base-cap"] });
  });

  await act("weaknesses and abilities", async () => {
    await press(ctx, "Next", { exact: true });
    await press(ctx, "Superstition");
    const b = await ctx.screen.read("wiz-budget");
    await step(ctx, { title: "A Weakness", story: `Superstition: +8 Creation Points (budget now ${b.budget}), and a Willpower roll whenever it comes into play.`,
      rule: "Weaknesses grant 5–13 Creation Points; the book suggests at most two. A triggered Weakness forces a Willpower roll; failure raises the Difficulty Factor of the action at hand.", cite: "Core Ch.2 (§3.7, §3.9)", covers: ["fn:wizard-weakness", "rule:creation"] });
    await ctx.verify(p, "creation", Number(b.weakness) === 8 ? [] : [{ message: `Superstition reads +${b.weakness} CP; the book gives +8` }]);
    await press(ctx, "Next", { exact: true });
    await press(ctx, "Cryptography");
    await press(ctx, "Next", { exact: true });
    await step(ctx, { title: "The fourth Ability, and the review", story: "Every agent has Connoisseur, First Aid and their native language at a fixed Base Chance of 20; she picks Cryptography as the fourth. The review checks the whole dossier is legal.",
      rule: "Abilities: fixed Base Chance 20, never improvable.", cite: "Core Ch.3 (§3.6)", covers: ["fn:wizard-abilities", "fn:wizard-review", "rule:creation"] });
    await press(ctx, "Create dossier");
    await closeAll(ctx);
    await step(ctx, { title: "The dossier is filed", story: `${ctx.mem.builtName} is created and opens on her dossier.`, covers: ["fn:wizard-create", "fn:sheet"] });
  });

  await act("a published agent", async () => {
    await go(ctx, "create");
    await step(ctx, { title: "Dossiers: your agents, and the published ones", story: "The Agent strip's Dossiers page lists the agents on this phone and the five published ones. This is also how a table passes the phone between players.", covers: ["fn:dossiers"] });
    await tap(ctx, "pregen", { name: "Aidan Hunter" }); T.taps.push("Aidan Hunter");
    await wait(ctx, 400);
    const a = await F.agent(ctx);
    ctx.mem.charId = a && a.id;
    await step(ctx, { title: "Aidan Hunter, Special Agent, joins", story: "The tour plays the mission with Aidan Hunter, the published Special Agent: 9 Hero Points and the widest skill list of the five.",
      rule: "Published samples run on player rules; their Base Chances are derived from the characteristics, so the sheets' arithmetic slips are corrected.", cite: "Character Sheets & Sample PCs (§3.19)", covers: ["fn:pregen"] });
    await go(ctx, "sheet");
    await press(ctx, "Add a dossier photograph");
    await press(ctx, "Change the look", { need: false });
    await press(ctx, "teal", { need: false });
    await step(ctx, { title: "Make it yours: the look", story: "No photograph, so the dossier wears a silhouette; the stamp colour he picks becomes the app's accent while he is open.", covers: ["fn:look"] });
    await closeAll(ctx);
  });

  /* ================================================================ 2. the dossier */
  section("2 · The dossier", "Everything on the sheet is a control. The tour rolls a characteristic, an Ability, a language and a Weakness from it, opens the derived panels and the wound panel, and then walks Gear's three drawers.");

  await act("characteristic roll", async () => {
    await go(ctx, "sheet");
    await press(ctx, "Perception 14");
    const r = await rollAndFinish(ctx);
    await step(ctx, { title: "A characteristic check from the sheet", story: `Aidan tests his Perception straight off the dossier: ${qn(r)}.`, rule: "A characteristic check rolls against the characteristic itself as the Base Chance, × the Difficulty Factor (base 5).", cite: "Core Ch.1 (§3.1)", covers: ["fn:roll-characteristic", "rule:success-chance", "rule:quality-bands"] });
    await done(ctx, r);
  });
  await act("ability roll", async () => {
    await press(ctx, "First Aid, Base Chance 20");
    const r = await rollAndFinish(ctx);
    await step(ctx, { title: "An Ability", story: `First Aid is an Ability at a fixed Base Chance of 20: ${qn(r)}.`, rule: "Abilities have a fixed Base Chance of 20 and are never improved.", cite: "Core Ch.3 (§3.6)", covers: ["fn:roll-ability"] });
    await done(ctx, r);
  });
  await act("weakness", async () => {
    await press(ctx, "Background");
    await press(ctx, "Sexual Attraction");
    const r = await rollAndFinish(ctx);
    await step(ctx, { title: "Resisting a Weakness", story: `His Sexual Attraction weakness comes into play; he rolls Willpower to resist it: ${qn(r)}.`, rule: "A triggered Weakness forces a Willpower roll; failure raises the Difficulty Factor of the action at hand.", cite: "Core Ch.2 (§3.9)", covers: ["fn:weakness-roll"] });
    await done(ctx, r);
  });
  await act("derived", async () => {
    await press(ctx, "Speed3");
    await step(ctx, { title: "Derived values", story: "Speed 3 from Perception + Dexterity; the panel shows what it buys — attacks per round, movement, the Draw bonus.",
      rule: "Speed from PER + DEX: <8 → 0, 8–15 → 1, 16–23 → 2, 24–30 → 3. Draw bonus +20 per point; movement 10 × Speed feet.", cite: "Core Ch.2 (§3.5)", covers: ["fn:derived", "rule:derived-stats"] });
    const sp = await ctx.page.evaluate(() => (document.querySelector(".modal") || {}).innerText || "");
    await ctx.verify(p, "derived-stats", /\b3\b/.test(sp) ? [] : [{ message: "Speed panel does not show Speed 3 for PER 14 + DEX 12" }]);
    await closeAll(ctx);
  });

  await act("gear", async () => {
    await go(ctx, "gear");
    await step(ctx, { title: "Gear: what he carries", story: "Three drawers. Carried shows the Walther P99, cash and carried weight against his Carrying Capacity.",
      rule: "Carrying Capacity by Strength (STR 9: 101–150 lbs), held for Willpower minutes before exhaustion at −3 DF.", cite: "Core Ch.2 (§3.16)", covers: ["fn:gear", "rule:encumbrance"] });
    const carry = await ctx.screen.read("carry");
    if (carry) await ctx.verify(p, "encumbrance", ref.encumbrance(carry));
    await press(ctx, "Armoury");
    await press(ctx, "Walther PPK");
    await closeAll(ctx);
    await type(ctx, "Level 2", "Search weapons");
    await wait(ctx, 200);
    await press(ctx, "Level 2 Body Armor");
    await press(ctx, "Add to dossier");
    await step(ctx, { title: "Body armour from the Armoury", story: "He draws a Level 2 vest: three Damage Rank steps off a firearm, two off a blade, one off a blunt blow — and nothing at all against a Targeted Blow or Specific Fire.",
      rule: "Body armour reduces the incoming Damage Rank before the wound is read; a successful Targeted Blow or Specific Fire ignores it.", cite: "Core Ch.8, Body Armour (§3.10)", covers: ["fn:body-armour", "rule:armour"] });
    await closeAll(ctx);
    await press(ctx, "Build one");
    for (let i = 0; i < 4; i++) { const opts = await ctx.screen.all("option"); if (!opts.length) break; await tap(ctx, "option", { key: opts[0].key }); T.taps.push("part: " + opts[0].label); await wait(ctx, 150); }
    await step(ctx, { title: "The Armoury, and building a bug", story: "From the catalogue a Walther PPK; then a bug built from its four parts, priced with the 10 per cent assembly surcharge.",
      rule: "Agency agents are equipped by their organisation; the bug system totals medium, transmission, storage and power, then adds 10%.", cite: "Core Ch.8 (A18)", covers: ["fn:armoury", "fn:bug-builder"] });
    await closeAll(ctx);
    await press(ctx, "Garage");
    await press(ctx, "Fit a modification");
    const mods = await ctx.screen.all("option");
    if (mods.length) { await tap(ctx, "option", { key: mods[0].key }); T.taps.push("mod: " + mods[0].label); }
    await wait(ctx, 200);
    await step(ctx, { title: "The Garage: a modification", story: "His Porsche 911 has Modification Points; fitting one spends them — the same points decide how much damage the car absorbs for him.",
      rule: "Vehicles carry Modification Points that both limit modifications and set what the vehicle absorbs for its occupants.", cite: "Core Ch.8 (§3.16, A17)", covers: ["fn:garage", "fn:vehicle-mod"] });
    await closeAll(ctx);
  });

  /* ================================================================ 3. solo play on */
  section("3 · Going solo", "Solo play adds a second system, the Mythic Game Master Emulator, which stands in for the referee: a Fate question answers what is true, the Chaos Factor says how wild things are, and scenes are tested before they open.");

  await act("solo on", async () => {
    await go(ctx, "mission");
    await press(ctx, "Playing alone?");
    await step(ctx, { title: "The offer to play alone", story: "With no referee, the Mission offers solo play and explains what it adds before switching anything on.", covers: ["fn:solo-offer"] });
    await press(ctx, "Turn on solo play");
    await closeAll(ctx);
    await go(ctx, "mission");
    await step(ctx, { title: "A mission with no briefing yet", story: "Solo is on. The Mission's one big button says what comes next: Brief me.", covers: ["fn:mission"] });
  });

  await act("briefing", async () => {
    if ((await ctx.screen.read("mission-go") || {}).phase === "none") {
      await tap(ctx, "mission-go"); T.taps.push("New mission"); await wait(ctx, 400);
      await step(ctx, { title: "No mission open: New mission", story: "Solo is on but there is no adventure yet; New mission opens one and lands on its briefing.", covers: ["fn:new-mission"] });
    }
    await tap(ctx, "mission-go"); T.taps.push("Brief me"); await wait(ctx, 600);
    const brief = await ctx.page.evaluate(() => (document.querySelector(".modal") || {}).innerText || "");
    ctx.mem.brief = brief.replace(/\s+/g, " ").slice(0, 300);
    await step(ctx, { title: "Brief me: the mission is rolled", story: "One tap rolls the whole briefing off the authored Meaning Tables: a codename, what he is after, what is in the way, his cover, a rumour, and a Primary Opponent with a Classified stat block.",
      rule: "The briefing is the app's own scaffold (S14); each row is a word pair from a Meaning Table, and the opponent comes from the book's NPC generator.", cite: "App aid S14–S16; Core Ch.10 for the NPC", covers: ["fn:briefing", "rule:meaning-tables", "rule:npc-generation"] });
  });

  /* ================================================================ 4. scene 1, expected */
  section("4 · Scene 1 — the expected scene", "Start scene sets the place, asks what you expect, and tests it against the Chaos Factor.");

  await act("start scene 1", async () => {
    await setManualDiceQuiet(ctx, true, [[/scene test/, 9]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); T.taps.push("Start scene 1"); await wait(ctx, 600);
    await answerDice(ctx);
    await step(ctx, { title: "The slate: where the scene opens", story: "The setting arrives already rolled — the city, a place in it, the time and weather, a detail — each line editable, the city held until he travels.",
      rule: "Setting the scene is the app's own aid (S25): City table d100, then Location, Weather & Time and Sensory Detail Meaning Tables.", cite: "App aid S25", covers: ["fn:scene-setting"] });
    await type(ctx, "Meet the cipher clerk at the café", "safe house");
    await press(ctx, "Test the scene");
    const t = await ctx.screen.read("scene-test");
    if (t) { await ctx.verify(p, "scene-test", ref.sceneTest(t)); T.dice.push(`scene test d10 ${t.roll} against Chaos Factor ${t.chaos}`); }
    await step(ctx, { title: "The scene test: expected", story: `A d10 of ${t && t.roll} beats Chaos Factor ${t && t.chaos}, so the scene plays as he expected.`, rule: "Scene test: d10 over the Chaos Factor plays the expected scene; at or under, odd alters it and even interrupts it.", cite: "Mythic GME (T66)", covers: ["fn:scene-test", "rule:scene-test"] });
    await press(ctx, "Play scene 1");
    await setManualDiceQuiet(ctx, false);
    await go(ctx, "mission");
    await beat(ctx);
    await step(ctx, { title: "What happens? — the first beat", story: "Every result asks what it meant. He finishes the starter line, and the card now leads with his words.", rule: "Story beats are the app's own aid (§3.20.7).", cite: "App aid §3.20.7", covers: ["fn:beat-write", "fn:next-moves"] });
  });

  await act("a check", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); T.taps.push("What do you do?"); await wait(ctx, 250);
    await step(ctx, { title: "What do you do? — the eight verbs", story: "Inside a scene the big button opens eight verbs as pictures: try something, fight, ask the oracle, something happens, inspire me, other moves, I'm hurt, end the scene.", covers: ["fn:verbs"] });
    await press(ctx, "Try something");
    await tap(ctx, "tile", { key: "skill:localcustoms" }); T.taps.push("Local Customs"); await wait(ctx, 300);
    const r = await rollAndFinish(ctx);
    await step(ctx, { title: "A skill check: Local Customs", story: `He reads the café's etiquette to fit in: ${qn(r)}.`, rule: "Base Chance × Difficulty Factor = Success Chance; the d100 against that row of the Success Quality Table gives Superb, Great, Good, Fair or Failure.", cite: "Core Ch.1 (§3.1)", covers: ["fn:verb-try", "rule:success-chance", "rule:quality-bands", "rule:df-ladder"] });
    await done(ctx, r);
    await beat(ctx);
  });

  await act("untrained check", async () => {
    await setToggle(ctx, "Show untrained skills", "showUntrained", true);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Try something");
    await tap(ctx, "tile", { key: "skill:interrogation" }); T.taps.push("Interrogation (untrained)"); await wait(ctx, 300);
    const s = await ctx.screen.read("roll-setup");
    await step(ctx, { title: "An untrained skill: the −3 is automatic", story: `Interrogation is untrained: the dialog uses his characteristics alone and moves the Difficulty Factor three steps down the ladder, to ${s && s.effective}, by itself.`,
      rule: "Untrained use: characteristic-only Base Chance at −3 Difficulty Factor (Language can never be used untrained).", cite: "Core Ch.3 (§3.1, A9)", covers: ["fn:untrained", "rule:df-standing"] });
    const r = await rollAndFinish(ctx);
    await done(ctx, r);
    await beat(ctx, { skip: true });
    await step(ctx, { title: "Skipping a beat", story: "Not every roll needs a line: Skip, and the next steps are offered anyway.", covers: ["fn:beat-skip"] });
  });

  await act("fate", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Ask the oracle");
    await ctx.screen.type("fate-question", "Is the clerk already being watched?"); T.taps.push("typed the question");
    await ctx.screen.type("fate-odds", "5"); T.taps.push("odds: Likely");
    await step(ctx, { title: "Ask the oracle: the Fate dial", story: "He asks a yes/no question and sets how likely it is on a slider across the nine printed odds; the bar shows the chance of a Yes at the current Chaos Factor.", covers: ["fn:fate-dial"] });
    await tap(ctx, "fate-ask"); T.taps.push("Ask"); await wait(ctx, 600);
    await fateVerdict(ctx);
    await step(ctx, { title: "The Fate answer", story: `${await fateLine(ctx)}`, rule: "Fate Chart: the odds against the Chaos Factor give a target; d100 at or under is Yes. The lowest fifth of the Yes range is an Exceptional Yes, the top fifth of the No range an Exceptional No.", cite: "Mythic GME, printed Fate Chart (T62, S2)", covers: ["fn:fate", "rule:fate-target", "rule:fate-answer", "rule:fate-event"] });
    await closeAll(ctx);
    await beat(ctx);
  });

  await act("exceptional and doubles", async () => {
    await setManualDiceQuiet(ctx, true, [[/Fate d100/, 2]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Ask the oracle");
    await ctx.screen.type("fate-question", "Does the clerk have the key on him?");
    await ctx.screen.type("fate-odds", "4");
    await tap(ctx, "fate-ask"); T.taps.push("Ask"); await wait(ctx, 600);
    await fateVerdict(ctx);
    await step(ctx, { title: "An Exceptional Yes", story: `With physical dice — a 02 — the answer lands in the bottom fifth of the Yes range. ${await fateLine(ctx)}`, rule: "Exceptional Yes: the lowest fifth of the Yes range.", cite: "Mythic GME (S2)", covers: ["fn:manual-dice", "fn:fate-exceptional", "rule:fate-answer"] });
    await closeAll(ctx);
    await beat(ctx);
    T.queue = [[/Fate d100/, 44], [/Event Focus/, 23]];
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Ask the oracle");
    await ctx.screen.type("fate-question", "Is there a second way out of the café?");
    await ctx.screen.type("fate-odds", "4");
    await tap(ctx, "fate-ask"); T.taps.push("Ask"); await wait(ctx, 600);
    await fateVerdict(ctx);
    await step(ctx, { title: "Doubles: a Random Event as well", story: `A 44 is doubles, and 4 is at or under the Chaos Factor, so as well as the answer a Random Event fires — and the dialog will not let him walk away from it. ${await fateLine(ctx)}`,
      rule: "Doubles 11–99 whose digit is at or under the Chaos Factor fire a Random Event as well as answering.", cite: "Mythic GME (S3)", covers: ["fn:fate-event", "rule:fate-event"] });
    await press(ctx, "Roll the Random Event", { need: false }) || await tap(ctx, "dialog-action", { kind: "primary" });
    await wait(ctx, 400);
    await eventStep(ctx, "The Random Event it fired");
    await setManualDiceQuiet(ctx, false);
    await closeAll(ctx);
    await beat(ctx);
  });

  await act("next move", async () => {
    await go(ctx, "mission");
    const moves = await ctx.screen.all("next-move");
    await step(ctx, { title: "The next steps a result offers", story: `Under the newest beat: ${moves.map((m) => m.text).join(" · ")}. Each opens a procedure the app already has; none re-rolls, because Classified has no re-roll and Mythic asks a new question rather than the same one.`, covers: ["fn:next-moves"] });
    const words = moves.find((m) => m.verb === "words");
    if (words) {
      await tap(ctx, "next-move", { verb: "words" }); T.taps.push("Inspire me"); await wait(ctx, 250);
      await press(ctx, "A person");
      await step(ctx, { title: "Inspire me: a word pair", story: "A word pair off the Adversary table — a prompt to interpret, not an answer.", rule: "Meaning Tables are rolled as a word pair; the same word twice is amplification.", cite: "Mythic Magazine 38 (T70)", covers: ["fn:inspire", "rule:meaning-tables"] });
      await closeAll(ctx);
      await beat(ctx);
    }
  });

  await act("end scene 1", async () => {
    await endScene(ctx, true, "The clerk talks, but someone is listening.");
  });

  /* ================================================================ 5. scene 2, altered */
  section("5 · Scene 2 — an altered scene", "Physical dice force the other two scene-test outcomes, and the Scene Adjustment table's 7–10, which means two different adjustments.");

  await act("start scene 2", async () => {
    const chaos = Number((await ctx.screen.read("scene-card") || {}).chaos) || 5;
    const odd = chaos % 2 === 1 ? chaos : chaos - 1;
    await setManualDiceQuiet(ctx, true, [[/scene test/, Math.max(1, odd)], [/Scene Adjustment/, 8], [/Scene Adjustment/, 6], [/Scene Adjustment/, 6], [/Scene Adjustment/, 9], [/Scene Adjustment/, 3]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); T.taps.push("Start scene 2"); await wait(ctx, 500);
    await answerDice(ctx);
    await type(ctx, "Break into the embassy archive", "safe house");
    await press(ctx, "Test the scene");
    const t = await ctx.screen.read("scene-test");
    if (t) { await ctx.verify(p, "scene-test", ref.sceneTest(t)); T.dice.push(`scene test d10 ${t.roll} against Chaos Factor ${t.chaos}`); }
    await step(ctx, { title: "At or under the Chaos Factor, and odd: altered", story: `A ${t && t.roll} against Chaos Factor ${t && t.chaos} — at or under and odd — alters the scene. One forced step: roll the adjustment.`, rule: "Odd at or under the Chaos Factor alters the scene.", cite: "Mythic GME (T66)", covers: ["fn:scene-altered", "rule:scene-test"] });
    await press(ctx, "Roll the adjustment");
    const a = await ctx.screen.read("scene-adjust");
    if (a) await ctx.verify(p, "scene-adjust", ref.sceneAdjust(a));
    await step(ctx, { title: "Scene Adjustment: Make 2 Adjustments", story: `The d10s ${a && a.rolls}: an 8 means two adjustments; the repeated 6 is rolled again, as is the 9, so the scene gets ${a && a.names.split("|").join(" and ")}.`,
      rule: "Scene Adjustment table: 1–6 one adjustment each; 7–10 Make 2 Adjustments — two different ones, a further 7–10 or a repeat rolled again.", cite: "Mythic GME, printed table (T67, SA14)", covers: ["fn:scene-adjust", "rule:scene-adjust"] });
    await press(ctx, "Play scene");
    await setManualDiceQuiet(ctx, false);
    await go(ctx, "mission");
    await beat(ctx);
  });

  await act("moves", async () => {
    const moves = [
      ["Persuade", "Persuasion: the NPC's reaction and Willpower, then Yes, Perhaps or No off the Persuade Table.", "rule:cross-reference", "Core Ch.9, Persuade Table (§3.2)", async () => { await press(ctx, "Neutral"); }],
      ["First impression", "A Reaction roll for a stranger, with the circumstances that shift it.", "rule:cross-reference", "Core Ch.9, Reactions (T31)", async () => { await press(ctx, "Appropriately dressed"); }],
      ["Take damage", "A wound taken outside a fight, through the accumulation table.", "rule:wound-accumulation", "Core Ch.7 (§3.10)", null],
    ];
    await setManualDiceQuiet(ctx, true, [[/^Enter your d100 result/, 1], [/^Enter your d100 result/, 12]]);
    for (const [label, story, rule, cite, setup] of moves) {
      await go(ctx, "mission");
      await tap(ctx, "mission-go"); await wait(ctx, 200);
      await press(ctx, "Other moves");
      await press(ctx, label);
      if (label === "Take damage") {
        const { h, w } = await takeHit(ctx, { quality: 3, dr: "F", kind: "firearm", armour: "Level 2 Body Armor", spend: 0 });
        await step(ctx, { title: "Take a hit: the armour works", story: `A guard's pistol, Damage Rank F, on a Good. The vest takes ${h && h.steps} steps off — Damage Rank ${h && h.reduced} — so it lands as a ${WN[h && h.wound]} rather than a Medium. He keeps his Hero Points. Now ${WN[w && w.after]}: −1 Difficulty Factor standing, and Pain Resistance at DF ${w && w.paindf} Willpower each round.`,
          rule: "Armour first, then the Wound Rank Table; Hero Points take a wound down one rank each; wounds add up on the accumulation table; Light Wound −1 DF, Pain Resistance DF 7 Willpower.", cite: "Core Ch.7–8 (§3.9, §3.10, §3.3)", covers: ["fn:move-damage", "fn:take-hit", "rule:armour", "rule:hero-spends", "rule:wound-accumulation", "rule:pain-resistance"] });
        await closeAll(ctx);
        continue;
      }
      if (setup) await setup();
      await press(ctx, "Roll", { exact: true, need: false });
      await wait(ctx, 600);
      const r = await ctx.screen.read("roll-result");
      if (r) T.dice.push(`d100 ${r.roll} against Success Chance ${r.sc}`);
      await sweep(ctx);
      const out = await ctx.page.evaluate(() => (document.querySelector(".modal:last-child .modal-body") || document.querySelector(".modal .modal-body") || {}).innerText || "").catch(() => "");
      await step(ctx, { title: label, story: `${story} ${out.replace(/\s+/g, " ").slice(0, 160)}`, rule: story, cite, covers: ["fn:move-" + label.toLowerCase().replace(/\s+/g, "-"), rule] });
      if (r) await done(ctx, r);
      await closeAll(ctx);
    }
    await setManualDiceQuiet(ctx, false);
  });

  await act("standing penalty", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Try something");
    await tap(ctx, "tile", { key: "skill:stealth" }); T.taps.push("Stealth"); await wait(ctx, 300);
    const s = await ctx.screen.read("roll-setup");
    await step(ctx, { title: "A wound weighs on every roll", story: `With a Light Wound the Stealth dialog carries the −1 automatically (Difficulty Factor ${s && s.effective}).`, rule: "Light −1, Medium −2, Heavy and Incapacitated −3, applied to every roll.", cite: "Core Ch.7 (§3.9)", covers: ["rule:df-standing", "fn:auto-conditions"] });
    const r = await rollAndFinish(ctx, { spend: true });
    await step(ctx, { title: "Spending a Hero Point", story: `He spends a Hero Point to shift the result one step: ${Q[r.basequality]} becomes ${qn(r)}. A Superb bought this way earns nothing back.`, rule: "One Hero Point shifts the Success Quality one step; a bought Superb earns no Hero Point.", cite: "Core Ch.2 (§3.3, A4)", covers: ["fn:hero-spend", "rule:hero-shift", "rule:hero-earn"] });
    await done(ctx, r);
    await beat(ctx);
  });

  await act("superb and 100", async () => {
    await setManualDiceQuiet(ctx, true, [[/^Enter your d100 result/, 1]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Try something");
    await tap(ctx, "tile", { key: "skill:electronics" }); T.taps.push("Electronics"); await wait(ctx, 300);
    let r = await rollAndFinish(ctx);
    await done(ctx, r);
    await step(ctx, { title: "A Superb earns a Hero Point", story: `A 01 on Electronics against the archive alarm: Superb, and under the Adventurous style a Superb on a non-combat check earns a Hero Point (now ${(await F.agent(ctx)).hero}).`, rule: "Adventurous: 1 Hero Point on a Superb on any check except Fire Combat and Hand-to-Hand.", cite: "Core Ch.2 (§3.3, A3)", covers: ["rule:hero-earn"] });
    await beat(ctx);
    T.queue = [[/^Enter your d100 result/, 100]];
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Try something");
    await tap(ctx, "tile", { key: "skill:charisma" }); T.taps.push("Charisma"); await wait(ctx, 300);
    r = await rollAndFinish(ctx);
    await step(ctx, { title: "A 100 always fails", story: `Charisma's Success Chance is ${r && r.sc}, over 100 — and still a d100 of 100 fails.`, rule: "A d100 of 100 always fails, whatever the Success Chance.", cite: "Core Ch.1 (§3.1)", covers: ["rule:hundred-fails"] });
    await done(ctx, r);
    await setManualDiceQuiet(ctx, false);
    await beat(ctx);
  });

  await act("more moves", async () => {
    const more = [
      ["Seduce", "Seduction runs in five stages, each at its own Difficulty Factor (10, 9, 8, 6, 4); the target resists with Willpower at a DF equal to the stage's Quality.", "rule:opposed-procedures", "Core Ch.9 (§3.2)", async () => {}],
      ["Interrogate", "Interrogation: the Quality against the victim's Willpower gives a modified Quality, which reads the information yield off the Skill Time and Information table.", "rule:cross-reference", "Core Ch.9 (§3.2)", async () => {}],
      ["Recognised?", "A Reputation check: an observer's Perception Quality against the subject's Reputation band — Yes, Perhaps or No.", "rule:cross-reference", "Core Ch.9 (§3.2)", async () => {}],
      ["Gamble", "Gambling: two sequential checks, the first Quality against the second, read off the game's table.", "rule:cross-reference", "Core Ch.9 (§3.2)", async () => { await press(ctx, "Baccarat"); }],
    ];
    for (const [label, story, rule, cite, setup] of more) {
      await go(ctx, "mission");
      await tap(ctx, "mission-go"); await wait(ctx, 200);
      await press(ctx, "Other moves");
      await press(ctx, "More moves", { need: false });
      await press(ctx, label);
      await setup();
      const go2 = await press(ctx, "Roll stage", { need: false }) || await press(ctx, "Play a hand", { need: false }) || await press(ctx, "Roll", { exact: true, need: false });
      await wait(ctx, 600);
      const r = await ctx.screen.read("roll-result");
      if (r) T.dice.push(`d100 ${r.roll} against Success Chance ${r.sc}`);
      if (label === "Seduce" || label === "Gamble") await finishChain(ctx);
      else await sweep(ctx);
      const out = await ctx.page.evaluate(() => [...document.querySelectorAll(".modal .modal-body")].map((e) => e.innerText).join(" ")).catch(() => "");
      await step(ctx, { title: label, story: `${story} ${out.replace(/\s+/g, " ").slice(0, 160)}`, rule: story, cite, covers: ["fn:move-" + label.toLowerCase().replace(/[^a-z]+/g, "-"), rule] });
      await closeAll(ctx);
    }
    // Disguise and its observer, Tailing and its Sixth Sense check: the Quality becomes the opponent's DF.
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Other moves"); await press(ctx, "More moves", { need: false }); await press(ctx, "Tail someone");
    await press(ctx, "Driving");
    const r = await rollAndFinish(ctx);
    await done(ctx, r);
    await press(ctx, "Roll", { exact: true, need: false });
    await wait(ctx, 500);
    const o = await ctx.screen.read("opposed");
    await sweep(ctx);
    await step(ctx, { title: "Tail someone", story: `He tails the courier by car at Difficulty Factor 5: ${qn(r)}. The courier's Sixth Sense — the GM's roll, made by the app — goes at twice his Quality: Difficulty Factor ${o && o.df}.`, rule: "Tailing: movement skill at DF 5; the target's Sixth Sense at DF = twice the Quality (10 on a failure).", cite: "Core Ch.8 (§3.2, T84)", covers: ["fn:move-tail", "rule:opposed-procedures"] });
    await closeAll(ctx);
    await beat(ctx);
  });

  await act("event and inspire", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Something happens");
    await wait(ctx, 400);
    await eventStep(ctx, "Something happens: a Random Event");
    await closeAll(ctx);
    await beat(ctx);
  });

  await act("lists", async () => {
    await go(ctx, "solo");
    await press(ctx, "Board", { exact: true });
    await step(ctx, { title: "The Case board: threads, characters, mysteries", story: "The briefing put the objective and the complication on Threads and the opponent on Characters. The board is cork with index cards; red string ties a mystery to what it hangs on.", covers: ["fn:board"] });
    await press(ctx, "+ Add");
    await type(ctx, "Find out who tipped off the embassy");
    await press(ctx, "Add", { exact: true, need: false }) || await press(ctx, "OK", { exact: true });
    await press(ctx, "Raise the weight", { need: false });
    await press(ctx, "Randomise threads");
    await step(ctx, { title: "A new thread, weighted, and the list randomised", story: "He adds a thread, raises its weight (an entry listed twice comes up twice as often) and rolls the list.", rule: "Adventure Lists: 25 slots each, weighted by repeated entry; randomising rolls d100 across the slots.", cite: "Mythic GME (T69)", covers: ["fn:lists", "rule:adventure-lists"] });
    await closeAll(ctx);
    await press(ctx, "+ New");
    await press(ctx, "objective", { need: false });
    await closeAll(ctx);
    await press(ctx, "Mark a clue", { need: false });
    await type(ctx, "The archive log was altered the night before");
    await press(ctx, "Mark", { need: false });
    await wait(ctx, 500);
    await step(ctx, { title: "A mystery and its first clue", story: "He opens a mystery on the objective and marks a clue with the line that produced it; each clue raises the odds and Fate decides whether it breaks open now.", rule: "Mysteries are the app's own aid (S20, S21, S23): clues set the odds, 1 Very Unlikely … 6+ Nearly Certain.", cite: "App aid S20–S23", covers: ["fn:mystery", "rule:mystery"] });
    await closeAll(ctx);
  });

  await act("oracle page tables", async () => {
    await go(ctx, "solo");
    await press(ctx, "Oracle", { exact: true });
    await ctx.page.evaluate(() => { for (const d of document.querySelectorAll("#solo-page-oracle details.acc")) d.open = true; });
    const tables = (await ctx.screen.all("meaning-table")).map((t) => ({ key: t.key, name: t.text }));
    let n = 0;
    for (const t of tables) {
      await ctx.page.evaluate(() => { for (const d of document.querySelectorAll("#solo-page-oracle details.acc")) d.open = true; });
      await tap(ctx, "meaning-table", { key: t.key });
      await wait(ctx, 200); n += 1; T.taps.push(t.name);
      await closeAll(ctx);
    }
    await step(ctx, { title: `Every Meaning Table, once (${n})`, story: `On the Case board's Oracle page he rolls a word pair on every one of the ${n} Meaning Tables — 9 from Mythic Magazine 38 and 28 written for this game, one per subsystem.`, rule: "37 tables of 100 words; rolled as a pair.", cite: "Mythic Magazine 38 (T72–T82)", covers: ["fn:meaning-all", "rule:meaning-tables"] });
  });

  await act("fate check", async () => {
    await go(ctx, "solo");
    await press(ctx, "Scene", { exact: true });
    await press(ctx, "Adventures");
    await press(ctx, "Adventure settings");
    await press(ctx, "Fate mechanic");
    await press(ctx, "Fate Check");
    await closeAll(ctx);
    await setManualDiceQuiet(ctx, true, [[/first d10/, 9], [/second d10/, 9]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Ask the oracle");
    await ctx.screen.type("fate-question", "Is the ambassador in on it?");
    await ctx.screen.type("fate-odds", "8"); T.taps.push("odds: Certain");
    await tap(ctx, "fate-ask"); T.taps.push("Ask"); await wait(ctx, 600);
    const f = await ctx.screen.read("fate-result");
    const total = f ? Number(f.total) : null;
    await ctx.verify(p, "fate-check", f && f.mechanic === "check" ? (total >= 18 && f.answer !== "exceptionalYes" ? [{ message: `Fate Check total ${total} should be an Exceptional Yes (18+)` }] : []) : [{ message: "The Fate Check did not run" }]);
    await step(ctx, { title: "The Fate Check, the chartless mechanic", story: `Switched in Adventure settings, the Fate Check rolls 2d10 and adds the odds and Chaos modifiers. Double 9s with the odds at Certain total ${total}: ${({ yes: "Yes", no: "No", exceptionalYes: "Exceptional Yes", exceptionalNo: "Exceptional No" })[f && f.answer] || ""}. The 9s are doubles but above the Chaos Factor, so no Random Event.`, rule: "Fate Check: 2d10 + odds and Chaos Factor modifiers; 11+ Yes, 18+ Exceptional Yes, 4 or less Exceptional No; doubles within the Chaos Factor fire a Random Event.", cite: "Mythic GME, printed Fate Check page (T64, SA5–SA7)", covers: ["fn:fate-check", "rule:fate-check"] });
    await closeAll(ctx);
    await setManualDiceQuiet(ctx, false);
    await go(ctx, "solo");
    await press(ctx, "Scene", { exact: true });
    await press(ctx, "Adventures"); await press(ctx, "Adventure settings"); await press(ctx, "Fate mechanic"); await press(ctx, "Fate Chart");
    await closeAll(ctx);
    await beat(ctx);
  });

  await act("end scene 2", async () => { await endScene(ctx, false, "The archive was a trap."); });

  /* ================================================================ 6. scene 3, interrupt and combat */
  section("6 · Scene 3 — an interrupt, and a fight", "An even scene-test roll at or under the Chaos Factor interrupts the planned scene with a Random Event. Then the briefing's opponent walks into the encounter tracker.");

  await act("interrupt", async () => {
    const chaos = Number((await ctx.screen.read("scene-card") || {}).chaos) || 6;
    const even = chaos % 2 === 0 ? chaos : chaos - 1;
    await setManualDiceQuiet(ctx, true, [[/scene test/, Math.max(2, even)]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 500);
    await answerDice(ctx);
    await type(ctx, "Lie low at the safe house", "safe house");
    await press(ctx, "Test the scene");
    const t = await ctx.screen.read("scene-test");
    if (t) await ctx.verify(p, "scene-test", ref.sceneTest(t));
    await step(ctx, { title: "Even, at or under: interrupted", story: `A ${t && t.roll} against Chaos Factor ${t && t.chaos}: the planned scene never happens. It is filed to Threads so it is not lost.`, rule: "Even at or under the Chaos Factor interrupts the scene with a Random Event.", cite: "Mythic GME (T66, S11)", covers: ["fn:scene-interrupt", "rule:scene-test"] });
    await press(ctx, "Roll the interrupt");
    await wait(ctx, 400);
    await eventStep(ctx, "The interrupt becomes the scene");
    await press(ctx, "Play scene");
    await setManualDiceQuiet(ctx, false);
    await closeAll(ctx);
  });

  await act("encounter", async () => {
    await go(ctx, "solo");
    await press(ctx, "Scene", { exact: true });
    await press(ctx, "Mission briefing");
    await press(ctx, "To combat");
    await closeAll(ctx);
    await go(ctx, "combat");
    await step(ctx, { title: "The opponent walks into the encounter", story: "From the pinned briefing, To combat puts the Primary Opponent's stat block straight into the tracker, with Aidan beside them.", covers: ["fn:to-combat", "fn:encounter"] });
    await tap(ctx, "encounter-add"); T.taps.push("+ Add"); await wait(ctx, 200);
    await press(ctx, "OSIRIS antagonist"); await press(ctx, "Losang Tenzin");
    await closeAll(ctx);
    await tap(ctx, "encounter-add"); await wait(ctx, 200);
    await press(ctx, "Animal"); await press(ctx, "Guard dog");
    await closeAll(ctx);
    await tap(ctx, "encounter-add"); await wait(ctx, 200);
    await press(ctx, "Party member", { need: false });
    await closeAll(ctx);
    await sweep(ctx);
    await step(ctx, { title: "OSIRIS, an animal, and the party", story: "Losang Tenzin, the King of Whispers, and a guard dog join; Party member could seat another agent on this phone. Tokens sit on felt lanes by Speed, and the cards below run slowest-first while declaring.", rule: "Declaration slowest-first, Action fastest-first; the order is fixed for the encounter and ties are broken by d100, low declaring first. The seven OSIRIS antagonists and five animals are printed stat blocks.", cite: "Core Ch.7, Ch.10–11 (§3.17, §3.18)", covers: ["fn:encounter-add", "fn:party-member", "rule:initiative-order"] });
    for (const cb of (await ctx.screen.all("combatant")).filter((c) => !c.pc)) {
      await tap(ctx, "combatant", { id: cb.id });
      if (await press(ctx, "Stat block", { need: false })) {
        await wait(ctx, 250);
        const n = await ctx.screen.read("npc");
        if (n) {
          await sweep(ctx);
          await step(ctx, { title: "The opponent's stat block, against the tables", story: `${cb.name} was generated as a ${n.rank === "special" ? "Villain" : n.rank} Primary Opponent: characteristic row ${n.row} on the d10, the rank's +4 on each, ${n.points} Villain Points from 9 + d10 ${n.pointsroll} − 5, and Reputation ${n.rep} from four d10s.`,
            rule: "NPCs roll a d10 row on their stereotype's characteristic table, add the rank modifier, then roll Hero or Villain Points and Reputation by rank (Villain: 9 + (1d10 − 5) points, 136 + (4d10 − 10) Reputation).", cite: "Core Ch.12 (§3.18, T52–T54)", covers: ["fn:stat-block", "rule:npc-generation"] });
          await closeAll(ctx);
          break;
        }
      }
      await closeAll(ctx);
    }
  });

  await act("hit on the agent", async () => {
    await setManualDiceQuiet(ctx, true, [[/Scar d100/, 7], [/Scar location/, 6]]);
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Other moves");
    await press(ctx, "Take damage");
    const { h, w } = await takeHit(ctx, { quality: 2, dr: "F", kind: "firearm", targeted: true, armour: "Level 2 Body Armor", spend: 3 });
    await step(ctx, { title: "Specific Fire: Hero Points and a scar", story: `The opponent fires first — Specific Fire, a Great at Damage Rank F. Aimed fire goes round the vest and adds two Wound Ranks: ${h && h.wound === "killed" ? "it would kill him outright" : "a " + WN[h && h.wound]}. He spends three Hero Points, one per rank, to take it down to a ${WN[w && w.incoming]}; on top of the Light he already carries that is ${WN[w && w.after]}. A heavy wound scars 15 per cent of the time: the d100 is ${w && w.scarroll}, so he is scarred — ${w && w.loc}, +20 Reputation.`,
      rule: "Targeted Blows and Specific Fire ignore armour and add +2 Wound Ranks; Hero Points reduce an incoming wound one rank each; scar chance Medium 5%, Heavy 15%, Incapacitated 25%, location on d100, +20 Reputation per visible scar; Heavy Wound Pain Resistance DF 3.", cite: "Core Ch.2, Ch.7 (§3.3, §3.9, §3.10)", covers: ["fn:take-hit", "rule:armour", "rule:hero-spends", "rule:scars", "rule:wound-accumulation", "rule:pain-resistance"] });
    await setManualDiceQuiet(ctx, false);
    await closeAll(ctx);
  });

  await act("attack", async () => {
    await go(ctx, "combat");
    const npcs = (await ctx.screen.all("combatant")).filter((c) => !c.pc);
    const t = npcs[0];
    await tap(ctx, "combatant", { id: t.id }); T.taps.push(t.name);
    await press(ctx, "Attack this");
    await step(ctx, { title: "Tap a token: attack this one", story: `Tapping ${t.name}'s token offers everything the card does: declare, attack, damage, the stat block, acted, remove.`, covers: ["fn:token-sheet"] });
    await press(ctx, "Walther P99");
    await press(ctx, "Specific Fire");
    await press(ctx, "Close ", { need: false });
    const setup = await ctx.screen.read("attack-setup");
    if (setup) await ctx.verify(p, "damage-rank-shifts", ref.damageRankShifts(setup));
    await step(ctx, { title: "Fire Combat options", story: `Specific Fire at close range: −2 DF for the aimed shot, +1 DF and +1 Damage Rank for the range, and +2 Wound Ranks on a hit. Effective Damage Rank ${setup && setup.dr}.`,
      rule: "Fire Combat modifiers (range, aim, specific fire); close range +1 Damage Rank, long −1; Specific Fire +2 Wound Ranks.", cite: "Core Ch.7–8 (§3.10, A20)", covers: ["fn:attack-options", "rule:damage-rank-shifts"] });
    await press(ctx, "Attack", { exact: true });
    await wait(ctx, 600);
    const r = await rollAndFinish(ctx);
    const d = await ctx.screen.read("damage");
    if (await ctx.screen.has("damage-apply")) {
      await tap(ctx, "damage-apply"); T.taps.push("Apply"); await wait(ctx, 300);
      const ap = await ctx.screen.read("damage-applied");
      if (ap) await ctx.verify(p, "wound-accumulation", ref.accumulation(ap));
    }
    await step(ctx, { title: "The hit, worked out and applied", story: `${qn(r)} with Damage Rank ${d && d.dr}: ${d && d.wound === "none" ? "a miss" : WN[d && d.wound]} — and Apply writes it onto the target through the accumulation table.`,
      rule: "Damage = Success Quality × Damage Rank on the Wound Rank Table; Specific Fire +2 Wound Ranks; combat rolls earn no Hero Point under Adventurous.", cite: "Core Ch.7, Wound Rank Table (§3.10, A13)", covers: ["fn:attack", "rule:wound-rank", "rule:wound-accumulation", "rule:hero-earn"] });
    await done(ctx, r);
  });

  await act("hand to hand", async () => {
    await go(ctx, "combat");
    const npcs = (await ctx.screen.all("combatant")).filter((c) => !c.pc);
    const t = npcs[npcs.length - 1];
    await tap(ctx, "combatant", { id: t.id });
    await press(ctx, "Attack this");
    await press(ctx, "Unarmed");
    await press(ctx, "Kick");
    const setup = await ctx.screen.read("attack-setup");
    if (setup) await ctx.verify(p, "damage-rank-shifts", ref.damageRankShifts(setup));
    await press(ctx, "Attack", { exact: true });
    await wait(ctx, 600);
    const r = await rollAndFinish(ctx);
    await ctx.verify(p, "hth-df", ref.hthDF(setup, r));
    await step(ctx, { title: "Hand-to-Hand: a kick", story: `Against Speed ${setup && setup.targetspeed} the base Difficulty Factor is ${5 - Number(setup && setup.targetspeed)}; a kick is −1 DF and +1 Damage Rank: ${qn(r)}.`, rule: "Hand-to-Hand base DF is 5 minus the target's Speed; Kick −1 DF, +1 Damage Rank.", cite: "Core Ch.7 (§3.17)", covers: ["fn:hth", "rule:hth-df"] });
    if (await ctx.screen.has("damage-apply")) { await tap(ctx, "damage-apply"); await wait(ctx, 300); }
    await done(ctx, r);
  });

  await act("misfire", async () => {
    for (const [roll, title] of [[98, "A misfire"], [100, "A 100 in Fire Combat"]]) {
      await setManualDiceQuiet(ctx, true, [[/^Enter your d100 result/, roll]]);
      await go(ctx, "combat");
      const t = (await ctx.screen.all("combatant")).filter((c) => !c.pc)[0];
      await tap(ctx, "combatant", { id: t.id });
      await press(ctx, "Attack this");
      await press(ctx, "Walther P99");
      await press(ctx, "Long ", { need: false });
      await ctx.page.evaluate(() => { for (const l of document.querySelectorAll(".modal label")) if (/Silencer|Hollow point/.test(l.textContent)) l.querySelector("input").click(); });
      T.taps.push("Silencer fitted", "Hollow point ammunition");
      await wait(ctx, 150);
      const setup = await ctx.screen.read("attack-setup");
      if (setup) await ctx.verify(p, "damage-rank-shifts", ref.damageRankShifts(setup));
      await press(ctx, "Attack", { exact: true });
      await wait(ctx, 600);
      const r = await rollAndFinish(ctx);
      const d = await ctx.screen.read("damage");
      await step(ctx, roll === 98
        ? { title, story: `Long range with a silencer and hollow points: F −1 −1 +1 = Damage Rank ${setup && setup.dr}. The d100 is 98, inside the P99's Misfire range of 98–99: the pistol jams, and clearing it takes a DF 5 Fire Combat check next round.`, rule: "Long range −1 Damage Rank, silencer −1, hollow point +1; a roll in the weapon's Misfire range jams it.", cite: "Core Ch.7–8 (§3.1, §3.10)", covers: ["fn:misfire", "rule:misfire", "rule:damage-rank-shifts"] }
        : { title, story: `A 100 always fails — and in Fire Combat it also wrecks the weapon, which now needs repair. ${d && d.wrecked === "1" ? "The app says so." : ""}`, rule: "A d100 of 100 in Fire Combat ruins the weapon until repaired.", cite: "Core Ch.7 (§3.1)", covers: ["rule:misfire", "rule:hundred-fails"] });
      await done(ctx, r);
      await setManualDiceQuiet(ctx, false);
      await closeAll(ctx);
    }
  });

  await act("rounds", async () => {
    await go(ctx, "combat");
    for (let i = 0; i < 2; i++) {
      await sweep(ctx);
      const before = await ctx.screen.read("encounter-phase");
      await tap(ctx, "encounter-phase"); T.taps.push(before.phase === "declaration" ? "To Action" : "Next round"); await wait(ctx, 200);
      const after = await ctx.screen.read("encounter-phase");
      const want = before.phase === "declaration" ? { round: before.round, phase: "action" } : { round: String(Number(before.round) + 1), phase: "declaration" };
      await ctx.verify(p, "combat-round", after.round === want.round && after.phase === want.phase ? [] : [{ message: `Round ${before.round} ${before.phase} should go to ${want.round} ${want.phase}` }]);
    }
    await sweep(ctx);
    await step(ctx, { title: "Declaration, Action, the next round", story: "Declaration runs slowest-first so the fastest declare last; Action runs fastest-first. The arrow on the table flips with the phase.", rule: "Two phases in opposite directions; order fixed for the encounter, ties by d100.", cite: "Core Ch.7 (§3.17)", covers: ["fn:rounds", "rule:combat-round"] });
  });

  await act("grenade and chase", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); await wait(ctx, 200);
    await press(ctx, "Other moves"); await press(ctx, "More moves", { need: false }); await press(ctx, "Grenade");
    await press(ctx, "Stun / flashbang");
    await press(ctx, "Throw", { need: false });
    await wait(ctx, 600);
    const r = await ctx.screen.read("roll-result");
    const out = await ctx.page.evaluate(() => [...document.querySelectorAll(".modal .modal-body")].map((e) => e.innerText).join(" ")).catch(() => "");
    await step(ctx, { title: "A grenade", story: `A flashbang, thrown with Hand-to-Hand: range 10 feet per point of Strength, scatter by Quality with a d10 direction. ${out.replace(/\s+/g, " ").slice(0, 140)}`, rule: "Thrown weapons: Hand-to-Hand check; scatter by Quality and a d10 for direction; duds and early detonations.", cite: "Core Ch.8 (T27, T85, A16)", covers: ["fn:grenade", "rule:grenade"] });
    if (r) await done(ctx, r);
    await closeAll(ctx);
    await setManualDiceQuiet(ctx, true, [[/^Enter your d100 result/, 5]]);
    await go(ctx, "combat");
    await press(ctx, "Chase manoeuvre");
    await press(ctx, "Follow/Escape");
    await press(ctx, "5", { exact: true });
    await press(ctx, "Roll manoeuvre");
    await wait(ctx, 600);
    let c = await ctx.screen.read("chase");
    await sweep(ctx);
    await step(ctx, { title: "A chase: Follow/Escape", story: `The opponent runs for a car. Follow/Escape, bidding Difficulty Factor 5: ${c && Q[c.quality]}, and the range moves ${c && c.steps} step(s).`, rule: "Chases: bid a Difficulty Factor (lowest bidder chooses who acts first); a Follow/Escape moves the range 4, 3, 2 or 1 steps by Quality; each manoeuvre has its own Control DF.", cite: "Core Ch.8 (§3.13, T28)", covers: ["fn:chase", "rule:chases"] });
    await closeAll(ctx);
    T.queue = [[/^Enter your d100 result/, 99], [/Control check 1/, 99]];
    await press(ctx, "Chase manoeuvre");
    await press(ctx, "Ram");
    await press(ctx, "3", { exact: true });
    await press(ctx, "Roll manoeuvre");
    await wait(ctx, 600);
    c = await ctx.screen.read("chase");
    await sweep(ctx);
    await press(ctx, "Roll 1 Control check");
    await wait(ctx, 600);
    const acc = await ctx.screen.read("accident");
    await sweep(ctx);
    await step(ctx, { title: "A failed Ram, and the Accident Table", story: `He tries to ram the car at a bid of 3 and fails; the Control check at DF ${c && c.controldf} fails too. The Accident Table for a Ram at bid 3 gives the vehicle a ${WN[acc && acc.vehicle]}; inside it he takes one rank less${acc && acc.seatbelt === "1" ? " and the seat belt one more" : ""}: ${WN[acc && acc.occupant]}.`,
      rule: "A failed manoeuvre calls for a Control check at the manoeuvre's Control DF; a failed Control check reads the Accident Table by manoeuvre and bid. Occupants take one Wound Rank less than the vehicle; seat belts one more.", cite: "Core Ch.8, Accident Table (T29, A5)", covers: ["fn:accident", "rule:chases"] });
    await setManualDiceQuiet(ctx, false);
    await closeAll(ctx);
  });

  await act("tasks and the R9 end scene", async () => {
    await go(ctx, "combat");
    await press(ctx, "Trackers & boundaries");
    await press(ctx, "+ Task", { need: false }) || await press(ctx, "New task", { need: false });
    await type(ctx, "Decode the archive ledger");
    await press(ctx, "OK", { exact: true, need: false }) || await press(ctx, "Add", { exact: true, need: false });
    await closeAll(ctx);
    await step(ctx, { title: "A progress task", story: "One pip tracker serves every multi-roll effort in the book — a decryption over days, healing, a mission timetable.", rule: "The book's extended efforts have no unified clock; the app gives one generic tracker.", cite: "Core Ch.6 (§3.13)", covers: ["fn:tasks"] });
    await press(ctx, "End Scene", { need: false });
    await closeAll(ctx);
    await step(ctx, { title: "End Scene (the combat house aid)", story: "Combat's own End Scene clears aim, cover, posture and declarations — a house aid, separate from Mythic's End scene.", rule: "The book defines no scene; this End Scene is a labelled house aid (R9, S5).", cite: "App aid R9", covers: ["fn:end-scene-r9", "rule:lifecycle"] });
    await press(ctx, "End encounter");
    await press(ctx, "End", { exact: true });
    await closeAll(ctx);
  });

  await act("healing", async () => {
    await go(ctx, "sheet");
    const before = (await F.agent(ctx)).wound;
    await press(ctx, "open the wound panel");
    await step(ctx, { title: "The wound panel", story: `He has a ${WN[before]}. The panel lists healing by the book: First Aid once per wound within the hour, natural healing a rank a week, hospital a rank per three days up to two.`, rule: "First Aid −1 rank once per wound within an hour; natural −1 per week; hospital −1 per three-day stay, max two ranks.", cite: "Core Ch.7 (§3.11)", covers: ["fn:wound-panel", "rule:healing"] });
    if (await press(ctx, "Pain Resistance", { need: false })) {
      await wait(ctx, 500);
      const pr = await ctx.screen.read("roll-result");
      if (pr) {
        await ctx.verify(p, "pain-resistance", ref.painResistance({ wound: before, paindf: pr.startdf }));
        await rollAndFinishRead(ctx, pr);
        await step(ctx, { title: "Pain Resistance", story: `Every round with a ${WN[before]} he must master the pain first: Willpower at Difficulty Factor ${pr.startdf} — ${qn(pr)}.`, rule: "Pain Resistance: Light Wound DF 7, Medium DF 5, Heavy DF 3 Willpower, immediately and each Declaration Phase.", cite: "Core Ch.7 (§3.9)", covers: ["fn:pain", "rule:pain-resistance"] });
        await done(ctx, pr);
      }
      await closeAll(ctx);
      await press(ctx, "open the wound panel");
    }
    await press(ctx, "First Aid");
    await press(ctx, "Roll First Aid");
    await wait(ctx, 500);
    const r = await ctx.screen.read("roll-result");
    if (r) { await rollAndFinishRead(ctx, r); await done(ctx, r); }
    await closeAll(ctx);
    const after = (await F.agent(ctx)).wound;
    const order = ["none", "light", "medium", "heavy", "incap", "killed"]; // healing skips Stun (PB5)
    const want = r && Number(r.quality) < 5 ? order[Math.max(0, order.indexOf(before) - 1)] : before;
    await ctx.verify(p, "healing", after === want ? [] : [{ message: `First Aid ${r ? qn(r) : "unrolled"} on a ${before} wound should leave ${want}; the dossier says ${after}` }]);
    await step(ctx, { title: "First Aid", story: `First Aid on the wound: ${WN[before]} → ${WN[after]}${r ? ` (${qn(r)})` : ""}. It cannot be tried again on this wound.`, rule: "A successful First Aid check reduces the Wound Rank by one, once per wound; healing never leaves a Stun behind.", cite: "Core Ch.7 (§3.11, PB5)", covers: ["fn:first-aid", "rule:healing"] });
  });

  await act("end session", async () => {
    const b4 = await dossier(ctx);
    await go(ctx, "combat");
    await press(ctx, "Trackers & boundaries", { need: false });
    await press(ctx, "End Session", { need: false });
    await press(ctx, "End Session", { need: false });
    await wait(ctx, 300);
    const af = await dossier(ctx);
    await ctx.verify(p, "lifecycle", b4 && b4.firstAid ? ref.lifecycle("session", b4, af, {}) : [{ message: "First Aid was not marked used before End Session, so the re-arm could not be checked" }]);
    await step(ctx, { title: "End Session", story: `The book's session boundary clears exhaustion, resets rest and re-arms First Aid for new wounds — First Aid was spent, and now ${af && af.firstAid ? "is still spent" : "is available again"}.`, rule: "End Session: clear exhaustion, reset rest flags, re-arm First Aid.", cite: "Core Ch.6 (§3.12)", covers: ["fn:end-session", "rule:lifecycle"] });
    await closeAll(ctx);
  });

  await act("end scene 3 and the journal", async () => {
    await endScene(ctx, true, "The opponent is down; the King of Whispers slipped away.");
    await go(ctx, "solo");
    await press(ctx, "Journal", { exact: true });
    await press(ctx, "+ Note");
    await type(ctx, "Note to Control: the archive was compromised before we arrived.");
    await press(ctx, "OK", { exact: true });
    await press(ctx, "Copy all");
    await step(ctx, { title: "The journal: a note, and Copy all", story: "The journal holds both halves of play — the oracle's answers and his checks — in his own words where he wrote them. Copy all takes it oldest-first.", covers: ["fn:journal", "fn:journal-note", "fn:copy-all"] });
    await press(ctx, "Case file");
    await wait(ctx, 800);
    await step(ctx, { title: "The case file", story: "Case file draws the whole journal as a manila sheet to keep or send.", covers: ["fn:case-file"] });
    await go(ctx, "mission");
    const cards = await ctx.screen.all("feed-card");
    const c = cards.find((x) => x.beat === "1");
    if (c) { await ctx.page.evaluate(() => { const b = document.querySelector('[data-bot="feed-card"][data-bot-beat="1"]'); if (b) b.click(); }); T.taps.push("tapped an earlier card");
      await wait(ctx, 250); await type(ctx, " — and he knew it.", ""); await press(ctx, "Save"); }
    await step(ctx, { title: "Writing an earlier beat later", story: "Any result card can be tapped to write or change its line after the fact.", covers: ["fn:beat-edit"] });
  });

  /* ================================================================ 7. ending the mission */
  section("7 · Ending the mission, and between missions", "Mythic has no end; Classified does. Ending the mission closes the adventure and runs the book's End Mission bundle: experience, a Hero Point, Reputation and the one-advance gate.");

  await act("end mission", async () => {
    await go(ctx, "solo");
    await press(ctx, "Scene", { exact: true });
    await press(ctx, "End the mission", { need: false }) || (await press(ctx, "Adventures"), await press(ctx, "End the mission"));
    await press(ctx, "Success", { need: false });
    await step(ctx, { title: "End the mission: the outcome", story: "He calls it a success. The dialog says what is still open before it closes the adventure.", covers: ["fn:end-mission"] });
    await press(ctx, "End the mission", { exact: true });
    await wait(ctx, 500);
    await type(ctx, "250");
    T.taps.push("role-playing award 250");
    const xpLine = await ctx.page.evaluate(() => ([...document.querySelectorAll(".modal")].pop() || {}).innerText || "").catch(() => "");
    const shown = Number((/Experience:\s*(\d+)/.exec(xpLine) || [])[1]);
    // 500 base; Special Agent +500; success +500; role-playing as awarded.
    await ctx.verify(p, "advancement", shown === 500 + 500 + 500 + 250 ? [] : [{ message: `End Mission for a Special Agent's success with 250 role-playing shows ${shown} experience; the book gives 1750` }]);
    await step(ctx, { title: "Classified's End Mission", story: `Mythic hands over to the book: outcome Success, a role-playing award of 250, and the experience worked out in front of him — ${shown}.`, rule: "500 experience per mission: Rookie −125, Agent 0, Special Agent +500; success +500, partial 0, failure −375; role-playing −250 to +750.", cite: "Core Ch.6 (§3.15)", covers: ["fn:end-mission-bundle", "rule:advancement"] });
    const b4 = await dossier(ctx);
    await press(ctx, "End Mission", { exact: true });
    await wait(ctx, 500);
    const af = await dossier(ctx);
    await ctx.verify(p, "lifecycle", ref.lifecycle("mission", b4, af, { rank: b4.rank, outcome: "success", roleplay: 250 }));
    const out = await ctx.page.evaluate(() => [...document.querySelectorAll(".modal .modal-body")].map((e) => e.innerText).join(" ")).catch(() => "");
    await step(ctx, { title: "The End Mission bundle", story: out.replace(/\s+/g, " ").slice(0, 260) || "Experience, a Hero Point and Reputation are awarded.", rule: "500 experience, modified by rank (Special Agent +500) and outcome (success +500); +1 Hero Point on success; +3 Reputation; the one-advance gate unlocks.", cite: "Core Ch.6 (§3.12, §3.15)", covers: ["fn:end-mission-bundle", "rule:lifecycle", "rule:advancement"] });
    await press(ctx, "Spend experience", { need: false });
    await closeAll(ctx);
  });

  await act("advancement", async () => {
    await go(ctx, "advance");
    await step(ctx, { title: "Advancement", story: "The experience is on the Advancement screen, with every raise's cost drawn against what he has.", rule: "Skill rank 30 × the final rank; characteristic 150 × the final value; a new skill 100; one point per mission.", cite: "Core Ch.6 (§3.15)", covers: ["fn:advance"] });
    const pick = await ctx.page.evaluate(() => {
      const b = [...document.querySelectorAll("#screen button")].find((x) => x.textContent.trim() === "Raise" && !x.disabled);
      if (!b) return null;
      const row = b.closest(".card-row, .row, .adv-row, li, div");
      const text = (row ? row.innerText : "").replace(/\s+/g, " ");
      const xp = Number(((document.querySelector("#screen") || {}).innerText.match(/AVAILABLE\s+(\d+)/i) || [])[1]);
      b.setAttribute("data-tour-raise", "1");
      return { text, xp };
    });
    if (!pick) { await ctx.find("stall", "After End Mission no raise is affordable on Advancement", "", p); return; }
    await ctx.page.evaluate(() => document.querySelector("[data-tour-raise]").click());
    T.taps.push("Raise: " + pick.text.slice(0, 60));
    await wait(ctx, 300);
    await closeAll(ctx);
    const xp1 = await ctx.page.evaluate(() => Number(((document.querySelector("#screen") || {}).innerText.match(/AVAILABLE\s+(\d+)/i) || [])[1]));
    const m = /\((\d+) × (\d+)\)/.exec(pick.text);
    const cost = m ? Number(m[1]) * Number(m[2]) : null;
    await ctx.verify(p, "advancement", cost !== null && pick.xp - xp1 === cost ? [] : [{ message: `Raising ${pick.text.slice(0, 40)} cost ${pick.xp - xp1}; the book's price is ${cost}` }]);
    const name = pick.text.split(" ")[0];
    const again = await ctx.page.evaluate((name) => { const rows = [...document.querySelectorAll("#screen *")].filter((e) => e.children.length < 8 && (e.innerText || "").startsWith(name + " ")); const r = rows.find((e) => e.querySelector && e.querySelector("button")); const b = r && [...r.querySelectorAll("button")].find((x) => x.textContent.trim() === "Raise"); return b ? !b.disabled : null; }, name);
    if (again === true) await ctx.verify(p, "advancement", [{ message: `${name} can be raised a second time in the same mission` }]);
    await step(ctx, { title: "A raise, and the one-per-mission gate", story: `${pick.text.slice(0, 70)}: experience ${pick.xp} → ${xp1}. ${name} cannot rise again until the next mission.`, rule: "Skill rank costs 30 × the final rank; a characteristic 150 × the final value; no Skill or Characteristic rises more than 1 point per mission.", cite: "Core Ch.6 (§3.15, A10)", covers: ["fn:raise", "rule:advancement"] });
  });

  /* ================================================================ 8. mission 2 */
  section("8 · The next mission", "A closed mission stops offering scenes; the big button starts a new one, and the agent carries his experience, Hero Points and Reputation into it.");

  await act("mission 2", async () => {
    await go(ctx, "mission");
    await tap(ctx, "mission-go"); T.taps.push("New mission"); await wait(ctx, 400);
    await tap(ctx, "mission-go"); T.taps.push("Brief me"); await wait(ctx, 600);
    await press(ctx, "Start scene 1");
    await wait(ctx, 400);
    await press(ctx, "Test the scene");
    await closeAll(ctx);
    await go(ctx, "mission");
    await step(ctx, { title: "Mission two, scene one", story: "A new codename, a new city, the Chaos Factor back at 5 — and the same agent, a little better and a little more recognisable.", covers: ["fn:mission-2"] });
  });

  await act("a strong agent shrugs it off", async () => {
    await go(ctx, "create");
    await tap(ctx, "dossier-open", { name: ctx.mem.builtName }); T.taps.push(ctx.mem.builtName);
    await wait(ctx, 400);
    await setManualDiceQuiet(ctx, true, [[/Strength shrug-off/, 5], [/Stun Table/, 35]]);
    await go(ctx, "sheet");
    await press(ctx, "open the wound panel");
    await press(ctx, "Take damage");
    const { h, w } = await takeHit(ctx, { quality: 2, dr: "D", kind: "bare", armour: "None", shrug: true, spend: 0 });
    await step(ctx, { title: "Strength 14: shrugging off a blow", story: `Back to ${ctx.mem.builtName}, built with Strength 14. A thug's fist lands for a Great at Damage Rank D — a ${WN[h && h.wound]}. Strength 14 against bare hands earns a DF 5 Strength check; it succeeds and takes two ranks off, leaving a ${WN[w && w.incoming]}. The Stun Table's d100 of ${w && w.stunroll} keeps her down for ${w && w.stunrounds} round(s) — a number the GM keeps to themselves.`,
      rule: "Strength 14–15 reduces a Hand-to-Hand wound by two ranks on a DF 5 Strength check, from bare hands or blunt weapons only; a Stun lasts by the Stun Table (1–20 one round … 91–100 six).", cite: "Core Ch.7 (§3.10, §3.21)", covers: ["fn:shrug", "rule:strength-shrug", "rule:stun-table", "rule:armour"] });
    await setManualDiceQuiet(ctx, false);
    await closeAll(ctx);
    await go(ctx, "create");
    await tap(ctx, "dossier-open", { name: "Aidan Hunter" }); T.taps.push("Aidan Hunter");
    await wait(ctx, 300);
  });

  /* ================================================================ 9. the files */
  section("9 · The Files", "Reference, training, the roll log and Settings.");

  await act("files", async () => {
    await go(ctx, "files");
    await step(ctx, { title: "The Files hub", story: "Rules, Glossary, Training, the Roll log and Settings, as drawers.", covers: ["fn:files"] });
    await go(ctx, "rules");
    await press(ctx, "Wounds", { need: false });
    await step(ctx, { title: "A rules topic, and the tool that runs it", story: "Each rules topic paraphrases the book and ends on the control that runs it.", covers: ["fn:rules"] });
    await closeAll(ctx);
    await press(ctx, "Glossary");
    await type(ctx, "Difficulty");
    await step(ctx, { title: "The Glossary", story: "42 terms from both systems, each a sentence you can act on, with the rule behind it a tap away.", covers: ["fn:glossary"] });
    await closeAll(ctx);
    await go(ctx, "play");
    await step(ctx, { title: "Training", story: "The coach plays a mission with you one instruction at a time; the guide and the walkthrough fold under it.", covers: ["fn:training"] });
    await go(ctx, "log");
    await step(ctx, { title: "The Roll log", story: "Every roll with enough detail to re-derive it — his checks and the oracle's answers side by side.", covers: ["fn:roll-log"] });
    await go(ctx, "settings");
    await press(ctx, "Night ops");
    await step(ctx, { title: "Settings: Night ops", story: "Four themes; this is green phosphor. Campaign style decides when Hero Points are earned; Manual dice entry is what the tour used for physical dice.", covers: ["fn:settings", "fn:theme"] });
    await press(ctx, "Follow system");
  });

  section("10 · Coverage", "What the tour touched, function by function and rule by rule.");
  write(ctx);
}

/* ---------------------------------------------------------------- shared pieces */

async function setManualDiceQuiet(ctx, on, values = []) {
  const now = await ctx.page.evaluate(() => JSON.parse(localStorage.getItem("classified.settings") || "{}").manualDice === true);
  if (now !== on) {
    const back = await ctx.page.evaluate(() => location.hash.slice(2));
    await go(ctx, "settings");
    await press(ctx, "Manual dice entry");
    if (back) await go(ctx, back);
  }
  T.queue = values.slice();
}

async function rollAndFinishRead(ctx, r) {
  const v = ref.rollResult(r);
  await ctx.verify(ctx.bots[0], "quality-bands", v.quality);
  T.dice.push(`d100 ${r.roll} against Success Chance ${r.sc}`);
}

async function fateVerdict(ctx) {
  const f = await ctx.screen.read("fate-result");
  if (!f) return;
  const v = ref.fate(f);
  const p = ctx.bots[0];
  await ctx.verify(p, "fate-target", v.target);
  await ctx.verify(p, "fate-answer", v.answer);
  await ctx.verify(p, "fate-event", v.event);
  T.dice.push(f.mechanic === "chart" ? `Fate d100 ${f.roll}, target ${f.target} (${f.odds}, Chaos ${f.chaos})` : `Fate Check ${f.die1}+${f.die2} = ${f.total}`);
}

async function fateLine(ctx) {
  const f = await ctx.screen.read("fate-result");
  if (!f) return "";
  const ans = { yes: "Yes", no: "No", exceptionalYes: "Exceptional Yes", exceptionalNo: "Exceptional No" }[f.answer] || f.answer;
  return f.mechanic === "chart" ? `At ${f.odds} odds and Chaos Factor ${f.chaos} the target is ${f.target}; the d100 is ${f.roll}: ${ans}.` : `${ans}.`;
}

async function eventStep(ctx, title) {
  await sweep(ctx);
  const body = await ctx.page.evaluate(() => { const m = [...document.querySelectorAll(".modal")].pop(); return m ? m.innerText : ""; }).catch(() => "");
  await step(ctx, { title, story: body.replace(/\s+/g, " ").replace(/Re-roll the words.*$/, "").slice(0, 240),
    rule: "Random Event: the Event Focus table, then a word pair to colour it; a focus naming a thread or character draws from the lists.", cite: "Mythic GME, Event Focus table (T68)", covers: ["fn:random-event", "rule:event-focus"] });
}

async function endScene(ctx, inControl, summary) {
  const p = ctx.bots[0];
  await go(ctx, "mission");
  await tap(ctx, "mission-go"); await wait(ctx, 200);
  await press(ctx, "End the scene");
  await tap(ctx, "scene-control", { control: inControl ? "yes" : "no" }); T.taps.push(inControl ? "In control: Yes" : "In control: No");
  const st = await ctx.screen.read("chaos-step");
  await ctx.verify(p, "chaos-step", ref.chaosStep(st));
  await ctx.screen.type("scene-summary", summary); T.taps.push(`summary “${summary}”`);
  await step(ctx, { title: "End scene: was he in control?", story: `${inControl ? "Yes — the Chaos Factor falls a step" : "No — the Chaos Factor rises a step"}: ${st && st.from} → ${st && st.to}. The same dialog adds and strikes off Threads and Characters.`,
    rule: "Chaos Factor −1 when the character was in control, +1 when not; 1 to 9.", cite: "Mythic GME (T65, S4)", covers: ["fn:end-scene", "rule:chaos-step"] });
  await press(ctx, "End scene", { exact: true });
  await wait(ctx, 300);
  await closeAll(ctx);
  await go(ctx, "mission");
}

/* ---------------------------------------------------------------- output */

const FUNCTIONS = {
  recruitment: "Recruitment screen", wizard: "Creation wizard", "name-roll": "Roll a name", "wizard-traits": "Traits", "wizard-characteristics": "Characteristics", "wizard-profession": "Profession and Fields",
  "wizard-skills": "Skills", "wizard-weakness": "Weaknesses", "wizard-abilities": "Abilities", "wizard-review": "Review", "wizard-create": "Create dossier", dossiers: "Dossiers page", pregen: "Published agent",
  look: "The agent's look", sheet: "Dossier sheet", "roll-characteristic": "Characteristic check", "roll-ability": "Ability check", "weakness-roll": "Weakness resistance", derived: "Derived panels",
  gear: "Gear: Carried", armoury: "Armoury", "bug-builder": "Bug builder", garage: "Garage", "vehicle-mod": "Vehicle modification", "solo-offer": "Solo offer", mission: "Mission feed", briefing: "Brief me",
  "scene-setting": "Scene slate", "scene-test": "Scene test", "beat-write": "Write a beat", "beat-skip": "Skip a beat", "beat-edit": "Edit a beat later", "next-moves": "Next steps", verbs: "Verb sheet",
  "verb-try": "Try something", untrained: "Untrained check", "fate-dial": "Fate dial", fate: "Fate answer", "manual-dice": "Manual dice", "fate-exceptional": "Exceptional answer", "fate-event": "Doubles event",
  inspire: "Inspire me", "end-scene": "End scene (Mythic)", "scene-altered": "Altered scene", "scene-adjust": "Scene Adjustment", "move-persuade": "Persuade", "move-first-impression": "First impression",
  "move-damage": "Take damage", "auto-conditions": "Standing penalties", "hero-spend": "Hero Point spend", "move-seduce": "Seduce", "move-interrogate": "Interrogate", "move-recognised-": "Recognised?",
  "move-gamble": "Gamble", "move-tail": "Tail someone", "random-event": "Random Event", board: "Case board", lists: "Threads and Characters", mystery: "Mysteries", "meaning-all": "Every Meaning Table",
  "fate-check": "Fate Check", "scene-interrupt": "Interrupt scene", "to-combat": "Opponent to combat", encounter: "Encounter tracker", "encounter-add": "Add to encounter", "party-member": "Party member",
  "token-sheet": "Token actions", "attack-options": "Attack options", attack: "Fire Combat attack", hth: "Hand-to-Hand", rounds: "Rounds and phases", grenade: "Grenade", chase: "Chase manoeuvre", tasks: "Progress tasks",
  "end-scene-r9": "End Scene (combat aid)", "wound-panel": "Wound panel", "first-aid": "First Aid", journal: "Journal", "journal-note": "Journal note", "copy-all": "Copy all", "case-file": "Case file",
  "end-mission": "End the mission", "end-mission-bundle": "End Mission bundle", advance: "Advancement", raise: "Raise", "end-session": "End Session", "mission-2": "A second mission", files: "Files hub",
  "new-mission": "New mission", "body-armour": "Body armour", "take-hit": "Take a hit", "stat-block": "NPC stat block", misfire: "Misfire and wreck",
  accident: "Chase accident", pain: "Pain Resistance", shrug: "Strength shrug-off", rules: "Rules library", glossary: "Glossary", training: "Training", "roll-log": "Roll log", settings: "Settings", theme: "Themes",
};

function write(ctx) {
  const rules = ctx.adapter.rules.map((r) => ({ id: r.id, rule: r.rule, cite: r.cite, status: r.status, why: r.why || (r.id === "sixth-sense" ? "Checked in the table modes (npm run bots:quick): a player at a table is never offered it. Solo has no GM, so it is offered apart as the GM's roll" : ""),
    used: T.covers.has("rule:" + r.id), refereed: T.verified.has(r.id) }));
  const functions = Object.entries(FUNCTIONS).map(([id, name]) => ({ id, name, used: T.covers.has("fn:" + id) }));
  const out = { title: "Classified Player — a solo playthrough", agent: { built: ctx.mem.builtName, played: "Aidan Hunter" }, seed: ctx.seed, when: new Date().toISOString(),
    steps: T.steps, rules, functions };
  fs.writeFileSync(path.join(OUT, "steps.json"), JSON.stringify(out, null, 1));
}

module.exports = { play };
