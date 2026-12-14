/* combat.js — shared combat tracker, the generic progress-task tracker, and the
 * mission lifecycle engine (End Scene / End Session / End Mission) with a
 * confirmation summary and one-step undo. */

import { el, clear, uid, signed, d100, d10, die, clamp, fmtDate, art, pick, rerender } from "./core.js";
import { modal, showToast, confirmModal, promptModal, chooseModal, tileModal } from "./ui.js";
import * as D from "../data.js";
import * as R from "./rules.js";
import * as Store from "./store.js";
import { ANIMALS } from "../data-monsters.js";
import { OSIRIS_NPCS, NPC_CHARACTERISTIC_TABLES, NPC_SKILL_TABLES, NPC_STEREOTYPES, NPC_POINTS, NPC_REPUTATION } from "../data-npcs.js";
import { derived, conditionSummary } from "./derived.js";
import { openAttack, applyDamageToCharacter, getD100, resolve, presentResult, openChaseManeuver } from "./roller.js";
import { openRulesTopic } from "./screens.js";
import { renderResourceHeader } from "./sheet.js";
import { appendHelp } from "./help.js";
import * as Sync from "./sync.js";

/* ---------------------------------------------------------------- combat screen */

/* The combat mirror. One subscription per screen mount: a remote change from another device
 * is written straight into the local tracker and the screen redrawn, and this device's own
 * echo is ignored so two clients cannot push each other in a circle (Phase 5). */
let combatWatcher = null;

function watchRemoteCombat(host) {
  if (combatWatcher || !Sync.isEnabled() || !Sync.currentCampaign()) return;
  combatWatcher = true;
  Sync.watch("combat", remote => {
    if (!remote || Sync.isOwnEcho(remote)) return;
    const local = Store.combatState();
    if ((remote.rev || 0) <= (local.rev || 0)) return;
    Store.saveCombat(remote);
    if (document.getElementById("screen") === host || host.isConnected) renderCombat(host);
    showToast("Combat updated by the table", "");
  }).catch(() => { combatWatcher = null; });
}

export function renderCombat(host) {
  clear(host);
  const state = Store.combatState();
  const c = Store.activeCharacter();

  appendHelp(host, "combat");
  watchRemoteCombat(host);

  if (!state.active) {
    // No fight: one picture and one button (U15). The trackers and the session boundaries
    // are folded underneath — the Mission's Wrap up is where a game ends.
    host.appendChild(el("div", { class: "empty" },
      el("div", { class: "big" }, art("target")),
      el("h2", { text: "No fight running" }),
      el("p", { class: "muted explain", text:
        "Declaration runs slowest-first so the fastest characters declare last and act first. Actions resolve in reverse." }),
      el("button", { class: "btn primary", type: "button", onclick: () => startCombat(host), "data-bot": "encounter-start" }, "Start an encounter")));
    appendTools(host);
    return;
  }

  // Header
  host.appendChild(el("div", { class: "card round-card" },
    el("div", { class: "row" },
      el("div", { class: "grow" },
        el("div", { class: "field-label", text: "Round" }),
        el("div", { class: "mono", style: "font-size:26px", text: String(state.round) })),
      el("div", { class: "grow" },
        el("div", { class: "field-label", text: "Phase" }),
        el("div", { class: "phase-name", text: state.phase === "declaration" ? "Declaration" : "Action" })),
      el("button", { class: "btn sm primary", type: "button", onclick: () => advancePhase(host),
        "data-bot": "encounter-phase", "data-bot-round": String(state.round), "data-bot-phase": state.phase },
        state.phase === "declaration" ? "To Action" : "Next round")
    ),
    el("p", { class: "small muted explain", style: "margin-top:8px", text:
      state.phase === "declaration" ? D.COMBAT_ROUND.declaration : D.COMBAT_ROUND.action })
  ));

  // Order
  const order = orderedCombatants(state, state.phase);
  const sec = el("div", { class: "section", "data-bot": "encounter-order", "data-bot-phase": state.phase,
    "data-bot-ids": order.map(cb => cb.id).join(","), "data-bot-speeds": order.map(cb => cb.speed).join(","),
    "data-bot-ties": order.map(cb => cb.tiebreak).join(",") },
    el("div", { class: "section-head" },
      el("div", { class: "section-title", text: state.phase === "declaration" ? "Declaration order (slowest first)" : "Action order (fastest first)" }),
      el("button", { class: "btn sm", type: "button", onclick: () => openAddCombatant(host), "data-bot": "encounter-add" }, "+ Add")));

  // The table is the encounter (U19): every combatant a token on a felt lane by Speed, and a
  // tap on a token is everything you can do with them. The cards are the same controls laid
  // out in full, folded underneath for whoever wants them.
  sec.appendChild(initiativeRail(state, host));
  const cards = el("details", { class: "acc combat-cards" },
    el("summary", {}, el("span", { text: "Cards" }), el("span", { class: "small muted", text: `${order.length} in the fight` })));
  const cardBody = el("div", { class: "acc-body" });
  for (const cb of order) cardBody.appendChild(combatantCard(cb, state, host));
  cards.appendChild(cardBody);
  sec.appendChild(cards);
  host.appendChild(sec);

  host.appendChild(el("div", { class: "btn-row", style: "margin:16px 0" },
    el("button", { class: "btn", type: "button", onclick: () => openChaseManeuver(c) }, "Chase manoeuvre"),
    el("button", { class: "btn danger", type: "button", "data-bot": "encounter-end", onclick: async () => {
      if (await confirmModal("End the encounter?", { okLabel: "End" })) { Store.clearCombat(); renderCombat(host); }
    } }, "End encounter")
  ));

  appendTools(host);
}

/** Progress tasks and the session boundaries, folded under the fight rather than beside it. */
function appendTools(host) {
  const body = el("div", { class: "acc-body" });
  renderTasks(body);
  renderLifecycle(body, host);
  host.appendChild(el("details", { class: "acc combat-tools" },
    el("summary", {}, el("span", { text: "Trackers & boundaries" }), el("span", { class: "small muted", text: "Tasks · End scene · session · mission" })),
    body));
}

/**
 * The encounter drawn as a rail: one lane per Speed, 0 to 3, each combatant a token on its own
 * lane, and an arrow along the rail in the direction the phase runs — slowest first while
 * declaring, fastest first while acting (§3.17). Read from the same order the cards below use.
 */
function initiativeRail(state, host) {
  const order = orderedCombatants(state, state.phase);
  const lanes = [0, 1, 2, 3];
  const rail = el("div", { class: "init-rail is-table is-" + state.phase, role: "group", "aria-label": "The table, by Speed" });
  for (const sp of lanes) {
    const who = order.filter(cb => clamp(Number(cb.speed) || 0, 0, 3) === sp);
    rail.appendChild(el("div", { class: "ir-lane" },
      el("span", { class: "ir-speed", text: String(sp), "aria-hidden": "true" }),
      el("span", { class: "ir-tokens" }, who.map(cb => el("button", {
        class: "ir-token" + (cb.acted ? " is-acted" : "") + (cb.characterId ? " is-pc" : ""), type: "button",
        "data-bot": "combatant", "data-bot-id": cb.id, "data-bot-name": cb.name, "data-bot-speed": String(cb.speed),
        "data-bot-wound": cb.wound || "none", "data-bot-pc": cb.characterId || "", "data-bot-acted": cb.acted ? "1" : "0",
        title: cb.name, "aria-label": `${cb.name}, Speed ${cb.speed}${cb.acted ? ", acted" : ""}`,
        onclick: () => tokenSheet(cb, host)
      }, cb.name)))));
  }
  return rail;
}

/**
 * Everything a combatant's card offers, from a tap on their token: declare, attack, damage,
 * the stat block or the dossier, acted, remove. The same calls the card's buttons make.
 */
function tokenSheet(cb, host) {
  const me = Store.activeCharacter();
  const ch = cb.characterId ? Store.getCharacter(cb.characterId) : null;
  const items = [
    { key: "declare", label: "Declare", icon: "talk" },
    ch ? { key: "attack", label: "Attack", icon: "skillcombat" } : me ? { key: "attackThis", label: "Attack this", icon: "skillcombat" } : null,
    { key: "damage", label: "Damage", icon: "hurt" },
    cb.npc ? { key: "stats", label: "Stat block", icon: "files" } : ch ? { key: "dossier", label: "Dossier", icon: "agent" } : null,
    { key: "acted", label: cb.acted ? "Un-act" : "Acted", icon: "flag" },
    { key: "remove", label: "Remove", icon: "more" }
  ].filter(Boolean);
  tileModal(cb.name, [{ items }]).then(async key => {
    if (!key) return;
    if (key === "declare") {
      const t = await promptModal("What are they doing this round?", { title: cb.name, value: cb.declaration || "" });
      if (t !== null) mutate(host, st => { const x = st.combatants.find(y => y.id === cb.id); if (x) x.declaration = t; });
    } else if (key === "attack") import("./roller.js").then(m => m.openWeaponPicker(ch));
    else if (key === "attackThis") import("./roller.js").then(m => m.openWeaponPicker(me, { targetId: cb.id }));
    else if (key === "damage") openCombatantDamage(cb, host);
    else if (key === "stats") showNPC(cb.npc);
    else if (key === "dossier") { Store.setActive(cb.characterId); import("./router.js").then(m => m.navigate("sheet")); }
    else if (key === "acted") mutate(host, st => { const x = st.combatants.find(y => y.id === cb.id); if (x) x.acted = !x.acted; });
    else if (key === "remove") mutate(host, st => { st.combatants = st.combatants.filter(y => y.id !== cb.id); });
  });
}

function orderedCombatants(state, phase) {
  const list = [...(state.combatants || [])];
  list.sort((a, b) => (a.speed - b.speed) || (a.tiebreak - b.tiebreak));
  return phase === "declaration" ? list : list.reverse();
}

function combatantCard(cb, state, host) {
  const wound = R.woundLevel(cb.wound || "none");
  const card = el("div", { class: "combatant" + (cb.acted ? " acted" : "") });

  card.appendChild(el("div", { class: "c-head" },
    // A combatant who is a dossier on this device names it as a link: the sheet is where their
    // wounds, gear and every roll live, and the tracker is only the fight.
    cb.characterId && Store.getCharacter(cb.characterId)
      ? el("button", { class: "c-name c-link", type: "button", onclick: () => {
          Store.setActive(cb.characterId);
          import("./router.js").then(m => m.navigate("sheet"));
        } }, cb.name)
      // Anyone carrying a stat block — a generated NPC, an OSIRIS antagonist, an animal, the
      // briefing's opponent — names it as a link to that block: its skills, Villain Points and
      // Interaction Modifiers are what the fight needs, and the card shows none of them (L17).
      : cb.npc
        ? el("button", { class: "c-name c-link", type: "button", "aria-label": `${cb.name} — stat block`,
            onclick: () => showNPC(cb.npc) }, cb.name)
        : el("span", { class: "c-name", text: cb.name }),
    el("span", { class: "pill neutral", text: "Speed " + cb.speed }),
    wound.key !== "none" ? el("span", { class: "pill q5", text: wound.name }) : null
  ));

  if (cb.declaration) {
    card.appendChild(el("div", { class: "small", style: "margin-top:6px" },
      el("b", { text: "Declared: " }), cb.declaration));
  }

  const row = el("div", { class: "btn-row", style: "margin-top:8px" });
  row.appendChild(el("button", {
    class: "btn sm", type: "button",
    onclick: async () => {
      const t = await promptModal("What are they doing this round?", { title: cb.name, value: cb.declaration || "" });
      if (t !== null) mutate(host, s => { const x = s.combatants.find(y => y.id === cb.id); if (x) x.declaration = t; });
    }
  }, "Declare"));

  row.appendChild(el("button", {
    class: "btn sm", type: "button",
    onclick: () => openCombatantDamage(cb, host)
  }, "Damage"));

  // A combatant whose dossier has been deleted is detached by the store, so this only ever
  // holds a dossier that still exists — and if one vanishes another way, the button says so
  // rather than doing nothing when tapped (A19).
  if (cb.characterId) {
    row.appendChild(el("button", {
      class: "btn sm primary", type: "button",
      onclick: () => {
        const ch = Store.getCharacter(cb.characterId);
        if (ch) import("./roller.js").then(m => m.openWeaponPicker(ch));
        else showToast(`${cb.name}'s dossier is no longer on this device`, "err");
      }
    }, "Attack"));
  } else {
    // Attacking *this* one: the tracker knows who they are and how fast, so the attack
    // opens on them rather than making the player pick a target it could have named (A13).
    const me = Store.activeCharacter();
    if (me) {
      row.appendChild(el("button", {
        class: "btn sm primary", type: "button",
        onclick: () => import("./roller.js").then(m => m.openWeaponPicker(me, { targetId: cb.id }))
      }, "Attack this"));
    }
  }

  row.appendChild(el("button", {
    class: "btn sm ghost", type: "button",
    onclick: () => mutate(host, s => { const x = s.combatants.find(y => y.id === cb.id); if (x) x.acted = !x.acted; })
  }, cb.acted ? "Un-act" : "Acted"));

  row.appendChild(el("button", {
    class: "btn-x btn sm ghost", "aria-label": "Remove", type: "button",
    onclick: () => mutate(host, s => { s.combatants = s.combatants.filter(y => y.id !== cb.id); })
  }, "✕"));

  card.appendChild(row);

  if (wound.painDF) {
    card.appendChild(el("p", { class: "small muted", style: "margin-top:6px", text:
      `Pain Resistance: Difficulty Factor ${wound.painDF} Willpower each round in Declaration, or no action.` }));
  }
  if (cb.stunRounds > 0) {
    card.appendChild(el("p", { class: "small", style: "margin-top:6px", text: `Stunned for ${cb.stunRounds} more round(s).` }));
  }
  return card;
}

function mutate(host, fn) {
  const s = Store.combatState();
  fn(s);
  Store.saveCombat(s);
  renderCombat(host);
}

function startCombat(host) {
  const s = { active: true, round: 1, phase: "declaration", combatants: [] };
  const c = Store.activeCharacter();
  if (c) {
    const dv = derived(c);
    s.combatants.push({
      id: uid("cb"), name: c.identity.name || "You", speed: dv.speed,
      tiebreak: d100(), wound: c.state.wound, characterId: c.id, acted: false, stunRounds: 0
    });
  }
  Store.saveCombat(s);
  // Without a dossier the round opens with nobody in it, which reads as a broken screen
  // rather than an empty one (N5).
  if (!c) showToast("No dossier open, so nobody is in the round yet — use + Add", "err");
  renderCombat(host);
}

function advancePhase(host) {
  const s = Store.combatState();
  if (s.phase === "declaration") {
    s.phase = "action";
  } else {
    s.phase = "declaration";
    s.round += 1;
    for (const cb of s.combatants) {
      cb.acted = false;
      cb.declaration = "";
      if (cb.stunRounds > 0) cb.stunRounds -= 1;
    }
  }
  Store.saveCombat(s);
  renderCombat(host);
}

async function openAddCombatant(host) {
  // A table on one device has several agents, and each belongs in the fight: the dossiers on
  // this device not yet in it (found by the play bots — + Add could seat NPCs but no player).
  const inFight = new Set((Store.combatState().combatants || []).map(cb => cb.characterId).filter(Boolean));
  const party = Store.allCharacters().filter(ch => !inFight.has(ch.id));
  const kind = await chooseModal("Add to the encounter", [
    party.length ? { key: "party", label: "Party member", desc: "An agent on this device: " + party.map(ch => ch.identity.name || "Unnamed").join(", ") + "." } : null,
    { key: "npc", label: "Generated NPC", desc: "Roll a stereotype from the book's tables." },
    { key: "osiris", label: "OSIRIS antagonist", desc: "One of the seven named villains." },
    { key: "animal", label: "Animal", desc: "Guard dog, shark, alligator, horse or piranha." },
    { key: "manual", label: "Manual entry", desc: "Just a name and a Speed." }
  ].filter(Boolean));
  if (!kind) return;

  if (kind === "party") {
    const id = await chooseModal("Party member", party.map(ch => ({
      key: ch.id, label: ch.identity.name || "Unnamed", right: "Speed " + derived(ch).speed,
      desc: R.woundLevel(ch.state.wound).name
    })));
    const ch = id && Store.getCharacter(id);
    if (!ch) return;
    addCombatant(host, { name: ch.identity.name || "Agent", speed: derived(ch).speed, characterId: ch.id, wound: ch.state.wound || "none" });
    return;
  }

  if (kind === "manual") {
    const name = await promptModal("Name", { title: "Add combatant" });
    if (!name) return;
    const speed = parseInt(await promptModal("Speed (0-3)", { title: name, type: "number", value: "2" }), 10);
    addCombatant(host, { name, speed: clamp(Number.isFinite(speed) ? speed : 2, 0, 3) });
    return;
  }

  if (kind === "animal") {
    const key = await chooseModal("Animal", ANIMALS.map(a => ({
      key: a.key, label: a.name,
      right: a.hthDamage ? "DR " + a.hthDamage : "",
      desc: (a.notes && a.notes[0]) || ""
    })));
    if (!key) return;
    const a = ANIMALS.find(x => x.key === key);
    addCombatant(host, { name: a.name, speed: a.speed ?? 0, npc: a });
    return;
  }

  if (kind === "osiris") {
    const key = await chooseModal("OSIRIS", OSIRIS_NPCS.map(n => ({
      key: n.key, label: n.name, right: n.rankLabel, desc: n.title
    })));
    if (!key) return;
    const n = OSIRIS_NPCS.find(x => x.key === key);
    addCombatant(host, { name: n.name, speed: n.speed, npc: n });
    return;
  }

  const stype = await chooseModal("Stereotype", NPC_STEREOTYPES
    .filter(s => NPC_CHARACTERISTIC_TABLES[s.usesTable || s.key])
    .map(s => ({ key: s.key, label: s.name, desc: s.desc })));
  if (!stype) return;
  const rank = await chooseModal("Rank", D.RANKS.map(r => ({ key: r.key, label: r.npcName, desc: r.name + " equivalent" })));
  if (!rank) return;
  const npc = generateNPC(stype, rank);
  addCombatant(host, { name: npc.name, speed: npc.speed, npc });
  showNPC(npc);
}

function addCombatant(host, opts) {
  mutate(host, s => {
    s.combatants.push({
      id: uid("cb"), name: opts.name, speed: opts.speed ?? 0, tiebreak: d100(),
      wound: opts.wound || "none", acted: false, stunRounds: 0, npc: opts.npc || null,
      characterId: opts.characterId || null
    });
  });
}

/**
 * Put an NPC into the encounter from another screen, starting one if none is running.
 * The Solo screen's briefing generates a full stat block; without this it could only be read,
 * and a stat block you cannot send anywhere is one you retype into the tracker by hand.
 */
export function addNpcToEncounter(npc) {
  const s = Store.combatState();
  if (!s.active) {
    s.active = true;
    s.round = 1;
    s.phase = "declaration";
    s.combatants = [];
    const c = Store.activeCharacter();
    if (c) {
      s.combatants.push({
        id: uid("cb"), name: c.identity.name || "Operative", speed: derived(c).speed,
        tiebreak: d100(), wound: c.state.wound || "none", acted: false, stunRounds: 0,
        npc: null, characterId: c.id
      });
    }
  }
  s.combatants.push({
    id: uid("cb"), name: npc.name, speed: npc.speed ?? 0, tiebreak: d100(),
    wound: "none", acted: false, stunRounds: 0, npc, characterId: null
  });
  Store.saveCombat(s);
  return s;
}

async function openCombatantDamage(cb, host) {
  const key = await chooseModal(`Wound ${cb.name}`, D.WOUND_LEVELS.filter(w => w.key !== "none")
    .map(w => ({ key: w.key, label: w.name, desc: w.desc || "" })),
    { intro: "Wounds are additive — this is combined with any wound already carried." });
  if (!key) return;

  const after = R.accumulateWound(cb.wound || "none", key);
  mutate(host, s => {
    const x = s.combatants.find(y => y.id === cb.id);
    if (!x) return;
    x.wound = after;
    if (key === "stun") x.stunRounds = R.stunRounds(d100());
  });

  if (cb.characterId) {
    const ch = Store.getCharacter(cb.characterId);
    if (ch && ch.id === Store.activeId()) {
      await applyDamageToCharacter(ch, key);
      renderResourceHeader();
    }
  } else {
    showToast(`${cb.name}: ${R.woundLevel(after).name}`);
  }
}

/* ---------------------------------------------------------------- NPC generation */

export function generateNPC(stereotypeKey, rankKey) {
  const stype = NPC_STEREOTYPES.find(s => s.key === stereotypeKey) || NPC_STEREOTYPES[0];
  // A Contact is built on another stereotype's tables (the Covert Operative's), which is what
  // `usesTable` records; without it a Contact fell through to the Civilian tables.
  const tableKey = stype.usesTable || stype.key;
  const table = NPC_CHARACTERISTIC_TABLES[tableKey] || NPC_CHARACTERISTIC_TABLES.civilian;
  const skillTable = NPC_SKILL_TABLES[tableKey] || NPC_SKILL_TABLES.civilian;

  const idx = d10() - 1;
  const skillIdx = d10() - 1;
  const rankRow = R.RANK_BY_KEY[rankKey] || R.RANK_BY_KEY.agent;

  let mod = 0;
  if (rankKey === "rookie" && stype.rookieMod !== null && stype.rookieMod !== undefined) mod = stype.rookieMod;
  if (rankKey === "special" && stype.villainMod) mod = stype.villainMod;

  const attrs = {};
  for (const k of ["str", "dex", "wil", "per", "int"]) {
    attrs[k] = clamp((table[idx][k] || 5) + mod, 1, 15);
  }

  const skills = {};
  for (const [k, v] of Object.entries(skillTable[skillIdx])) {
    skills[k] = Math.max(1, v + mod);
  }

  // Hero or Villain Points: a Punk's 1d10-4 can come out at nothing, never below it.
  const pts = NPC_POINTS[rankKey] || NPC_POINTS.agent;
  const pointsRoll = d10();
  const points = Math.max(0, pts.base + pointsRoll + pts.offset);

  const repRow = NPC_REPUTATION[rankKey] || NPC_REPUTATION.agent;
  let rep = repRow.base + repRow.offset;
  const repRolls = [];
  for (let i = 0; i < repRow.dice; i++) { const r = die(repRow.sides); repRolls.push(r); rep += r; }

  const speed = R.speedValue(attrs.per, attrs.dex);
  const name = `${rankRow.npcName} ${stype.name}`;

  const baseChances = {};
  for (const [k, rank] of Object.entries(skills)) {
    baseChances[k] = R.baseChance(k, attrs, rank, skills.charisma || 0);
  }

  return {
    generated: true,
    name, stereotype: stype.name, stereotypeKey: stype.key, rank: rankKey, rankLabel: rankRow.npcName,
    // The dice behind the block, so it can be checked against the tables it came from.
    rolls: { row: idx + 1, skills: skillIdx + 1, points: pointsRoll, reputation: repRolls },
    attrs, skills, baseChances, points, reputation: Math.max(0, rep),
    speed, hthDamage: R.hthDamageRank(attrs.str),
    interaction: {
      reaction: 0, persuasion: 0, seduction: 0, interrogation: 0, torture: 0
    }
  };
}

/**
 * One Weakness off the book's list, at random. Lives here rather than in the Mythic layer
 * because the list is Classified's: the solo screen reaches it by dynamic import, the same
 * way it reaches the NPC generator (ruling S15).
 */
export function rollWeakness(exclude = []) {
  const taken = new Set(exclude.map(String));
  const pool = D.WEAKNESSES.filter(w => !taken.has(w.name) && !taken.has(w.key));
  const list = pool.length ? pool : D.WEAKNESSES;
  return pick(list);
}

export function showNPC(npc) {
  const body = el("div", {});
  if (npc.generated && npc.rolls) {
    const a0 = npc.attrs || {};
    Object.assign(body.dataset, { bot: "npc", botStereotype: npc.stereotypeKey || "", botRank: npc.rank || "",
      botRow: String(npc.rolls.row), botAttrs: ["str", "dex", "wil", "per", "int"].map(k => a0[k]).join(","),
      botPoints: String(npc.points), botPointsroll: String(npc.rolls.points),
      botRep: String(npc.reputation), botReprolls: (npc.rolls.reputation || []).join(","), botSpeed: String(npc.speed) });
  }

  if (npc.title) body.appendChild(el("p", { class: "small muted", text: npc.title }));
  if (npc.description) body.appendChild(el("p", { text: npc.description }));

  const attrs = npc.attrs || { str: npc.str, dex: npc.dex, wil: npc.wil, per: npc.per, int: npc.int };
  const grid = el("div", { class: "grid grid-3" });
  for (const ch of D.CHARACTERISTICS) {
    grid.appendChild(el("div", { class: "stat-box" },
      el("div", { class: "k", text: ch.abbr }),
      el("div", { class: "v", text: String(attrs[ch.key] ?? "—") })));
  }
  body.appendChild(grid);

  body.appendChild(el("div", { class: "grid grid-3", style: "margin-top:10px" },
    el("div", { class: "stat-box" }, el("div", { class: "k", text: "Speed" }), el("div", { class: "v", text: String(npc.speed ?? "—") })),
    el("div", { class: "stat-box" }, el("div", { class: "k", text: "H-to-H" }), el("div", { class: "v", text: npc.hthDamage || "—" })),
    el("div", { class: "stat-box" }, el("div", { class: "k", text: npc.rankLabel === "Villain" || npc.rank === "special" ? "Villain Pts" : "Points" }),
      el("div", { class: "v", text: String(npc.points ?? "—") }))
  ));

  if (npc.reputation !== undefined) {
    body.appendChild(el("p", { class: "small muted", style: "margin-top:8px", text: `Reputation ${npc.reputation}` }));
  }

  const skills = npc.skills || {};
  const keys = Object.keys(skills);
  if (keys.length) {
    const card = el("div", { class: "card flush", style: "margin-top:12px" });
    for (const k of keys.sort()) {
      const v = skills[k];
      const rank = typeof v === "object" ? (v.ability ? "Ability" : v.r) : v;
      const base = typeof v === "object" ? (v.ability ? 20 : v.b) : (npc.baseChances ? npc.baseChances[k] : null);
      card.appendChild(el("div", { class: "card-row" },
        el("span", { class: "grow", text: R.skillName(k) }),
        el("span", { class: "small muted", text: typeof rank === "number" ? "rank " + rank : String(rank) }),
        el("span", { class: "mono", text: base !== null && base !== undefined ? String(base) : "—" })));
    }
    body.appendChild(card);
  }

  if (npc.interaction) {
    const i = npc.interaction;
    body.appendChild(el("p", { class: "small muted", style: "margin-top:10px", text:
      `Interaction modifiers — Reaction ${signed(i.reaction)}, Persuasion ${signed(i.persuasion)}, Seduction ${signed(i.seduction)}, Interrogation ${signed(i.interrogation)}, Torture ${signed(i.torture)}. These apply when a player character uses that skill on them.` }));
  }
  if (npc.weaknesses && npc.weaknesses.length) {
    body.appendChild(el("p", { class: "small", text: "Weaknesses: " + npc.weaknesses.join(", ") }));
  }
  if (npc.idiosyncrasies) body.appendChild(el("p", { class: "small", text: "Idiosyncrasies: " + npc.idiosyncrasies }));
  if (npc.foe && npc.foe.length) body.appendChild(el("p", { class: "small muted", text: "Fields of Experience: " + npc.foe.join(", ") }));
  if (npc.background) body.appendChild(el("p", { class: "small muted", style: "margin-top:10px", text: npc.background }));
  if (npc.notes) for (const n of npc.notes) body.appendChild(el("p", { class: "small muted", text: n }));

  modal({ title: npc.name, body, actions: [{ label: "Close", kind: "primary" }] });
}

/* ---------------------------------------------------------------- progress tasks */

export function renderTasks(host) {
  const list = Store.tasks();
  const sec = el("div", { class: "section" },
    el("div", { class: "section-head" },
      el("div", { class: "section-title", text: "Progress tasks" }),
      el("button", { class: "btn sm", type: "button", onclick: () => openNewTask(host) }, "+ New")));

  sec.appendChild(el("p", { class: "small muted explain", text:
    "One tracker for every multi-roll effort in the game: healing over weeks, a long interrogation, data scrubbing, an extended chase, or a mission timetable." }));

  if (!list.length) {
    sec.appendChild(el("div", { class: "empty is-small" }, art("stopwatch"), el("p", { class: "muted", text: "No tasks running." })));
  }

  for (const t of list) {
    const card = el("div", { class: "card" });
    card.appendChild(el("div", { class: "row" },
      el("div", { class: "grow" },
        el("div", { style: "font-weight:600", text: t.name }),
        el("div", { class: "small muted", text: `${t.progress} / ${t.requirement}${t.unit ? " " + t.unit : ""}` })),
      el("button", { class: "btn-x btn sm ghost", "aria-label": "Remove", type: "button", onclick: () => { Store.deleteTask(t.id); rerender(); } }, "✕")
    ));

    const track = el("div", { class: "progress-track" });
    for (let i = 0; i < Math.min(t.requirement, 40); i++) {
      track.appendChild(el("button", {
        class: "progress-pip" + (i < t.progress ? " on" : ""), type: "button",
        "aria-label": `Set progress to ${i + 1}`,
        onclick: () => { t.progress = i + 1 === t.progress ? i : i + 1; Store.saveTask(t); rerender(); }
      }));
    }
    card.appendChild(track);

    if (t.note) card.appendChild(el("p", { class: "small muted", text: t.note }));
    if (t.progress >= t.requirement) card.appendChild(el("div", { class: "banner ok", text: "Complete." }));
    sec.appendChild(card);
  }

  host.appendChild(sec);
}


async function openNewTask(host) {
  const name = await promptModal("What is being tracked?", { title: "New progress task" });
  if (!name) return;
  const req = parseInt(await promptModal("How many steps to completion?", { title: name, type: "number", value: "6" }), 10);
  const note = await promptModal("Note (optional)", { title: name, value: "" });
  Store.saveTask({ id: uid("task"), name, requirement: clamp(Number.isFinite(req) ? req : 6, 1, 40), progress: 0, note: note || "" });
  rerender();
}

/* ---------------------------------------------------------------- lifecycle */

export function renderLifecycle(host, screenHost = host) {
  const sec = el("div", { class: "section" },
    el("div", { class: "section-title", text: "Mission lifecycle" }));
  sec.appendChild(el("p", { class: "small muted explain", text:
    "The app owns these boundaries. Each fires its whole bundle at once, shows you exactly what changed, and can be undone in one step." }));

  const row = el("div", { class: "btn-row", style: "margin-top:10px" });
  for (const ev of D.LIFECYCLE_EVENTS) {
    row.appendChild(el("button", { class: "btn", type: "button", onclick: () => runLifecycle(ev.key, screenHost) }, ev.name));
  }
  sec.appendChild(row);

  const undo = Store.peekUndo();
  if (undo) {
    sec.appendChild(el("div", { class: "banner", style: "margin-top:10px" },
      el("div", { class: "small", text: `Last boundary fired ${fmtDate(undo.ts)}.` }),
      el("button", { class: "btn sm", type: "button", style: "margin-top:6px", onclick: () => {
        if (Store.applyUndo()) { showToast("Reverted", "ok"); renderResourceHeader(); rerender(); }
      } }, "Undo it")));
  }

  host.appendChild(sec);
}

export async function runLifecycle(key, host) {
  const ev = D.LIFECYCLE_EVENTS.find(e => e.key === key);
  if (!ev) return;

  const c = Store.activeCharacter();

  // Every one of these bundles writes to a dossier. With none open, End Session used to
  // report cleared exhaustion that never happened and End Mission a completion with no
  // changes at all — a dialog that lies is worse than a locked button (N5).
  if (!c) {
    modal({
      title: ev.name,
      body: el("div", {},
        el("p", { class: "small", text: `${ev.name} works on the open dossier — it clears conditions, pays experience and moves the mission count on. There is no dossier open, so there is nothing for it to change.` }),
        el("p", { class: "small muted", text: "Open or create an operative first." })),
      actions: [
        { label: "Close", kind: "ghost" },
        { label: "Create a character", kind: "primary", onClick: () => import("./router.js").then(m => m.navigate("create")) }
      ]
    });
    return;
  }

  const preview = el("div", {});
  preview.appendChild(el("p", { class: "small muted", text: "This will:" }));
  for (const line of ev.effects) preview.appendChild(el("div", { class: "small", text: "• " + line }));

  let outcome = "success";
  let roleplay = 0;
  if (key === "mission" && c) {
    preview.appendChild(el("div", { class: "field-label", style: "margin-top:14px", text: "Mission outcome" }));
    const wrap = el("div", { class: "chip-wrap" });
    for (const o of ["success", "partial", "failure"]) {
      const mod = D.XP_MODIFIERS.find(m => m.key === o);
      wrap.appendChild(el("button", {
        class: "chip" + (outcome === o ? " on" : ""), type: "button",
        onclick: e => {
          outcome = o;
          for (const b of wrap.children) b.classList.remove("on");
          e.currentTarget.classList.add("on");
          updateXP();
        }
      }, `${o[0].toUpperCase() + o.slice(1)} ${signed(mod.value)}`));
    }
    preview.appendChild(wrap);

    preview.appendChild(el("label", { class: "field", style: "margin-top:12px" },
      el("span", { text: "Role-playing award (-250 to +750)" }),
      el("input", { type: "number", value: "0", min: -250, max: 750,
        oninput: e => { roleplay = parseInt(e.target.value, 10) || 0; updateXP(); } })));

    const xpLine = el("div", { class: "banner ok" });
    preview.appendChild(xpLine);
    function updateXP() {
      const xp = R.missionXP({ rank: c.identity.rank, outcome, roleplay });
      clear(xpLine);
      xpLine.appendChild(el("b", { text: `Experience: ${xp}` }));
      xpLine.appendChild(el("div", { class: "small", text:
        `500 base ${signed(R.RANK_BY_KEY[c.identity.rank].xpModifier)} rank ${signed(D.XP_MODIFIERS.find(m => m.key === outcome).value)} outcome ${signed(roleplay)} role-play` }));
    }
    updateXP();
  }

  const ok = await confirmModal(preview, { title: ev.name, okLabel: ev.name });
  if (!ok) return;

  Store.pushUndo(Store.snapshot());
  const changes = [];

  if (key === "scene") {
    Store.updateActive(x => {
      x.state.scenesFlags = {};
      x.state.combat = { aiming: false, cover: "none", posture: "standing", defensiveMove: false, ammo: x.state.combat.ammo || {} };
    });
    changes.push("Per-scene flags cleared: aim, cover, posture, defensive movement.");
    const s = Store.combatState();
    if (s.active) {
      for (const cb of s.combatants) { cb.acted = false; cb.declaration = ""; }
      Store.saveCombat(s);
      changes.push("Combatant declarations and acted flags reset.");
    }
  }

  if (key === "session") {
    Store.updateActive(x => {
      x.state.exhausted = false;
      x.state.restFlags = {};
      x.state.firstAidUsed = false;
    });
    changes.push("Exhaustion cleared and First Aid made available again for new wounds.");
    changes.push(`Rest reminders: ${D.EXHAUSTION_REST.carry} after carrying, ${D.EXHAUSTION_REST.runSwim} after running or swimming, ${D.EXHAUSTION_REST.stamina} for stamina.`);
  }

  if (key === "mission" && c) {
    const xp = R.missionXP({ rank: c.identity.rank, outcome, roleplay });
    Store.updateActive(x => {
      x.xp.total = (x.xp.total || 0) + xp;
      x.xp.log.push({ ts: Date.now(), amount: xp, outcome, roleplay });
      x.missions = (x.missions || 0) + 1;
      x.reputation = (x.reputation || 0) + 3;
      if (outcome === "success") x.state.heroPoints = (x.state.heroPoints || 0) + D.HERO_POINT_RULES.missionSuccessAward;
      x.advancedThisMission = { skills: [], attributes: [] };
      x.state.exhausted = false;
      x.state.firstAidUsed = false;
    });
    changes.push(`${xp} experience awarded.`);
    changes.push("Reputation +3 for completing the mission.");
    if (outcome === "success") changes.push("+1 Hero Point for a successful mission.");
    changes.push("Advancement unlocked: each Skill and Characteristic may rise by one.");
    changes.push("Equipment requisitioned with experience should be returned.");
  }

  // End Mission unlocks the advancement gate and pays the experience, so the screen where
  // that is spent is one tap away rather than a tab the player has to remember (A14).
  const actions = [{ label: "OK", kind: "primary" }];
  if (key === "mission" && c) {
    actions.unshift({
      label: "Spend experience", kind: "ghost",
      onClick: () => import("./router.js").then(m => m.navigate("advance"))
    });
  }

  modal({
    title: ev.name + " complete",
    body: el("div", {}, ...changes.map(t => el("p", { class: "small", text: "• " + t })),
      el("p", { class: "small muted", style: "margin-top:10px", text: "Use Undo on the combat screen to revert this in one step." })),
    actions
  });

  renderResourceHeader();
  if (host) renderCombat(host);
}
