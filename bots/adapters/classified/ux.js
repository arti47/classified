"use strict";
/* The UX bots' block (play-bots 1.7.0, §6.2): tasks a first-time player does, by the words on the
 * screen, with budgets. The newbie plays each three times on one device (the learning curve), so a
 * task skips what only happens once — the recruitment — by looking at what is on screen (u.sees),
 * and goes back to the screen it needs when the app reopens on the Mission. */

/** First launch: recruit the published Special Agent and play alone. Later: already done. */
async function recruited(u) {
  if (!(await u.sees("Recruit Aidan"))) return;
  await u.tap("Recruit Aidan");
  await u.tap("Next");
  await u.tap("Alone");
}

/** Get a scene running: Brief me → Start scene 1 → Test the scene → the locked chain → Play. */
async function inScene(u) {
  await recruited(u);
  if (!(await u.sees("What do you do?")) && !(await u.sees("Brief me")) && !(await u.sees("Start scene"))) await u.tap("Mission");
  if (await u.sees("Brief me")) await u.tap("Brief me");
  if (await u.sees("Start scene")) await u.tap("Start scene");
  if (await u.sees("Test the scene")) {
    await u.type("[data-bot=scene-expect]", "I meet my contact at the café");
    await u.tap("Test the scene");
  }
  for (let i = 0; i < 4; i++) {
    if (await u.sees("Play scene")) { await u.tap("Play scene"); break; }
    if (await u.sees("Roll the adjustment")) { await u.tap("Roll the adjustment"); continue; }
    if (await u.sees("Roll the interrupt")) { await u.tap("Roll the interrupt"); continue; }
    break;
  }
}

module.exports = {
  tasks: [
    { id: "recruit", goal: "Pick a ready-made agent and get to your first mission", budget: { taps: 4, seconds: 25 },
      async run(u) {
        await recruited(u);
        await u.expect("[data-bot=mission-go]", "The mission screen with its one big button");
      } },
    { id: "first-scene", goal: "Get the first scene of the mission going", budget: { taps: 9, seconds: 50 },
      async run(u) {
        await inScene(u);
        await u.expect("What do you do?", "A scene in play offers what to do next");
      } },
    { id: "check", goal: "Make a Perception check and read how well you did", budget: { taps: 10, seconds: 40 },
      async run(u) {
        await recruited(u);
        await u.tap("Agent");
        await u.tap("Roll");
        await u.tap("A check");
        await u.tap("PER");
        await u.tap("Roll", { result: true });
        await u.expect("[data-bot=roll-result]", "The roll shows its Success Quality");
        await u.tap("Done");
      } },
    { id: "ask-fate", goal: "Ask the oracle a yes-or-no question about the story", budget: { taps: 14, seconds: 70 },
      async run(u) {
        await inScene(u);
        await u.tap("What do you do?");
        await u.tap("Ask the oracle");
        await u.type("[data-bot=fate-question]", "Is the door locked?");
        await u.tap("Ask", { result: true });
        await u.expect("[data-bot=fate-result]", "Fate answers yes or no");
        await u.tap("Done");
      } },
    { id: "read-rule", goal: "Look up how wounds work", budget: { taps: 7, seconds: 30 },
      async run(u) {
        await recruited(u);
        await u.tap("Files");
        await u.tap("Rules");
        await u.tap("Wounds and Pain");
        await u.expect("Pain Resistance", "The rule explains wounds");
      } },
  ],

  // The rulebook's own words (CLAUDE.md §3), and what the app must not call them instead.
  terms: [
    { use: "Difficulty Factor", not: ["difficulty class", "difficulty level"] },
    { use: "Success Quality", not: ["degree of success", "level of success"] },
    { use: "Base Chance", not: ["skill value", "skill score"] },
    { use: "Success Chance", not: ["hit chance"] },
    { use: "characteristic", not: ["ability score", "attribute"] },
    { use: "Hero Points", not: ["fate points", "luck points", "bennies"] },
    { use: "Creation Points", not: ["build points", "character points"] },
    { use: "Wound", not: ["hit points"] },
    { use: "Skill Rank", not: ["skill level"] },
    { use: "Chaos Factor", not: ["chaos level", "chaos rank"] },
  ],
  jargon: [
    { word: "DF", plain: "Difficulty Factor — higher is easier" },
    { word: "d100", plain: "a roll from 1 to 100" },
  ],
  result: "[data-bot=roll-result], [data-bot=fate-result]",
  dialog: ".modal",
  nav: "nav, #subNav",
  help: "[data-bot=help], .help-btn",
  accept: [],
};
