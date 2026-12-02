#!/usr/bin/env node
/* tour-page.cjs — builds the solo walkthrough page from the tour bot's record.
 *
 *   npx play-bots run --modes tour --sessions 1 && node bots/tour-page.cjs
 *   (or: npm run bots:tour)
 *
 * Reads bots/reports/tour/steps.json and the screenshots beside it, writes
 * bots/reports/tour/walkthrough.html, which loads the shots from shots/ by relative path, so the
 * folder opens as it is and publishes as a page plus its images. Every word on the page comes from
 * the tour's own record — the story, taps, dice, rule and referee verdict of each step. */
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "reports", "tour");
const data = JSON.parse(fs.readFileSync(path.join(DIR, "steps.json"), "utf8"));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const steps = data.steps.filter(x => x.kind === "step");
const sections = [];
for (const x of data.steps) {
  if (x.kind === "section") sections.push({ ...x, steps: [] });
  else if (sections.length) sections[sections.length - 1].steps.push(x);
}
const verdicts = steps.flatMap(s => s.verdicts || []);
const failed = verdicts.filter(v => !v.ok);
const fnUsed = data.functions.filter(f => f.used).length;
const ruleState = r => (r.refereed !== undefined ? r.refereed : r.status === "checked" && r.used) ? "ref" : r.status === "manual" ? "man" : r.used ? "use" : "not";
const RULE_LABEL = { ref: "Refereed", man: "Manual", use: "Used, not refereed", not: "Not reached" };
const ruleCount = k => data.rules.filter(r => ruleState(r) === k).length;
const when = new Date(data.when);
const dateText = when.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const tally = (items, cls) => items.map(i => `<i class="${cls(i)}" title="${esc(i.name || i.rule)}"></i>`).join("");

function stepCard(s) {
  const verdictChips = (s.verdicts || []).map(v =>
    `<span class="v ${v.ok ? "ok" : "bad"}">${v.ok ? "✓" : "✗"} ${esc(v.rule)}${v.message ? ` — ${esc(v.message)}` : ""}</span>`).join("");
  const hasDetail = (s.taps || []).length || (s.dice || []).length || s.rule || (s.verdicts || []).length || s.how;
  const detail = !hasDetail ? "" : `
      <details>
        <summary>Taps, dice and the rule${(s.verdicts || []).length ? ` · ${s.verdicts.length} referee check${s.verdicts.length > 1 ? "s" : ""}` : ""}</summary>
        <dl>
          ${s.how ? `<dt>How</dt><dd>${esc(s.how)}</dd>` : ""}
          ${(s.taps || []).length ? `<dt>Taps</dt><dd><ol class="taps">${s.taps.map(t => `<li>${esc(t)}</li>`).join("")}</ol></dd>` : ""}
          ${(s.dice || []).length ? `<dt>Dice</dt><dd>${[...new Set(s.dice)].map(d => `<code>${esc(d)}</code>`).join(" ")}</dd>` : ""}
          ${s.rule ? `<dt>Rule</dt><dd>${esc(s.rule)}${s.cite ? ` <cite>${esc(s.cite)}</cite>` : ""}</dd>` : ""}
          ${verdictChips ? `<dt>Referee</dt><dd class="vs">${verdictChips}</dd>` : ""}
        </dl>
      </details>`;
  return `
    <article class="step" id="step-${s.n}">
      <a class="shot" href="shots/${esc(s.shot)}"><img src="shots/${esc(s.shot)}" alt="The app at step ${s.n}: ${esc(s.title)}" loading="lazy" width="390" height="844"></a>
      <div class="txt">
        <div class="num">Step ${s.n}</div>
        <h3>${esc(s.title)}</h3>
        <p>${esc(s.story)}</p>${detail}
      </div>
    </article>`;
}

const html = `<title>Classified Solo Walkthrough</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Special+Elite&family=IBM+Plex+Sans:wght@400;600&family=IBM+Plex+Mono&display=swap" rel="stylesheet">
<style>
/* VOICE everyday: a case file a field agent hands back after a mission
   IDEA the app's own dossier — manila stock, typed labels, a red classification stamp
   PICTURE the coverage tally: every app function and every rule drawn as a cell, stamped
   COLOUR manila ground, ink, stamp red, a muted olive for "used, not refereed"; navy at night
   TYPE Special Elite display + IBM Plex Sans text, Plex Mono for dice
   LAYOUT title and figures over the full-width tally; steps as shot-left / story-right rows, stacked on a phone */
:root{color-scheme:light dark;--bg:light-dark(#efe3c2,#10151d);--card:light-dark(#f8f0da,#18202b);--ink:light-dark(#1d1a14,#e8e2d2);--muted:light-dark(#5a5243,#a9a290);--line:light-dark(#cdbb8e,#2c3644);--red:light-dark(#a8221b,#ef6a5f);--olive:light-dark(#7a7a3a,#b3b46a);--off:light-dark(#dccca2,#26303d)}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 "IBM Plex Sans",system-ui,sans-serif;overflow-x:clip;margin:0}
.band{padding-block:clamp(24px,4vw,56px);padding-left:max(5vw,16px,env(safe-area-inset-left,0px));padding-right:max(5vw,16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1180px;margin:0 auto}
h1,h2,h3,.num,.stamp,summary{font-family:"Special Elite","Courier New",monospace}
h1{font-size:clamp(34px,5vw,52px);line-height:1.05;letter-spacing:-.02em;margin:0 0 10px;font-weight:400}
h2{font-size:clamp(24px,3vw,32px);font-weight:400;margin:0 0 6px;line-height:1.15}
h3{font-size:20px;font-weight:400;margin:2px 0 6px;line-height:1.2}
.lede{max-width:68ch;margin:0 0 18px}
.head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:start}
.stamp{border:3px solid var(--red);color:var(--red);padding:6px 12px;transform:rotate(-4deg);font-size:18px;white-space:nowrap;margin-top:8px}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(9em,1fr));gap:12px;margin:18px 0}
.fig{background:var(--card);border:1px solid var(--line);padding:12px 14px}
.fig b{display:block;font:400 34px/1.1 "Special Elite",monospace;color:var(--red)}
.fig span{font-size:14px;color:var(--muted)}
.tally{background:var(--card);border:1px solid var(--line);padding:16px;display:grid;gap:14px}
.tally h4{margin:0 0 6px;font-size:15px;font-weight:600}
.cells{display:grid;grid-template-columns:repeat(auto-fill,minmax(18px,1fr));gap:4px}
.cells i{display:block;aspect-ratio:1;border:1px solid var(--line);background:var(--off)}
.cells i.ref,.cells i.fn{background:var(--red);border-color:var(--red)}
.cells i.man{background:var(--card);border:2px solid var(--red)}
.cells i.use{background:var(--olive);border-color:var(--olive)}
.key{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px;color:var(--muted);margin-top:6px}
.key i{display:inline-block;width:12px;height:12px;vertical-align:-1px;margin-right:5px;border:1px solid var(--line)}
.toc{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px;padding:0;list-style:none}
.toc a{display:inline-block;padding:6px 12px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-decoration:none;font-size:14px}
.toc a:hover,.toc a:focus-visible{border-color:var(--red);color:var(--red)}
section.sec{border-top:2px dashed var(--line)}
.intro{max-width:72ch;color:var(--muted);margin:0 0 20px}
.step{display:grid;grid-template-columns:200px minmax(0,1fr);gap:22px;padding:18px 0;border-bottom:1px solid var(--line)}
.step:last-child{border-bottom:0}
.shot img{display:block;width:100%;height:auto;border:1px solid var(--line);background:var(--card);box-shadow:3px 3px 0 var(--line)}
.num{color:var(--red);font-size:14px}
.txt p{margin:0 0 10px;max-width:68ch}
details{background:var(--card);border:1px solid var(--line);padding:8px 12px;max-width:80ch}
summary{cursor:pointer;font-size:14px;color:var(--muted)}
summary:hover{color:var(--red)}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 14px;margin:10px 0 4px;font-size:15px}
dt{color:var(--muted);font-weight:600}
dd{margin:0}
.taps{margin:0;padding-left:20px}
code{font:13px "IBM Plex Mono",monospace;background:var(--bg);border:1px solid var(--line);padding:1px 5px;display:inline-block;margin:0 2px 3px 0}
cite{color:var(--muted);font-style:normal;font-size:14px}
.vs{display:flex;flex-wrap:wrap;gap:6px}
.v{font-size:13px;padding:2px 8px;border:1px solid}
.v.ok{color:var(--ink);border-color:var(--olive)}
.v.bad{color:var(--red);border-color:var(--red);font-weight:600}
.cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(15em,1fr));gap:4px 20px;list-style:none;padding:0;margin:0 0 28px;font-size:15px}
.cols li::before{content:"☑ ";color:var(--red)}
.cols li.no::before{content:"☐ ";color:var(--muted)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:15px;background:var(--card)}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600}
td.st{min-width:9em}
.why{font-weight:400;color:var(--muted);font-size:13px}
.st.ref{color:var(--red);font-weight:600}
.st.use{color:var(--olive);font-weight:600}
.st.not{color:var(--muted)}
footer{color:var(--muted);font-size:14px}
@media(max-width:640px){.head{grid-template-columns:1fr}.stamp{justify-self:start}.step{grid-template-columns:110px minmax(0,1fr);gap:14px}dl{grid-template-columns:1fr}dt{margin-top:6px}table{font-size:13px}th,td{padding:6px 4px}.stack thead{display:none}.stack tr{display:grid;padding-block:8px;border-bottom:1px solid var(--line)}.stack td{border:0;padding:2px 4px}}
</style>

<header class="band"><div class="wrap">
  <div class="head">
    <div>
      <h1>Classified Solo Walkthrough</h1>
      <p class="lede">One long solo mission, played by a bot through the real screens and refereed against the book. It builds an agent in the wizard (${esc(data.agent.built)}), then plays two missions as the published ${esc(data.agent.played)}, steered so every function of the app and every rule it can reach is used at least once. Each step shows the screen it left, what happened, and folded under it the taps, the dice, the rule and the referee's verdict.</p>
    </div>
    <div class="stamp">${failed.length ? `${failed.length} FINDING${failed.length > 1 ? "S" : ""}` : "CLEARED"}</div>
  </div>
  <div class="figs">
    <div class="fig"><b>${steps.length}</b><span>steps in ${sections.length} sections</span></div>
    <div class="fig"><b>${fnUsed}/${data.functions.length}</b><span>app functions used</span></div>
    <div class="fig"><b>${ruleCount("ref")}/${data.rules.length}</b><span>rules refereed against the book</span></div>
    <div class="fig"><b>${verdicts.length - failed.length}/${verdicts.length}</b><span>referee checks passed</span></div>
  </div>
  <div class="tally" aria-label="Coverage tally">
    <div><h4>App functions — one cell each</h4><div class="cells">${tally(data.functions, f => f.used ? "fn" : "")}</div></div>
    <div><h4>Rules in the bots' inventory — one cell each</h4><div class="cells">${tally(data.rules, ruleState)}</div>
      <div class="key"><span><i style="background:var(--red);border-color:var(--red)"></i>Refereed</span><span><i style="border:2px solid var(--red)"></i>Manual</span><span><i style="background:var(--olive);border-color:var(--olive)"></i>Used, not refereed</span><span><i></i>Not reached</span></div></div>
  </div>
  <ul class="toc">${sections.map((s, i) => `<li><a href="#sec-${i + 1}">${esc(s.title)}</a></li>`).join("")}<li><a href="#coverage">Checklist</a></li></ul>
</div></header>

${sections.map((s, i) => `<section class="band sec" id="sec-${i + 1}"><div class="wrap">
  <h2>${esc(s.title)}</h2>
  ${s.intro ? `<p class="intro">${esc(s.intro)}</p>` : ""}
  ${s.steps.map(stepCard).join("")}
</div></section>`).join("\n")}

<section class="band sec" id="coverage"><div class="wrap">
  <h2>Coverage checklist</h2>
  <p class="intro">Every function the tour was steered to use, and every rule in the bots' inventory with where it stands after this run. "Refereed" means the bots worked the result out again from the book and compared it with the app. "Manual" rules have no number to re-work. "Not reached" rules need a situation a solo mission does not produce.</p>
  <h3>Functions</h3>
  <ul class="cols">${data.functions.map(f => `<li${f.used ? "" : ' class="no"'}>${esc(f.name)}</li>`).join("")}</ul>
  <h3>Rules</h3>
  <div class="scroll"><table class="stack">
    <thead><tr><th>Rule</th><th>Source</th><th>This run</th></tr></thead>
    <tbody>${data.rules.map(r => `<tr><td>${esc(r.rule)}</td><td><cite>${esc(r.cite)}</cite></td><td class="st ${ruleState(r)}">${RULE_LABEL[ruleState(r)]}${ruleState(r) !== "ref" && r.why ? `<br><span class="why">${esc(r.why)}</span>` : ""}</td></tr>`).join("")}</tbody>
  </table></div>
</div></section>

<footer class="band"><div class="wrap">Played ${esc(dateText)} with seed ${esc(data.seed)}. Rebuild with <code>npm run bots:tour</code>. Screens are the app as it stood at each step; dice were set through the app's manual dice entry so every branch is reached.</div></footer>
`;

fs.writeFileSync(path.join(DIR, "walkthrough.html"), html);
console.log(`[tour-page] ${path.relative(process.cwd(), path.join(DIR, "walkthrough.html"))} — ${steps.length} steps, ${sections.length} sections, ${failed.length} failed checks`);
