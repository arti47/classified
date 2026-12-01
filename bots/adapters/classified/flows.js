/* Classified flows — how a bot does each thing in this app, through taps and reads of the
   data-bot tags only (never the app's own code). index.js strings these into sessions.
   Every referee check goes through ctx.verify(bot, ruleId, findings) so the report's Rules
   coverage counts it. */
const ref = require("./referee");

const wait = (ctx, ms = 120) => ctx.page.waitForTimeout(ms);

/* ---------------------------------------------------------------- dialogs */

const top = (ctx) => ctx.screen.read("dialog");
const dialogs = async (ctx) => (await ctx.screen.all("dialog")).length;

// Press an action of the top dialog by its label (or its primary when no label is given).
async function press(ctx, bot, label, why) {
  const where = label ? { label } : { kind: "primary" };
  return ctx.need(bot, "dialog-action", { where }, why || "Dialog:");
}

/** Work through whatever dialogs are open: a locked step is finished with its one primary, the
 *  rest are closed. Every result dialog is refereed on the way (`watch`). */
async function drain(ctx, bot, watch, max = 10) {
  for (let i = 0; i < max; i++) {
    const d = await top(ctx);
    if (!d) return;
    if (watch) await watch(ctx, bot);
    if (d.locked === "1") {
      if (!(await press(ctx, bot, null, `The locked step "${d.title}" needs its action:`))) return;
    } else if (await ctx.screen.has("roll-done")) {
      await ctx.screen.tap("roll-done");
    } else if (!(await ctx.screen.closeDialogs(1))) {
      await press(ctx, bot, null, `Dialog "${d.title}" offers no way on:`);
    }
    await wait(ctx, 150);
  }
}

/* ---------------------------------------------------------------- navigation */

async function nav(ctx, bot, route) {
  if (await ctx.screen.has("nav", { route })) { await ctx.screen.tap("nav", { where: { route } }); await wait(ctx, 250); return true; }
  return false;
}

async function agent(ctx) { return ctx.screen.read("agent"); }

/* ---------------------------------------------------------------- recruitment */

/** First launch: recruit one of the published agents, give them a look, choose how to play. */
async function recruit(ctx, bot, mode) {
  const list = await ctx.screen.all("recruit");
  if (!list.length) { await ctx.find("stall", "The first screen offers no agent to recruit", "", bot); return false; }
  const pick = list[ctx.rng.int(0, list.length - 1)];
  if (!(await ctx.need(bot, "recruit", { where: { name: pick.name } }, "Recruit:"))) return false;
  await wait(ctx, 200);
  await ctx.need(bot, "look-next", null, "Recruitment:");
  await wait(ctx, 200);
  await ctx.need(bot, "play-mode", { where: { mode } }, "Recruitment:");
  await wait(ctx, 400);
  bot.mem.heroName = pick.name;
  const a = await agent(ctx);
  bot.mem.charId = a && a.id;
  ctx.log(bot, `recruited ${pick.name} to play ${mode}`);
  return true;
}

/** Another seat's agent on the same device: the Agent strip's Dossiers page. If it is missing
 *  the bot reports it and goes by the address so the table can still play. */
async function toDossiers(ctx, bot) {
  await nav(ctx, bot, "sheet");
  if (await nav(ctx, bot, "create")) return;
  await ctx.find("stall", "With an agent open there is no control to reach the dossier list (add or switch agents)", "The bot went to #/create by address so the table could play on.", bot);
  await ctx.page.evaluate(() => { location.hash = "#/create"; });
  await wait(ctx, 300);
}

async function newAgent(ctx, bot, taken) {
  await toDossiers(ctx, bot);
  const list = (await ctx.screen.all("pregen")).filter((p) => !taken.includes(p.name));
  if (!list.length) { await ctx.find("stall", "No published agent left to recruit for another seat", "", bot); return false; }
  const pick = list[ctx.rng.int(0, list.length - 1)];
  await ctx.need(bot, "pregen", { where: { name: pick.name } }, "Recruit another agent:");
  await wait(ctx, 300);
  const a = await agent(ctx);
  bot.mem.heroName = pick.name; bot.mem.charId = a && a.id;
  ctx.log(bot, `recruited ${pick.name}`);
  return true;
}

/** Pass the device: make this seat's agent the open dossier. */
async function become(ctx, bot) {
  const a = await agent(ctx);
  if (a && a.id === bot.mem.charId) return true;
  await toDossiers(ctx, bot);
  const ok = await ctx.need(bot, "dossier-open", { where: { id: bot.mem.charId } }, "Switch to this seat's agent:");
  await wait(ctx, 250);
  return ok;
}

/* ---------------------------------------------------------------- checks */

/** Roll a check from the open dialog flow: pick a skill tile, roll, maybe spend, finish. */
async function rollCheck(ctx, bot, { fromTiles = true } = {}) {
  if (fromTiles) {
    // Sixth Sense is the GM's roll (Core Ch.3): never a player's own check; in solo, where the
    // player stands in for the GM, only under the GM's heading.
    const all = await ctx.screen.all("tile");
    await ctx.verify(bot, "sixth-sense", all.some((t) => t.key === "skill:sixthsense")
      ? [{ type: "rules", message: "The player's check picker offers Sixth Sense, which only the GM rolls" }]
      : ctx.mode !== "solo" && all.some((t) => /^gm:/.test(t.key)) ? [{ type: "rules", message: "A table player's picker offers the GM's own rolls" }] : []);
    const tiles = all.filter((t) => /^skill:|^attr:|^gm:/.test(t.key));
    if (!tiles.length) { await ctx.find("stall", "The check picker offers nothing to roll", "", bot); return null; }
    const t = tiles[ctx.rng.int(0, tiles.length - 1)];
    await ctx.need(bot, "tile", { where: { key: t.key } }, "Pick a check:");
    await wait(ctx, 200);
  }
  const a = await agent(ctx);
  const setup = await ctx.screen.read("roll-setup");
  if (!setup) { await ctx.find("stall", "The roll dialog did not open", "", bot); return null; }
  await ctx.verify(bot, "df-standing", ref.rollSetup(setup, { wound: a && a.wound }));
  if (!(await ctx.need(bot, "roll-go", null, "Roll:"))) return null;
  await wait(ctx, 700);
  return finishRoll(ctx, bot);
}

/** A result on screen: referee it, spend Hero Points by play style, and press Done. */
async function finishRoll(ctx, bot, { onResult } = {}) {
  let r = await ctx.screen.read("roll-result");
  if (!r) { await ctx.find("stall", "A roll produced no result on screen", "", bot); return null; }
  const v = ref.rollResult(r);
  await ctx.verify(bot, "df-ladder", v.ladder);
  await ctx.verify(bot, "success-chance", v.sc);
  await ctx.verify(bot, "base-cap", v.cap);
  await ctx.verify(bot, Number(r.roll) >= 100 ? "hundred-fails" : "quality-bands", Number(r.roll) >= 100 ? v.hundred : v.quality);
  if (onResult) await onResult(r);
  // Spend a Hero Point to improve, as a pushing style would.
  const style = ctx.style(bot);
  if (Number(r.quality) > 1 && Number(r.quality) < 5 && Number(r.hero) > 0 && ctx.rng.chance(style ? style.push * 0.4 : 0.2) && (await ctx.screen.has("hero-spend"))) {
    await ctx.screen.tap("hero-spend"); await wait(ctx, 150);
    r = await ctx.screen.read("roll-result");
    await ctx.verify(bot, "hero-shift", ref.rollResult(r).hero);
    ctx.log(bot, "spent a Hero Point");
  }
  const before = Number(r.hero);
  await ctx.need(bot, "roll-done", null, "Finish the roll:");
  await wait(ctx, 250);
  ctx.log(bot, `${r.label}: d100 ${r.roll} vs ${r.sc} → ${ref.QNAME[r.quality]}${r.combat === "1" ? " (combat)" : ""}`);
  if (r.hero !== "") {
    const a = await agent(ctx);
    ctx.log(bot, `Hero Points ${before} → ${a && a.hero}`);
    if (a) await ctx.verify(bot, "hero-earn", ref.heroEarn({ quality: Number(r.quality), spent: Number(r.herospent), combat: r.combat === "1", before, after: Number(a.hero) }));
  }
  ctx.mem.stats.rolls = (ctx.mem.stats.rolls || 0) + 1;
  return r;
}

/** An attack: pick a weapon, read the setup, roll, referee the wound, apply it to the target. */
async function attack(ctx, bot, { apply = true } = {}) {
  const opts = await ctx.screen.all("option");
  if (!opts.length) { await ctx.find("stall", "The weapon list is empty", "", bot); return null; }
  const armed = opts.filter((o) => o.key !== "__unarmed");
  const pick = armed.length && ctx.rng.chance(0.55) ? armed[ctx.rng.int(0, armed.length - 1)] : opts[0];
  await ctx.need(bot, "option", { where: { key: pick.key } }, "Pick a weapon:");
  await wait(ctx, 200);
  const setup = await ctx.screen.read("attack-setup");
  if (!setup) { await ctx.find("stall", "The attack dialog did not open", "", bot); return null; }
  await ctx.need(bot, "attack-go", null, "Attack:");
  await wait(ctx, 700);
  const r = await finishRoll(ctx, bot, {
    onResult: async (res) => {
      await ctx.verify(bot, "hth-df", ref.hthDF(setup, res));
      const d = await ctx.screen.read("damage");
      if (d) await ctx.verify(bot, "wound-rank", ref.damage(d));
      if (apply && d && d.wound !== "none" && (await ctx.screen.has("damage-apply"))) {
        await ctx.screen.tap("damage-apply"); await wait(ctx, 250);
        const applied = await ctx.screen.read("damage-applied");
        if (applied) await ctx.verify(bot, "wound-accumulation", ref.accumulation(applied));
        // A wound landing on the open agent brings its own summary dialog.
        if (await ctx.screen.has("dialog", { title: "Damage applied" })) await press(ctx, bot, "OK");
      }
    },
  });
  ctx.mem.stats.attacks = (ctx.mem.stats.attacks || 0) + 1;
  return r;
}

/* ---------------------------------------------------------------- Mythic */

async function watchMythic(ctx, bot) {
  const f = await ctx.screen.read("fate-result");
  if (f && !f._seen) {
    const v = ref.fate(f);
    await ctx.verify(bot, "fate-target", v.target);
    await ctx.verify(bot, "fate-answer", v.answer);
    await ctx.verify(bot, "fate-event", v.event);
  }
  const t = await ctx.screen.read("scene-test");
  if (t) await ctx.verify(bot, "scene-test", ref.sceneTest(t));
  const a = await ctx.screen.read("scene-adjust");
  if (a) await ctx.verify(bot, "scene-adjust", ref.sceneAdjust(a));
}

async function missionGo(ctx) { return ctx.screen.read("mission-go"); }

/** Get a scene running: brief the mission, start the scene, and walk the locked chain. */
async function openScene(ctx, bot) {
  await nav(ctx, bot, "mission");
  let go = await missionGo(ctx);
  if (!go) { await ctx.find("stall", "The Mission shows no next step", "", bot); return false; }
  if (go.phase === "briefing") {
    await ctx.need(bot, "mission-go", null, "Brief me:");
    await ctx.screen.waitFor("brief-start", null, 3000);
    await ctx.need(bot, "brief-start", null, "Start scene 1 from the briefing:");
    await wait(ctx, 400);
  } else if (go.phase === "setup") {
    await ctx.need(bot, "mission-go", null, "Start the scene:");
    await wait(ctx, 400);
  } else if (go.phase === "play") return true;
  else if (go.phase === "closed") return false;
  if (await ctx.screen.waitFor("scene-expect", null, 2500)) {
    await ctx.screen.type("scene-expect", ["Meet the courier", "Search the hotel room", "Follow the attaché", "Cross the border at night"][ctx.rng.int(0, 3)]);
    await press(ctx, bot, "Test the scene", "Start scene:");
    await wait(ctx, 400);
  }
  await drain(ctx, bot, watchMythic);
  const card = await ctx.screen.read("scene-card");
  if (!card || card.phase !== "play") await ctx.find("invariant", "After the Start-scene chain the scene is not in play", card ? `phase ${card.phase}` : "no scene card", bot);
  ctx.mem.stats.scenes = (ctx.mem.stats.scenes || 0) + 1;
  return true;
}

/** Tap the big button for the verbs and pick one. */
async function verb(ctx, bot, key) {
  await nav(ctx, bot, "mission");
  if (!(await ctx.need(bot, "mission-go", null, "What do you do?"))) return false;
  await wait(ctx, 200);
  return ctx.need(bot, "verb", { where: { verb: key } }, `Verb "${key}":`);
}

/** Ask the oracle at odds the play style leans to. */
async function askFate(ctx, bot) {
  await ctx.screen.waitFor("fate-question", null, 2000);
  const qs = ["Is the guard asleep?", "Is anyone following me?", "Is the safe already open?", "Does the contact show?", "Is the room bugged?"];
  await ctx.screen.type("fate-question", qs[ctx.rng.int(0, qs.length - 1)]);
  await ctx.screen.type("fate-odds", String(ctx.rng.int(0, 8)));
  await ctx.need(bot, "fate-ask", null, "Ask Fate:");
  await wait(ctx, 500);
  await watchMythic(ctx, bot);
  ctx.mem.stats.fate = (ctx.mem.stats.fate || 0) + 1;
  await drain(ctx, bot, watchMythic);
}

/** The newest beat on the Mission: write a line, or skip, by play style; check it reaches the card. */
async function beat(ctx, bot) {
  if (!(await ctx.screen.has("beat-box"))) return false;
  const box = await ctx.screen.read("beat-box");
  const writes = { fighter: 0.5, caster: 0.85, cautious: 0.7, chaos: 0.4 }[bot.style] ?? 0.6;
  if (ctx.rng.chance(writes)) {
    const lines = ["the corridor goes quiet", "a door clicks shut somewhere below", "I keep my hand near the pistol", "the contact's smile does not reach his eyes", "rain hammers the window"];
    const line = (box.starter || "") + lines[ctx.rng.int(0, lines.length - 1)] + ".";
    await ctx.screen.type("beat-box", line);
    await ctx.need(bot, "beat-write", null, "Write the beat:");
    await wait(ctx, 250);
    const card = (await ctx.screen.all("feed-card"))[0];
    if (!card || card.story !== line) await ctx.find("consistency", "The line written on a beat is not what its card shows", card ? `card: ${card.story || card.line}` : "no card", bot);
    ctx.mem.stats.beats = (ctx.mem.stats.beats || 0) + 1;
    ctx.mem.storyLines = (ctx.mem.storyLines || []).concat(line);
  } else {
    await ctx.need(bot, "beat-skip", null, "Skip the beat:");
    await wait(ctx, 200);
  }
  if (!(await ctx.screen.has("next-move"))) await ctx.find("stall", `After a ${box.outcome} beat no next step is offered`, "", bot);
  return true;
}

/** One solo action, chosen by play style — or the next step the last beat offered. */
async function soloAction(ctx, bot, c) {
  await nav(ctx, bot, "mission");
  await beat(ctx, bot);
  const moves = await ctx.screen.all("next-move");
  let intent;
  if (moves.length && ctx.rng.chance(0.5)) {
    const mv = moves[ctx.rng.int(0, moves.length - 1)];
    if (mv.verb === "end") return false;              // the session script decides when scenes end
    await ctx.need(bot, "next-move", { where: { verb: mv.verb } }, "Next step:");
    await wait(ctx, 250);
    intent = { act: "try", fate: "ask", words: "inspire", hurt: "hurt" }[mv.verb];
  } else {
    intent = ctx.intent(bot, ["try", "attack", "ask", "inspire", "other"]);
    const key = { try: "try", attack: "fight", ask: "ask", inspire: "inspire", other: "event" }[intent];
    if (!(await verb(ctx, bot, key))) return true;
    await wait(ctx, 250);
    intent = { try: "try", attack: "fight", ask: "ask", inspire: "inspire", other: "event" }[intent];
  }
  if (intent === "try") await rollCheck(ctx, bot);
  else if (intent === "fight") await attack(ctx, bot, { apply: false });
  else if (intent === "ask") await askFate(ctx, bot);
  else if (intent === "inspire") {
    const words = (await ctx.screen.all("verb")).filter((v) => v.verb !== "Every table");
    if (words.length) { await ctx.need(bot, "verb", { where: { verb: words[ctx.rng.int(0, words.length - 1)].verb } }, "Inspire me:"); await wait(ctx, 400); }
  } else if (intent === "hurt") {
    await ctx.screen.closeDialogs(1);                 // a beat does not hurt the agent on its own
  }
  await drain(ctx, bot, watchMythic);
  // A Classified check by the linked agent belongs in the story (S27).
  if (intent === "try" || intent === "fight") {
    const card = (await ctx.screen.all("feed-card"))[0];
    if (!card || card.kind !== "check") await ctx.find("invariant", "A check the agent rolled did not reach the mission's story", card ? `newest: ${card.kind} ${card.line}` : "no card", bot);
  }
  return true;
}

/** End the scene: the control question, then check the Chaos Factor moved as the rules say. */
async function endScene(ctx, bot) {
  await beat(ctx, bot);
  if (!(await verb(ctx, bot, "end"))) return;
  await ctx.screen.waitFor("scene-control", null, 2000);
  const inControl = ctx.rng.chance(bot.style === "chaos" ? 0.3 : 0.6);
  await ctx.need(bot, "scene-control", { where: { control: inControl ? "yes" : "no" } }, "Was the agent in control?");
  const step = await ctx.screen.read("chaos-step");
  await ctx.verify(bot, "chaos-step", ref.chaosStep(step));
  if (await ctx.screen.has("scene-summary")) await ctx.screen.type("scene-summary", "The trail leads on.");
  await press(ctx, bot, "End scene", "End scene:");
  await wait(ctx, 300);
  await drain(ctx, bot, watchMythic);
  await nav(ctx, bot, "mission");
  const card = await ctx.screen.read("scene-card");
  if (card && step && card.chaos !== step.to) await ctx.find("consistency", `End scene offered Chaos Factor ${step.to}; the scene card shows ${card.chaos}`, "", bot);
}

/* ---------------------------------------------------------------- the table */

async function toCombat(ctx, bot) {
  await nav(ctx, bot, "mission");
  if (!(await nav(ctx, bot, "combat"))) { await ctx.find("stall", "The Mission strip offers no way to Combat", "", bot); return false; }
  return true;
}

/** The GM opens an encounter and adds a generated NPC. */
async function gmEncounter(ctx, gm) {
  if (!(await toCombat(ctx, gm))) return;
  if (await ctx.screen.has("encounter-start")) { await ctx.need(gm, "encounter-start", null, "Start an encounter:"); await wait(ctx, 250); }
  await ctx.need(gm, "encounter-add", null, "Add to the encounter:");
  await ctx.need(gm, "option", { where: { key: "npc" } }, "Add a generated NPC:");
  const st = await ctx.screen.all("option");
  if (st.length) await ctx.need(gm, "option", { where: { key: st[ctx.rng.int(0, st.length - 1)].key } }, "Stereotype:");
  const rk = await ctx.screen.all("option");
  if (rk.length) await ctx.need(gm, "option", { where: { key: rk[ctx.rng.int(0, rk.length - 1)].key } }, "Rank:");
  await wait(ctx, 250);
  await ctx.screen.closeDialogs(2);
  ctx.log(gm, "added an NPC to the encounter");
}

/** Every player's agent belongs at the table: the GM seats each one in the encounter. */
async function gmSeatParty(ctx, gm, players) {
  if (!(await toCombat(ctx, gm))) return;
  for (const p of players) {
    const seated = (await ctx.screen.all("combatant")).some((c) => c.pc === p.mem.charId);
    if (seated) continue;
    await ctx.need(gm, "encounter-add", null, "Add to the encounter:");
    const opts = await ctx.screen.all("option");
    const party = opts.find((o) => o.key === "party");
    if (!party) {
      await ctx.find("stall", "The encounter cannot add another seat's agent — + Add offers NPCs, OSIRIS, animals and a manual entry, but no dossier", `${p.mem.heroName} stays out of the tracker`, gm);
      await ctx.screen.closeDialogs(2);
      continue;
    }
    await ctx.need(gm, "option", { where: { key: "party" } }, "Add a party member:");
    await ctx.need(gm, "option", { where: { key: p.mem.charId } }, `Seat ${p.mem.heroName}:`);
    await wait(ctx, 200);
    await ctx.screen.closeDialogs(2);
  }
}

async function gmAdvance(ctx, gm) {
  if (!(await toCombat(ctx, gm))) return;
  const before = await ctx.screen.read("encounter-phase");
  if (!before) return;
  await ctx.need(gm, "encounter-phase", null, "Advance the round:");
  await wait(ctx, 200);
  const after = await ctx.screen.read("encounter-phase");
  const want = before.phase === "declaration" ? { round: before.round, phase: "action" } : { round: String(Number(before.round) + 1), phase: "declaration" };
  await ctx.verify(gm, "combat-round", !after || after.round !== want.round || after.phase !== want.phase
    ? [{ type: "rules", message: `Round ${before.round} ${before.phase} should move to round ${want.round} ${want.phase}`, detail: after ? `shows round ${after.round} ${after.phase}` : "" }] : []);
}

/** The GM wounds a combatant through the token sheet; the tracker must add it on the table. */
async function gmWound(ctx, gm) {
  if (!(await toCombat(ctx, gm))) return;
  const all = await ctx.screen.all("combatant");
  const live = all.filter((c) => c.wound !== "killed");
  if (!live.length) return;
  const cb = live[ctx.rng.int(0, live.length - 1)];
  await ctx.need(gm, "combatant", { where: { id: cb.id } }, "Open the combatant:");
  await ctx.need(gm, "tile", { where: { key: "damage" } }, "Damage:");
  const opts = (await ctx.screen.all("option")).filter((o) => o.key !== "killed");
  const w = opts[ctx.rng.int(0, Math.min(2, opts.length - 1))];
  await ctx.need(gm, "option", { where: { key: w.key } }, "Pick the wound:");
  await wait(ctx, 300);
  await drain(ctx, gm);
  await toCombat(ctx, gm);
  const after = (await ctx.screen.all("combatant")).find((c) => c.id === cb.id);
  if (after) await ctx.verify(gm, "wound-accumulation", ref.accumulation({ was: cb.wound, incoming: w.key, after: after.wound }));
  if (after && after.pc && (await agent(ctx)) && (await agent(ctx)).id === after.pc) {
    const a = await agent(ctx);
    if (a.wound !== after.wound) await ctx.find("consistency", `The tracker has ${after.name} at ${after.wound}, the dossier at ${a.wound}`, "", gm);
  }
}

/** A player's turn at the table: an attack on an NPC from the tracker, or a check. */
async function playerTurn(ctx, bot) {
  if (!(await become(ctx, bot))) return;
  const intent = ctx.intent(bot, ["attack", "try", "other"]);
  if (intent === "attack") {
    if (!(await toCombat(ctx, bot))) return;
    const npcs = (await ctx.screen.all("combatant")).filter((c) => !c.pc && c.wound !== "killed");
    if (!npcs.length) return;
    const t = npcs[ctx.rng.int(0, npcs.length - 1)];
    await ctx.need(bot, "combatant", { where: { id: t.id } }, "Pick a target:");
    if (!(await ctx.need(bot, "tile", { where: { key: "attackThis" } }, "Attack this:"))) { await ctx.screen.closeDialogs(1); return; }
    await wait(ctx, 200);
    await attack(ctx, bot, { apply: true });
  } else {
    await nav(ctx, bot, "mission");
    if (!(await ctx.need(bot, "mission-go", null, "What do you do?"))) return;
    await ctx.need(bot, "verb", { where: { verb: "try" } }, "Try something:");
    await rollCheck(ctx, bot);
  }
  await drain(ctx, bot);
}

module.exports = { wait, drain, nav, agent, recruit, newAgent, become, rollCheck, finishRoll, attack, openScene, verb, askFate, beat, soloAction, endScene, gmEncounter, gmSeatParty, gmAdvance, gmWound, playerTurn, watchMythic };
