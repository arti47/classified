/* UI checks (npx play-bots ui): every main screen, opened through the screen, as approved pictures,
   odd screens, longer text and consistency. setup() recruits Aidan Hunter once for solo play; its
   saved data is loaded before every screen (the first-run screens skip it). */
const { press, closeAll, recruit, sheetRoll, intoScene: playScene, askFate } = require("./rulebook").helpers;
// The pictures need the same scene every run: the scene test is set to 7, over Chaos Factor 5,
// so the expected scene plays and no Random Event rolls words the screenshots would differ on.
const intoScene = (u) => playScene(u, { testRoll: 7 });

const OWNER = { sheet: "sheet", gear: "sheet", advance: "sheet", create: "sheet", mission: "mission", solo: "mission", combat: "mission",
  files: "files", rules: "files", play: "files", log: "files", settings: "files", gm: "gm" };
const LABEL = { rules: "Rules", play: "Training", log: "Roll log", settings: "Settings" };

/** Go to a screen as a person would: its place in the bottom bar, then its tab on the strip. */
async function go(u, route) {
  await closeAll(u);
  if (!(await u.has("nav", { route }))) { await u.tap("nav", { where: { route: OWNER[route] || route } }); await u.wait(250); }
  if (await u.has("nav", { route })) await u.tap("nav", { where: { route } });
  else if (LABEL[route]) await press(u, LABEL[route]);
  await u.wait(350);
}

const screen = (name, open, extra = {}) => ({ name, open, ...extra });

module.exports = {
  setup: recruit,
  // The paper grain makes PNGs heavy and identical JPEGs compare just as well.
  format: "jpeg",
  screens: [
    screen("First run · choose your agent", async () => {}, { storage: false }),
    screen("First run · make it yours", async (u) => { await u.tap("recruit", { where: { name: "Aidan Hunter" } }); await u.wait(300); }, { storage: false }),
    screen("Mission · no mission yet", (u) => go(u, "mission")),
    screen("Mission · briefing", async (u) => { await go(u, "mission"); await u.tap("mission-go"); await u.wait(400); await u.tap("mission-go"); await u.wait(700); }),
    screen("Mission · a scene in play", async (u) => { await intoScene(u); await go(u, "mission"); }),
    screen("Mission · the eight verbs", async (u) => { await intoScene(u); await go(u, "mission"); await u.tap("mission-go"); await u.wait(300); }),
    screen("Mission · Fate dial", async (u) => { await intoScene(u); await go(u, "mission"); await u.tap("mission-go"); await u.wait(200); await press(u, "Ask the oracle"); }),
    screen("Mission · Fate answer", async (u) => {
      await intoScene(u); await go(u, "mission"); await u.tap("mission-go"); await u.wait(200); await press(u, "Ask the oracle");
      await u.type("fate-question", "Is the courier already here?"); await u.type("fate-odds", "4"); await u.dice([[100, 30]]); await u.tap("fate-ask"); await u.wait(600);
    }),
    screen("Case board · Scene", async (u) => { await intoScene(u); await go(u, "solo"); await press(u, "Scene", { exact: true }); }),
    screen("Case board · Oracle", async (u) => { await intoScene(u); await go(u, "solo"); await press(u, "Oracle", { exact: true }); }),
    screen("Case board · Board", async (u) => { await intoScene(u); await go(u, "solo"); await press(u, "Board", { exact: true }); }),
    screen("Case board · Journal", async (u) => { await intoScene(u); await askFate(u, "4"); await go(u, "solo"); await press(u, "Journal", { exact: true }); }),
    screen("Dossier", (u) => go(u, "sheet")),
    screen("Dossier · wound panel", async (u) => { await go(u, "sheet"); await press(u, "open the wound panel"); }),
    screen("Gear · Carried", (u) => go(u, "gear")),
    screen("Gear · Armoury", async (u) => { await go(u, "gear"); await press(u, "Armoury"); }),
    screen("Gear · Garage", async (u) => { await go(u, "gear"); await press(u, "Garage"); }),
    screen("Advance", (u) => go(u, "advance")),
    screen("Dossiers", (u) => go(u, "create")),
    screen("Creation wizard · rank", async (u) => { await go(u, "create"); await press(u, "Agent: 600"); }),
    screen("Roll · choose a move", async (u) => { await go(u, "sheet"); await press(u, "Roll", { exact: true }); }),
    screen("Roll · before the dice", async (u) => {
      await go(u, "sheet"); await press(u, "Roll", { exact: true }); await u.tap("tile", { where: { key: "skill" } }); await u.wait(250);
      await u.tap("tile", { where: { key: "attr:per" } }); await u.wait(300);
    }),
    screen("Roll · the result", async (u) => {
      await go(u, "sheet"); await press(u, "Roll", { exact: true }); await u.tap("tile", { where: { key: "skill" } }); await u.wait(250);
      await u.tap("tile", { where: { key: "attr:per" } }); await u.wait(300); await u.dice([[100, 12]]); await u.tap("roll-go"); await u.wait(900);
    }),
    screen("Attack · a fight roll", async (u) => {
      await go(u, "sheet"); await press(u, "Attack", { exact: true }); await u.tap("option", { where: { key: "waltherp99" } }); await u.wait(300);
    }),
    screen("Combat · no fight", (u) => go(u, "combat")),
    screen("Combat · an encounter", async (u) => {
      await go(u, "combat"); await u.tap("encounter-start"); await u.wait(300);
      await u.tap("encounter-add"); await u.wait(200); await press(u, "OSIRIS antagonist"); await press(u, "Losang Tenzin"); await closeAll(u);
    }),
    screen("Files", (u) => go(u, "files")),
    screen("Rules library", (u) => go(u, "rules")),
    screen("Rules · a topic", async (u) => { await go(u, "rules"); await press(u, "Wounds"); }),
    screen("Glossary", async (u) => { await go(u, "rules"); await press(u, "Glossary"); }),
    screen("Training", (u) => go(u, "play")),
    screen("Roll log", async (u) => { await sheetRoll(u, "Perception 14"); await go(u, "log"); }),
    screen("Settings", (u) => go(u, "settings")),
  ],
  accept: [
    { kind: "overlap", screen: "^(Roll|Attack|Dossier · wound panel|Mission · briefing|Mission · Fate|Glossary|Rules · a topic)",
      why: "a dialog's body scrolls under its sticky action bar on a short screen; the controls underneath are reached by scrolling (§4 bottom-sheet modals)" },
  ],
};
