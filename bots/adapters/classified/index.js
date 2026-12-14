/* Classified adapter for play-bots — everything about this game and this app.
   Modes (decided with the user): solo (the Mythic oracle on the Mission feed, story beats
   included) and a table on one device — GM + 2 and GM + 3 — where the GM bot runs the encounter
   tracker and the players pass the phone. The referee covers the core resolution mechanic,
   combat damage and the Mythic layer; everything else is in the inventory as manual or a gap.
   Porting guide: node_modules/play-bots/README.md. Project rules: CLAUDE.md. */
const F = require("./flows");

const MODES = ["solo", "p2-gm", "p3-gm", "tour"];
const QUICK = ["solo", "p2-gm", "p3-gm"];   // the tour is long: run it on its own (npm run bots:tour)

module.exports = {
  name: "Classified Player",
  appRoot: ".",
  entry: "/index.html",
  viewport: { width: 390, height: 844 },
  blockRoutes: ["**/firebasejs/**", "**/gstatic.com/**"],
  modes: MODES,
  quickModes: QUICK,
  quick: { sessions: 1, scenes: 4, beats: 6 },
  full: { sessions: 2, scenes: 3, beats: 8 },
  modeLabel: (m) => ({ solo: "Solo (1 player, Mythic oracle)", "p2-gm": "Table: GM + 2 players, one device", "p3-gm": "Table: GM + 3 players, one device", tour: "The tour: every function and rule, one steered solo campaign" }[m] || m),
  seats: (m) => m === "solo" || m === "tour"
    ? [{ role: "player", seat: 1 }]
    : [{ role: "gm", seat: 0 }, ...Array.from({ length: m === "p3-gm" ? 3 : 2 }, (_, i) => ({ role: "player", seat: i + 1 }))],
  network: () => null,

  // Device storage before the app boots: the book's default campaign style, sound off.
  initScript() {
    return `(() => { try { if (localStorage.getItem("bots.init")) return; localStorage.setItem("bots.init", "1");
      localStorage.setItem("classified.settings", JSON.stringify({ campaignStyle: "adventurous", sfx: false, showHelp: false, heroPointPrompt: true, autoConditions: true })); } catch (_) {} })();`;
  },

  /* The rules inventory: what the book defines, written from it (CLAUDE.md §3, the verified
     transcription; the Mythic tables from the printed images). status: checked · manual · gap. */
  rules: [
    // Classified — resolution (Ch.1)
    { id: "success-chance", rule: "Success Chance = Base Chance × Difficulty Factor; DF ½ rounds down; at most 300", cite: "Rulebook — Ch.1, Multiplication Table (§3.1, R3)", status: "checked" },
    { id: "base-cap", rule: "Base Chance = formula + Skill Rank, capped at 30", cite: "Rulebook — Ch.3 (§3.1, §3.6)", status: "checked" },
    { id: "quality-bands", rule: "The d100 against the Success Chance row gives Superb, Great, Good, Fair or Failure", cite: "Rulebook — Ch.1, Success Quality Table (§3.1, R2)", status: "checked" },
    { id: "hundred-fails", rule: "A d100 of 100 always fails, whatever the Success Chance", cite: "Rulebook — Ch.1 (§3.1)", status: "checked" },
    { id: "df-ladder", rule: "Difficulty Factor modifiers move one step along ½,1,2…10 and never leave it; base 5", cite: "Rulebook — Ch.1 (§3.1, A8)", status: "checked" },
    { id: "df-standing", rule: "Standing wound penalties (Light −1, Medium −2, Heavy/Incapacitated −3) and untrained −3 apply to every roll", cite: "Rulebook — Ch.3, Ch.7 (§3.6, §3.9)", status: "checked" },
    { id: "hero-shift", rule: "One Hero Point shifts a Success Quality one step", cite: "Rulebook — Ch.2, Hero Points (§3.3)", status: "checked" },
    { id: "hero-earn", rule: "Adventurous style: 1 Hero Point on a Superb, except Fire Combat and Hand-to-Hand, and never for a Superb bought with Hero Points", cite: "Rulebook — Ch.2 (§3.3, A3, A4)", status: "checked" },
    { id: "hero-start", rule: "Starting Hero Points: Rookie 3, Agent 6, Special Agent 9", cite: "Rulebook — Ch.2 (§3.3)", status: "checked" },
    { id: "hero-spends", rule: "Hero Points take an incoming wound down one Wound Rank per point, spent by the target after the hit", cite: "Rulebook — Ch.2 (§3.3)", status: "checked" },
    { id: "hero-spends-other", rule: "The narrative Hero Point spends: alter the environment, a keypad (3), a drug or poison (2–3), detonation cord (3), a garrote (1), a live grenade (1)", cite: "Rulebook — Ch.2 (§3.3)", status: "manual", why: "Each is a story outcome the GM grants for a fixed price; there is no number for a referee to re-work" },
    { id: "sixth-sense", rule: "Sixth Sense is rolled by the GM only — a player can never invoke it", cite: "Rulebook — Ch.3 (§3.6)", status: "checked" },
    // Combat and damage (Ch.7)
    { id: "wound-rank", rule: "Damage = Success Quality × Damage Rank on the Wound Rank Table; Specific Fire and Targeted Blows +2 Wound Ranks", cite: "Rulebook — Ch.7, Wound Rank Table (§3.10)", status: "checked" },
    { id: "wound-accumulation", rule: "Wounds add up on the Wound Rank Accumulation table; a Stun never worsens a wound", cite: "Rulebook — Ch.7 (§3.10, R5, A6)", status: "checked" },
    { id: "hth-df", rule: "Hand-to-Hand base Difficulty Factor is 5 minus the target's Speed", cite: "Rulebook — Ch.7 (§3.17)", status: "checked" },
    { id: "combat-round", rule: "Declaration then Action each round; the round number moves on after Action", cite: "Rulebook — Ch.7 (§3.17)", status: "checked" },
    { id: "damage-rank-shifts", rule: "Close range +1 Damage Rank, long −1, silencer −1, hollow point +1, clamped A–L", cite: "Rulebook — Ch.7–8 (§3.10, A7)", status: "checked" },
    { id: "initiative-order", rule: "Declaration slowest-first, Action fastest-first, ties by d100", cite: "Rulebook — Ch.7 (§3.17)", status: "checked" },
    { id: "pain-resistance", rule: "Pain Resistance Willpower checks per wound level each round", cite: "Rulebook — Ch.7 (§3.9)", status: "checked" },
    { id: "armour", rule: "Body armour reduces the Damage Rank by 2–8 before the wound is read", cite: "Rulebook — Ch.7 (§3.10)", status: "checked" },
    { id: "strength-shrug", rule: "STR 14–15 shrug off two ranks of a blunt Hand-to-Hand wound on a DF 5 Strength check", cite: "Rulebook — Ch.7 (§3.10)", status: "checked" },
    { id: "misfire", rule: "A Misfire range jams the weapon; a 100 in Fire Combat wrecks it", cite: "Rulebook — Ch.8 (§3.1)", status: "checked" },
    { id: "stun-table", rule: "Stun duration from the Stun Table", cite: "Rulebook — Ch.7 (§3.21)", status: "checked" },
    { id: "scars", rule: "Scar chance by wound and +20 Reputation per visible scar", cite: "Rulebook — Ch.7 (§3.9)", status: "checked" },
    // Other procedures
    { id: "opposed-procedures", rule: "Seduction, Disguise, Stealth, Tailing, Fast Turn and 180 Turn: the actor's Quality becomes the opponent's DF", cite: "Rulebook — Ch.4–9 (§3.2)", status: "checked" },
    { id: "cross-reference", rule: "Persuade, Interrogation/Torture, Reputation and Gambling tables", cite: "Rulebook — Ch.9 (§3.2)", status: "checked" },
    { id: "chases", rule: "Chase manoeuvres, bids, Control DFs and the Accident Table", cite: "Rulebook — Ch.8 (§3.13)", status: "checked" },
    { id: "healing", rule: "First Aid once per wound within an hour; hospital at most two ranks", cite: "Rulebook — Ch.7 (§3.11)", status: "checked" },
    { id: "advancement", rule: "Experience per mission and the costs; one raise per mission", cite: "Rulebook — Ch.6 (§3.15)", status: "checked" },
    { id: "lifecycle", rule: "End Session and End Mission bundles", cite: "Rulebook — Ch.6 (§3.12)", status: "checked" },
    { id: "encumbrance", rule: "Carrying Capacity by Strength for Willpower minutes", cite: "Rulebook — Ch.2 (§3.16)", status: "checked" },
    { id: "derived-stats", rule: "Speed, Carrying, Running, Stamina, Hand-to-Hand Damage Rank from the derived tables", cite: "Rulebook — Ch.2 (§3.5)", status: "checked" },
    { id: "creation", rule: "Point-buy creation: costs, skill caps, Fields of Experience slots, Weaknesses", cite: "Rulebook — Ch.2–3 (§3.4–3.7)", status: "checked" },
    { id: "npc-generation", rule: "NPCs from the stereotype × rank tables", cite: "Rulebook — Ch.12, NPC creation (§3.18)", status: "checked" },
    // Mythic (the printed GME pages)
    { id: "fate-target", rule: "Fate Chart: the target for the odds at the Chaos Factor", cite: "Mythic GME — printed Fate Chart (T62)", status: "checked" },
    { id: "fate-answer", rule: "Fate Chart: Yes on the target or under; Exceptional Yes and Exceptional No bands", cite: "Mythic GME — printed Fate Chart (T62, S2)", status: "checked" },
    { id: "fate-event", rule: "A doubles roll whose digit is at or under the Chaos Factor fires a Random Event as well", cite: "Mythic GME — (S3)", status: "checked" },
    { id: "fate-check", rule: "Fate Check: 2d10 + odds and Chaos modifiers, 11+ Yes, 18+ / 4− Exceptional", cite: "Mythic GME — printed Fate Check page (T64)", status: "checked" },
    { id: "scene-test", rule: "Scene test: d10 over the Chaos Factor is expected; at or under, odd alters and even interrupts", cite: "Mythic GME — (T66)", status: "checked" },
    { id: "scene-adjust", rule: "Scene Adjustment table; 7–10 makes two different adjustments", cite: "Mythic GME — printed table (T67, SA14)", status: "checked" },
    { id: "chaos-step", rule: "Chaos Factor −1 in control, +1 not; 1–9 clamped", cite: "Mythic GME — (T65, S4)", status: "checked" },
    { id: "event-focus", rule: "Random Event Focus table", cite: "Mythic GME — printed table (T68)", status: "checked" },
    { id: "meaning-tables", rule: "Meaning Tables rolled as a word pair; the word is the table's entry at the d100 (the nine Mythic Magazine tables, against the report)", cite: "Mythic Magazine 38 — (T72–T82)", status: "checked" },
    { id: "adventure-lists", rule: "Threads and Characters, 25 slots, weighted randomising", cite: "Mythic GME — (T69)", status: "checked" },
  ],

  // Planted bugs: each must be caught (npx play-bots mutate).
  mutants: [
    { id: "great-wider", rule: "quality-bands", file: "data.js", find: "if (roll <= b.great[1]) return QUALITY.GREAT;", replace: "if (roll <= b.great[1] + 4) return QUALITY.GREAT;" },
    { id: "sc-plus-one", rule: "success-chance", file: "data.js", find: "const raw = df === 0.5 ? Math.floor(bc / 2) : bc * df;", replace: "const raw = df === 0.5 ? Math.floor(bc / 2) : bc * df + 1;" },
    { id: "ladder-skip", rule: "df-standing", file: "data.js", find: "const i = Math.max(0, Math.min(DIFFICULTY_FACTORS.length - 1, idx + steps));", replace: "const i = Math.max(0, Math.min(DIFFICULTY_FACTORS.length - 1, idx + steps * 2));" },
    { id: "sixth-to-player", rule: "sixth-sense", file: "src/roller.js", find: "s.group === g && !s.gmRolled)", replace: "s.group === g)" },
    { id: "combat-earns", rule: "hero-earn", file: "src/rules.js", find: "if (isCombatRoll && !style.combatEarns) return false;", replace: "if (false) return false;" },
    { id: "wound-row-off", rule: "wound-rank", file: "src/rules.js", find: "return row[damageRank] || null;", replace: "return D.WOUND_RANK_TABLE[Math.min(4, quality + 1)][damageRank] || null;" },
    { id: "no-accumulation", rule: "wound-accumulation", file: "src/rules.js", find: "return row[incoming] || incoming;", replace: "return incoming;" },
    { id: "odd-even-swap", rule: "scene-test", file: "data-solo.js", find: "n % 2 === 1 ? SCENE_KINDS.altered : SCENE_KINDS.interrupt", replace: "n % 2 === 0 ? SCENE_KINDS.altered : SCENE_KINDS.interrupt", modes: ["solo"] },
    { id: "chaos-backwards", rule: "fate-target", file: "data-solo.js", find: "return clampChaos(chaos) - CHAOS_START;", replace: "return CHAOS_START - clampChaos(chaos);", modes: ["solo"] },
    { id: "control-swap", rule: "chaos-step", file: "src/solo.js", find: "inControl ? S.CHAOS_RULES.inControl : S.CHAOS_RULES.notInControl", replace: "inControl ? S.CHAOS_RULES.notInControl : S.CHAOS_RULES.inControl", modes: ["solo"] },
    { id: "round-double", rule: "combat-round", file: "src/combat.js", find: "s.round += 1;", replace: "s.round += 2;", modes: ["p2-gm"] },
    { id: "hth-df-six", rule: "hth-df", file: "src/roller.js", find: "df = clamp(5 - state.targetSpeed, 0.5, 10);", replace: "df = clamp(6 - state.targetSpeed, 0.5, 10);" },
    // Played in the tour, which is the only mode that reaches these procedures.
    { id: "armour-ignored", rule: "armour", file: "src/roller.js", find: "const steps = arm && !state.targeted ? (arm[kind.armour] || 0) : 0;", replace: "const steps = 0;", modes: ["tour"] },
    { id: "hero-wound-double", rule: "hero-spends", file: "src/roller.js", find: "wound = R.healWound(wound, spend * D.HERO_POINT_RULES.costPerWoundStep);", replace: "wound = R.healWound(wound, spend * 2);", modes: ["tour"] },
    { id: "shrug-one-rank", rule: "strength-shrug", file: "src/roller.js", find: "wound = R.healWound(wound, shrug.ranksReduced);", replace: "wound = R.healWound(wound, 1);", modes: ["tour"] },
    { id: "silencer-adds", rule: "damage-rank-shifts", file: "src/rules.js", find: "if (opts.silencer) dr = shiftDamageRank(dr, -1);", replace: "if (opts.silencer) dr = shiftDamageRank(dr, 1);", modes: ["tour"] },
    { id: "misfire-narrow", rule: "misfire", file: "src/rules.js", find: "return rollValue >= lo && rollValue <= hi;", replace: "return rollValue > lo && rollValue <= hi;", modes: ["tour"] },
    { id: "stun-short", rule: "stun-table", file: "data.js", find: "{ max: 20, rounds: 1 }, { max: 40, rounds: 2 }", replace: "{ max: 20, rounds: 1 }, { max: 40, rounds: 1 }", modes: ["tour"] },
    { id: "scar-face-wide", rule: "scars", file: "data.js", find: "{ max: 5, name: \"Face\" }", replace: "{ max: 6, name: \"Face\" }", modes: ["tour"] },
    { id: "pain-heavy-easy", rule: "pain-resistance", file: "data.js", find: "dfMod: -3, drawMod: -60, painDF: 3,", replace: "dfMod: -3, drawMod: -60, painDF: 4,", modes: ["tour"] },
    { id: "tail-single", rule: "opposed-procedures", file: "data.js", find: "actorDF: 5, multiplier: 2, failureDF: 10,", replace: "actorDF: 5, multiplier: 1, failureDF: 10,", modes: ["tour"] },
    { id: "persuade-row", rule: "cross-reference", file: "src/rules.js", find: "const row = lookupRow(D.PERSUADE_TABLE, num(npcWil));", replace: "const row = lookupRow(D.PERSUADE_TABLE, num(npcWil) + 4);", modes: ["tour"] },
    { id: "follow-steps", rule: "chases", file: "data.js", find: "export const FOLLOW_ESCAPE_STEPS = { 1: 4, 2: 3, 3: 2, 4: 1 };", replace: "export const FOLLOW_ESCAPE_STEPS = { 1: 3, 2: 3, 3: 2, 4: 1 };", modes: ["tour"] },
    { id: "accident-soft", rule: "chases", file: "data.js", find: "ram:      { 0.5:\"K\", 1:\"I\", 2:\"H\", 3:\"H\",", replace: "ram:      { 0.5:\"K\", 1:\"I\", 2:\"H\", 3:\"M\",", modes: ["tour"] },
    { id: "session-keeps-aid", rule: "lifecycle", file: "src/combat.js", find: "      x.state.restFlags = {};\n      x.state.firstAidUsed = false;", replace: "      x.state.restFlags = {};", modes: ["tour"] },
    { id: "carry-low", rule: "encumbrance", file: "data.js", find: "{ max: 10, range: \"101-150 lbs\", low: 101, high: 150 }", replace: "{ max: 10, range: \"101-150 lbs\", low: 101, high: 140 }", modes: ["tour"] },
    { id: "action-slowest", rule: "initiative-order", file: "src/combat.js", find: "return phase === \"declaration\" ? list : list.reverse();", replace: "return phase === \"action\" ? list : list.reverse();", modes: ["tour"] },
    { id: "villain-points-low", rule: "npc-generation", file: "data-npcs.js", find: "special: { base: 9, dice: 10, offset: -5,", replace: "special: { base: 8, dice: 10, offset: -5,", modes: ["tour"] },
    { id: "focus-shift", rule: "event-focus", file: "data-solo.js", find: "{ max: 20,  key: \"newnpc\",", replace: "{ max: 25,  key: \"newnpc\",", modes: ["tour"] },
    { id: "meaning-off-by-one", rule: "meaning-tables", file: "src/solo.js", find: "const w1 = table.words[r1 - 1];", replace: "const w1 = table.words[r1 % 100];", modes: ["tour"] },
    { id: "list-slot-five", rule: "adventure-lists", file: "data-solo.js", find: "return Math.ceil(n / 4);", replace: "return Math.ceil(n / 5);", modes: ["tour"] },
  ],

  // Rules checks (npx play-bots rules): dice through the real Roll button, the book's examples and
  // edge values with set dice, random states, and planted changes to the data files.
  rulebook: require("./rulebook"),

  // UI checks (npx play-bots ui): every main screen as approved pictures, odd screens, longer text.
  ui: require("./ui"),
  ux: require("./ux"),

  screenMap: {},

  styleHints: { fighter: { prefers: "attack" }, caster: { prefers: "oracle" }, cautious: { prefers: "checks" }, chaos: {} },

  async setup(ctx) {
    if (ctx.mode === "tour") return;          // the tour recruits and builds its own agents
    const players = ctx.bots.filter((b) => b.role === "player");
    const solo = ctx.mode === "solo";
    await ctx.act(players[0], "recruits an agent", (c) => F.recruit(c, players[0], solo ? "solo" : "table"));
    const taken = [players[0].mem.heroName];
    for (const p of players.slice(1)) {
      await ctx.act(p, "recruits an agent", (c) => F.newAgent(c, p, taken));
      taken.push(p.mem.heroName);
    }
    if (!solo) {
      const gm = ctx.bots.find((b) => b.role === "gm");
      await ctx.act(gm, "opens an encounter", (c) => F.gmEncounter(c, gm));
      if (ctx.rng.chance(0.6)) await ctx.act(gm, "adds another NPC", (c) => F.gmEncounter(c, gm));
      await ctx.act(gm, "seats the party", (c) => F.gmSeatParty(c, gm, players));
    }
  },

  async playSession(ctx, si) {
    const o = ctx.opts;
    if (ctx.mode === "tour") { if (si === 0) await require("./tour").play(ctx); return; }
    if (ctx.mode === "solo") {
      const p = ctx.bots[0];
      for (let s = 0; s < o.scenes; s++) {
        await ctx.act(p, "opens a scene", (c) => F.openScene(c, p));
        for (let k = 0; k < o.beats; k++) await ctx.act(p, "plays a beat", (c) => F.soloAction(c, p));
        await ctx.act(p, "ends the scene", (c) => F.endScene(c, p));
      }
      return;
    }
    const gm = ctx.bots.find((b) => b.role === "gm");
    const players = ctx.bots.filter((b) => b.role === "player");
    for (let s = 0; s < o.scenes; s++) {
      for (let k = 0; k < Math.max(2, Math.floor(o.beats / 2)); k++) {
        for (const p of players) await ctx.act(p, "takes a turn", (c) => F.playerTurn(c, p));
        if (ctx.rng.chance(0.35)) await ctx.act(gm, "wounds someone", (c) => F.gmWound(c, gm));
        await ctx.act(gm, "moves the round on", (c) => F.gmAdvance(c, gm));
        await ctx.act(gm, "moves the round on", (c) => F.gmAdvance(c, gm));
      }
    }
  },

  async finish(ctx) {},

  // The story the bots wrote: the solo player's own lines, then the newest feed cards.
  async story(ctx) {
    const cards = await ctx.screen.all("feed-card");
    const out = (ctx.mem.storyLines || []).map((t) => ({ kind: "beat", text: t }));
    for (const c of cards.slice(0, 12).reverse()) out.push({ kind: c.kind, text: c.story || c.line });
    return out;
  },

  async invariants(ctx) {
    const out = [];
    const v = await ctx.page.evaluate(() => {
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const scr = document.getElementById("screen");
      const text = scr ? scr.innerText : "";
      const bad = /\bundefined\b|\bNaN\b/.exec(text);
      const card = document.querySelector('[data-bot="scene-card"]');
      const agent = document.querySelector('[data-bot="agent"]');
      return { wide, bad: bad ? text.slice(Math.max(0, bad.index - 40), bad.index + 20) : null,
        chaos: card ? Number(card.dataset.botChaos) : null, hero: agent && !agent.hidden ? Number(agent.dataset.botHero) : null };
    }).catch(() => ({}));
    if (v.wide > 2) out.push({ message: `The page scrolls sideways (${v.wide}px)` });
    if (v.bad) out.push({ message: "The screen prints undefined or NaN", detail: v.bad });
    if (v.chaos !== null && v.chaos !== undefined && (v.chaos < 1 || v.chaos > 9)) out.push({ type: "rules", message: `Chaos Factor ${v.chaos} is outside 1–9` });
    if (v.hero !== null && v.hero !== undefined && v.hero < 0) out.push({ message: `Hero Points below zero (${v.hero})` });
    return out;
  },

  // The AI player's driver (npx play-bots drive …).
  drive: {
    route: "() => location.hash.replace(/^#\\/?/, '') || 'home'",
    goRoute: "(r) => { location.hash = '#/' + r; }",
    stateLines: `() => {
      const q = (s) => document.querySelector(s);
      const a = q('[data-bot="agent"]'), sc = q('[data-bot="scene-card"]'), ph = q('[data-bot="encounter-phase"]'), go = q('[data-bot="mission-go"]');
      const lines = [];
      if (a && !a.hidden) lines.push('Agent: ' + a.dataset.botName + ' · wound ' + a.dataset.botWound + ' · Hero Points ' + a.dataset.botHero);
      if (sc) lines.push('Mission: ' + (sc.dataset.botMission || 'untitled') + ' · scene ' + sc.dataset.botScene + ' (' + sc.dataset.botPhase + ') · Chaos ' + sc.dataset.botChaos + (sc.dataset.botCity ? ' · ' + sc.dataset.botCity : ''));
      if (ph) lines.push('Encounter: round ' + ph.dataset.botRound + ', ' + ph.dataset.botPhase);
      if (go) lines.push('Big button: ' + go.textContent.trim());
      const beat = q('[data-bot="beat-box"]');
      if (beat) lines.push('The newest result asks: What happens? (starts "' + beat.dataset.botStarter + '")');
      return lines;
    }`,
    verbs: {
      journal: {
        help: "the mission's story so far, newest first",
        run: async ({ page }) => page.evaluate(() => [...document.querySelectorAll('[data-bot="feed-card"]')].slice(0, 20)
          .map((c) => "• " + (c.dataset.botStory || c.dataset.botLine)).join("\n") || "Nothing yet (open the Mission)"),
      },
    },
  },
};
