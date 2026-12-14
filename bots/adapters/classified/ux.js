"use strict";
/* The UX bots' block (play-bots 1.7.0, §6.2): tasks a first-time player does, by the words on the
 * screen, with budgets. The newbie plays each three times on one device (the learning curve), so a
 * task skips what only happens once — the recruitment — by looking at what is on screen (u.sees),
 * and goes back to the screen it needs when the app reopens on the Mission. */

/** First launch: recruit the published Special Agent and play alone. Later: already done. */
async function recruited(u) {
  // On a slow network the first screen draws late: wait for it, as a person would.
  for (let i = 0; i < 40; i++) {
    if (await u.sees("Recruit Aidan")) break;
    if (await u.sees("Brief me") || await u.sees("What do you do?") || await u.sees("Start scene")) return;
    await u.wait(250);
  }
  if (!(await u.sees("Recruit Aidan"))) return;
  await u.tap("Recruit Aidan");
  await u.tap("Next");
  await u.tap("Alone");
}

/** Get a scene running: Brief me → Start scene 1 → Test the scene → the locked chain → Play. */
async function inScene(u) {
  await recruited(u);
  // On a slow network the Mission draws late: wait for its button, as a person would.
  for (let i = 0; i < 40; i++) {
    if (await u.sees("What do you do?") || await u.sees("Brief me") || await u.sees("Start scene")) break;
    await u.wait(250);
  }
  if (!(await u.sees("What do you do?")) && !(await u.sees("Brief me")) && !(await u.sees("Start scene"))) await u.tap("Mission");
  if (await u.sees("Brief me")) { await u.tap("Brief me"); await u.wait(500); }
  if (await u.sees("Start scene")) { await u.tap("Start scene"); await u.wait(400); }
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
    { id: "check", goal: "Make a Perception check and read how well you did", budget: { taps: 12, seconds: 40 },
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
    { id: "ask-fate", goal: "Ask the oracle a yes-or-no question about the story", budget: { taps: 16, seconds: 80 },
      async run(u) {
        await inScene(u);
        await u.tap("What do you do?");
        await u.tap("Ask the oracle");
        await u.type("[data-bot=fate-question]", "Is the door locked?");
        await u.tap("Ask", { result: true });
        await u.expect("[data-bot=fate-result]", "Fate answers yes or no");
        await u.tap("What happens?");
        await u.type("[data-bot=beat-box]", "The lock is old; I pick it.");
        await u.tap("Write it");
        await u.expect("The lock is old", "Your words lead the card");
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
  accept: [
    { kind: "a11y", screen: ".", why: "meta-viewport: zoom is off on purpose so the installed app behaves like an app (CLAUDE.md §4 No zoom); system text size still applies" },
    { kind: "no-primary", screen: "^home", why: "the recruitment is a rail of five equal agents to swipe (U3); no agent is the default" },
    { kind: "no-primary", screen: "^rules|Try something|^sheet$", why: "a library, a skill picker and a dossier are lists of equals; the sheet's one primary is the docked Roll" },
    { kind: "choice-overload", screen: "^rules|Try something|Make a move|What do you do|^sheet$", why: "the eight verbs and the move picker were decided as pictures (U5, U7, six common moves then More); the library and skill list are reference lists" },
    { kind: "jargon", why: "DF and d100 are the rulebook's own words, printed beside the full name and defined in the glossary" },
    { kind: "small-target", screen: "check", why: "the Difficulty Factor ladder's buttons are 30×34, above WCAG 2.5.8's 24px minimum; the − / + stepper above it is full size" },
    { kind: "out-of-thumb", why: "the one control at the top is the keyboard's Skip to content link, which is where it belongs" },
    { kind: "reading-level", screen: "Wounds and Pain|rules", why: "the rules library is the rulebook's own procedures, paraphrased; the Glossary is the plain-words layer" },
  ],
};
