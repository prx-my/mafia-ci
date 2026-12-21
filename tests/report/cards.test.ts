import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { leakSentences, shortNames, whoDidIt, type EvidenceReport } from "../../src/notify/cards.js";
import {
  caseMessage,
  clipTexts,
  componentCount,
  evidenceReply,
  handleInteraction,
  postGazetteToDiscord,
  textLength,
  totalsMessage,
  type DiscordButton,
  type DiscordInteraction,
  type DiscordMessage,
  type DiscordSection,
} from "../../src/notify/discord.js";
import { createReviewer, isPublicNight, type Reviewer } from "../../src/notify/review.js";
import {
  SLACK_LIMITS,
  caseBlocks,
  connectSlack,
  markDiff,
  postGazetteToSlack,
  registerSlackHandlers,
  slackEvidenceReply,
  totalsBlocks,
  type SlackActionArgs,
  type SlackBlock,
} from "../../src/notify/slack.js";
import { caseRecordPath } from "../../src/workflow/steps.js";
import { buildGazette, patchFix, type GazetteCase, type GazetteFacts } from "../../src/report/gazette.js";
import type { CaseRecord } from "../../src/workflow/night.js";
import { NIGHT } from "./fixtures.js";
import { CC_DIFF } from "./cookiecutter-night.js";
import { renderCasePage } from "../../src/report/case-page.js";

const ROOT = mkdtempSync(join(tmpdir(), "mafia-cards-"));
const EMPTY_ASSETS = join(ROOT, "no-art");
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const SHA = "b6e32d37d8c0bb6c4d5a1c83c2e4a3f6e0f12f9a";
const DIR = "tests/repository";
const CC_CULPRIT = `${DIR}/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo`;
const CC_VICTIM = `${DIR}/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`;
const CHECKS = [
  ["integrity", "clean"],
  ["repro-before", "5/5 failed"],
  ["repro-after", "0/5 failed"],
  ["baseline", "no new failures"],
  ["alone", "passed"],
  ["reverse", "passed"],
  ["full-suite", "passed"],
  ["fresh-orders", "5/5 fresh orders passed (seeds 1–5)"],
] as const;
const DIFF = [
  `diff --git a/${CC_CULPRIT.split("::")[0]} b/${CC_CULPRIT.split("::")[0]}`,
  `--- a/${CC_CULPRIT.split("::")[0]}`,
  `+++ b/${CC_CULPRIT.split("::")[0]}`,
  "@@ -1,3 +1,4 @@",
  " import os",
  "+import shutil",
  " ",
  "@@ -30,7 +30,8 @@ def test_local_repo_typo(template, user_config_data, cloned_cookiecutter_path):",
  " def test_local_repo_typo(template, user_config_data, cloned_cookiecutter_path):",
  '     """An unknown local repository should raise a `RepositoryNotFound` exception."""',
  "-    os.makedirs(cloned_cookiecutter_path)",
  "+    os.makedirs(cloned_cookiecutter_path, exist_ok=True)",
  "+    request.addfinalizer(lambda: shutil.rmtree(cloned_cookiecutter_path))",
  "     wrong_full_cookiecutter_path = os.path.join(cloned_cookiecutter_path, 'fake-repo')",
  "",
].join("\n");

/** The cookiecutter record of the test channel's mockup: fixed locally (no gate), one culprit, 8/8 checks. */
function cookiecutterRecord(): CaseRecord {
  const patchPath = join(ROOT, "patches", "tirion:cookiecutter:1.diff");
  mkdirSync(join(ROOT, "patches"), { recursive: true });
  writeFileSync(patchPath, DIFF);
  // Tirion's own words are never used: the card says "clean up after the test" for every case.
  mkdirSync(join(ROOT, "state", "cases", "cookiecutter"), { recursive: true });
  writeFileSync(
    join(ROOT, "state", "cases", "cookiecutter", "tirion-1.json"),
    JSON.stringify({ final_text: "I fixed the leak in the culprit's `cloned_cookiecutter_path` fixture." }),
  );
  return {
    caseId: "cookiecutter",
    repo: "https://github.com/cookiecutter/cookiecutter",
    commit: SHA,
    verdict: "verified-locally:no-gate",
    victim: CC_VICTIM,
    culprits: [CC_CULPRIT],
    accomplices: [],
    evidence: [
      { label: "alone", order: [CC_VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [`${DIR}/test_a.py::t1`, CC_CULPRIT, `${DIR}/test_b.py::t2`, CC_VICTIM], result: "5/5 failed" },
      { label: "culprit→victim", order: [CC_CULPRIT, CC_VICTIM], result: "1/1 failed" },
      { label: "reverse", order: [CC_VICTIM, CC_CULPRIT], result: "0/1 failed" },
      { label: "pair", order: [CC_CULPRIT, CC_VICTIM], result: "1/1 failed" },
    ],
    investigations: [],
    leak: {
      leak: "file",
      explanation: "Leaves a fake-repo folder behind in the shared directory; the next test finds that folder instead of its own",
      costUsd: 0.01,
    },
    repair: { status: "attempted", attempts: [{ outcome: "succeeded", sessionId: "s1", costUsd: 0.3, patchPath, patchHash: "cc1", reused: false }] },
    judgement: {
      verdict: "verified-locally:no-gate",
      attempts: [
        {
          attempt: 1,
          verdict: "verified-locally:no-gate",
          checks: CHECKS.map(([name, detail]) => ({ name, pass: true, detail })),
          reasons: [],
          retry: false,
          patchHash: "cc1",
          reason: "no gate repo",
        },
      ],
    },
    updatedAt: `${NIGHT}T03:00:00.000Z`,
  };
}

function cookiecutterFacts(): GazetteFacts {
  const log = [
    { at: `${NIGHT}T01:00:00.000Z`, event: "case-started", caseId: "cookiecutter" },
    { at: `${NIGHT}T02:00:00.000Z`, event: "case", caseId: "cookiecutter", verdict: "verified-locally:no-gate" },
  ];
  return buildGazette({ night: NIGHT, log, cases: [cookiecutterRecord()], experiments: 24, repeated: 0, spendUsd: 0.42 });
}
const cookiecutter = (): GazetteCase => cookiecutterFacts().cases[0] as GazetteCase;

const DISCORD_TEXT = 4000;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[\\d+m`, "g");
// The hunk with the most added lines that changes more than imports: its window with the most added lines, whole.
const EXCERPT = DIFF.split("\n").slice(10, 13);
const children = (m: DiscordMessage) => m.components[0]?.components ?? [];
const contents = (m: DiscordMessage) =>
  children(m).flatMap((c) => (c.type === 10 ? [c.content] : c.type === 9 ? c.components.map((t) => t.content) : []));
const buttons = (m: DiscordMessage) => children(m).flatMap((c) => (c.type === 1 ? c.components : [])) as DiscordButton[];
const all = (m: DiscordMessage) => contents(m).join("\n").replace(ANSI, "");

const BLOB = `https://github.com/cookiecutter/cookiecutter/blob/${SHA}/${DIR}`;

describe("the GazetteCase fix and check list", () => {
  it("fills the fix from the last succeeded attempt's patch, and the check list from the last judged attempt", () => {
    const c = cookiecutter();
    expect(c.fix).toEqual({ files: 1, additions: 3, deletions: 1, excerpt: EXCERPT.join("\n") });
    expect(c.fix?.excerpt).not.toContain("import");
    expect(c.checks).toEqual({ passed: 8, total: 8 });
    expect(c.checkList?.map((check) => check.name)).toEqual(CHECKS.map(([name]) => name));
  });

  it("skips a fix whose patch file is gone, quietly", () => {
    const record = cookiecutterRecord();
    const gone = { ...record, repair: { status: "attempted" as const, attempts: [{ outcome: "succeeded" as const, patchPath: join(ROOT, "gone.diff"), reused: false }] } };
    const facts = buildGazette({ night: NIGHT, log: [{ event: "case", caseId: "cookiecutter" }], cases: [gone], experiments: 1, repeated: 0, spendUsd: 0 });
    expect(facts.cases[0]?.fix).toBeUndefined();
  });

  it("picks the hunk with the most added lines and caps the excerpt at 8 lines", () => {
    const hunk = ["@@ -1,2 +1,2 @@", "-a = 1", "+a = 2", "@@ -10,20 +10,20 @@", " context", ...Array.from({ length: 12 }, (_, i) => `+line ${i}`), "@@ -40,1 +40,1 @@", "-later"].join("\n");
    const fix = patchFix(hunk);
    expect(fix.excerpt.split("\n")).toEqual(Array.from({ length: 8 }, (_, i) => `+line ${i}`));
    expect(fix).toMatchObject({ files: 1, additions: 13, deletions: 2 });
  });

  it("prefers the hunk with more added lines over one with more changed lines", () => {
    const diff = ["@@ -1,6 +1,2 @@", "-a", "-b", "-c", "-d", "+e", "+f", "@@ -20,1 +16,4 @@", " ctx", "+g", "+h", "+i"].join("\n");
    expect(patchFix(diff).excerpt).toBe(["+g", "+h", "+i"].join("\n"));
  });

  it("shows the cookiecutter fix's yield and cleanup, the window with the most added lines", () => {
    expect(patchFix(CC_DIFF).excerpt.split("\n")).toEqual([
      "-    return subdir_template_path",
      "+    yield subdir_template_path",
      "+",
      "+    if created_template_path:",
      "+        shutil.rmtree(cloned_template_path, ignore_errors=True)",
      "+    elif created_subdir_path:",
      "+        shutil.rmtree(subdir_template_path, ignore_errors=True)",
    ]);
  });

  it("gives the case page's clipping the same lines as the chat cards' diff", () => {
    const html = renderCasePage({ case: cookiecutter(), night: NIGHT });
    const from = html.indexOf('<pre class="clip"');
    const clip = html.slice(from, html.indexOf("</pre>", from));
    const unescape = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    expect([...clip.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((m) => unescape(m[1] as string))).toEqual(EXCERPT);
    expect([...clip.matchAll(/<span( class="(add|del)")?>/g)].map((m) => m[2] ?? "")).toEqual(["del", "add", "add"]);
  });

  it("keeps long lines whole: no line of the excerpt is cut", () => {
    const long = `+${"x".repeat(150)}`;
    expect(patchFix(["@@ -1 +1 @@", "-y", long].join("\n")).excerpt).toBe(["-y", long].join("\n"));
    expect(patchFix(CC_DIFF).excerpt).not.toContain("…");
  });

  it("leaves out hunks that only change imports, even the biggest", () => {
    const diff = ["@@ -1,3 +1,5 @@", " import os", "+import shutil", "+from pathlib import Path", "+", "@@ -9,2 +11,2 @@", " def f():", "-    pass", "+    return 1"].join("\n");
    expect(patchFix(diff).excerpt).toBe(["-    pass", "+    return 1"].join("\n"));
    expect(patchFix(["@@ -1 +1,2 @@", " import os", "+import shutil"].join("\n")).excerpt).toBe("");
  });
});

describe("short names and sentences", () => {
  it("drops test_ and the words both files share, keeping the last one", () => {
    expect(shortNames([CC_CULPRIT, CC_VICTIM])).toEqual(["finds_subdirectories.py", "finds_existing_cookiecutter.py"]);
  });

  it("adds the function only when both tests share a file, and keeps parameters cut to 40 characters", () => {
    expect(shortNames(["tests/test_io.py::test_write", "tests/test_io.py::TestRead::test_read"])).toEqual(["io.py::test_write", "io.py::test_read"]);
    const [name] = shortNames([`tests/test_x.py::test_p[${"a".repeat(60)}]`, "tests/test_y.py::test_q"]);
    expect(name?.startsWith("x.py[")).toBe(true);
    expect(Array.from(name ?? "").length).toBe("x.py".length + 40);
  });

  it("splits the explanation at its first sentence break, with fallbacks", () => {
    expect(leakSentences("os.chdir into a temp dir; later tests resolve paths from it")).toEqual(["os.chdir into a temp dir.", "Later tests resolve paths from it."]);
    expect(leakSentences("leaves a global flag set")).toEqual(["Leaves a global flag set.", "Fails only when it runs after the test above."]);
    expect(leakSentences(undefined)).toEqual(["Runs first and leaves something behind.", "Fails only when it runs after the test above."]);
  });
});

describe("Discord case cards", () => {
  it("renders the cookiecutter golden card", () => {
    const m = caseMessage(cookiecutter(), NIGHT, { n: 1 });
    expect(m.flags).toBe(1 << 15);
    expect(m.allowedMentions).toEqual({ parse: [] });
    expect(m.files?.map((f) => f.name)).toEqual(["cat.webp"]);
    expect(m.components).toHaveLength(1);
    expect(m.components[0]?.accent_color).toBe(0x3fb950);
    expect(children(m).map((c) => c.type)).toEqual([9, 14, 10, 10, 10, 10, 14, 1, 10]);
    const section = children(m)[0] as DiscordSection;
    expect(section.accessory).toMatchObject({ type: 11, media: { url: "attachment://cat.webp" } });
    const [head, who, how, fix, checks, footer] = contents(m);
    expect(head).toBe("-# CASE #1 · cookiecutter/cookiecutter\n## One test was breaking another\n🟢 **Fix ready for review** · 1 file changed `+3 −1`");
    expect(who).toBe(
      [
        "🔪 **Who did it**",
        `[finds_subdirectories.py](${BLOB}/test_determine_repo_dir_finds_subdirectories.py) · Leaves a fake-repo folder behind in the shared directory.`,
        "",
        "🩸 **Who got hurt**",
        `[finds_existing_cookiecutter.py](${BLOB}/test_determine_repo_dir_finds_existing_cookiecutter.py) · The next test finds that folder instead of its own.`,
      ].join("\n"),
    );
    expect(how?.replace(ANSI, "")).toBe(
      ["🔬 **How we know**", "```ansi", "Run it alone              ✔ passes 5 of 5", "Run it after the culprit  ✘ fails 5 of 5", "Swap their order          ✔ passes", "```"].join("\n"),
    );
    expect(how).toContain("\u001b[32m✔ passes 5 of 5\u001b[0m");
    expect(how).toContain("\u001b[31m✘ fails 5 of 5\u001b[0m");
    expect(fix).toBe(
      [
        "🛠️ **The fix** · clean up after the test",
        "```diff",
        ...EXCERPT,
        "```",
      ].join("\n"),
    );
    expect(checks).toBe(
      "✅ **All checks have passed** · 8 successful checks\n-# fix doesn't skip or weaken any test · bug shows up before the fix · gone after it · no new failures in normal order · failing test passes on its own · passes in reverse order · full test suite still passes · 5 random orders pass",
    );
    expect(footer).toBe("-# Checked on our machine · not yet sent upstream");
    expect(buttons(m)).toEqual([
      { type: 2, style: 1, label: "Show evidence", emoji: { name: "🔎" }, custom_id: `mafia:evidence:${NIGHT}:cookiecutter` },
      { type: 2, style: 5, label: "View on GitHub", url: `${BLOB}/test_determine_repo_dir_finds_subdirectories.py` },
    ]);
    expect(all(m)).not.toContain("::");
    expect(all(m)).not.toMatch(/SonarQube|judge|fresh orders/i);
  });

  const base = () => cookiecutter();
  const pr = { number: 9, url: "https://github.com/prx-my/cookiecutter-mafia/pull/9" };
  it.each([
    ["repaired", { verdict: "repaired", pr, gate: "OK" as const }, 0x8957e5, "🟣", "One test was breaking another", "Fix approved by SonarQube", true, "Approved by SonarQube"],
    ["no gate", {}, 0x3fb950, "🟢", "One test was breaking another", "Fix ready for review", true, "Checked on our machine · not yet sent upstream"],
    ["a PR awaiting review", { verdict: "proven", pr }, 0x3fb950, "🟢", "One test was breaking another", "Fix ready for review", true, "Pull request #9 is open"],
    ["proven", { verdict: "proven", fix: undefined, checks: undefined, checkList: undefined }, 0xd29922, "🟡", "One test was breaking another", "Cause found, no fix yet", true, undefined],
    ["rejected", { verdict: "repair-rejected:gate", pr, gate: "ERROR" as const, reasons: ["gate: SonarQube quality gate ERROR on PR #9"] }, 0xf85149, "🔴", "One test was breaking another", "Fix rejected", false, "Rejected by SonarQube"],
    ["failed", { verdict: "failed", victim: undefined, culprits: [], fix: undefined, reasons: ["docker died"] }, 0xf85149, "🔴", "Run failed", "Run failed", false, undefined],
    ["no victims", { verdict: "no victims", victim: undefined, culprits: [], fix: undefined }, 0x8b949e, "⚪", "No failing test found", "Every test passed in every order we tried.", false, undefined],
  ] as const)("follows the status table for %s", (_, patch, accent, emoji, title, label, story, footer) => {
    const m = caseMessage({ ...base(), ...patch } as GazetteCase, NIGHT, { n: 3 });
    expect(m.components[0]?.accent_color).toBe(accent);
    const text = all(m);
    expect(text).toContain(`## ${title}`);
    expect(text).toContain(`${emoji} **${label}**`);
    expect(text.includes("Who did it")).toBe(story);
    expect(text.includes("How we know")).toBe(story);
    if (footer) expect(contents(m).at(-1)).toBe(`-# ${footer}`);
    else expect(all(m)).not.toMatch(/Checked on our machine|not yet sent upstream/);
    if (!story) {
      const reasons = (patch as { reasons?: readonly string[] }).reasons;
      expect(children(m).map((c) => c.type)).toEqual([9, ...(reasons ? [14, 10] : []), 1, ...(footer ? [10] : [])]);
      expect(text).not.toContain("file changed");
    }
    const labels = buttons(m).map((b) => b.label);
    if ("pr" in patch) expect(labels).toEqual(["Approve", "Reject", "Show evidence", "View pull request"]);
    else expect(labels.slice(0, 1)).toEqual(["Show evidence"]);
  });

  it("uses the fallback sentences without a leak explanation, and drops the fix block without a fix", () => {
    const m = caseMessage({ ...cookiecutter(), leak: undefined, leakExplanation: undefined, fix: undefined } as GazetteCase, NIGHT);
    const text = all(m);
    expect(text).toContain("· Runs first and leaves something behind.");
    expect(text).toContain("· Fails only when it runs after the test above.");
    expect(text).not.toContain("The fix");
    expect(text).not.toContain("file changed");
    expect(text).not.toMatch(/`\+\d+ −\d+`/);
  });

  it("links each named culprit and the victim to its own test", () => {
    const culprits = Array.from({ length: 3 }, (_, i) => `${DIR}/test_other_${i}.py::test_${i}`);
    const c = { ...cookiecutter(), culprits };
    const who = whoDidIt(c) as NonNullable<ReturnType<typeof whoDidIt>>;
    const names = shortNames([...culprits, c.victim as string]);
    expect(who.culprits.map((t) => t.name)).toEqual(names.slice(0, 3));
    expect(who.victim.name).toBe(names[3]);
    culprits.forEach((id, i) => expect(who.culprits[i]?.url).toContain(`test_other_${i}.py`));
  });

  it("clips a message without text displays without throwing", () => {
    const bare: DiscordMessage = { flags: 1 << 15, components: [{ type: 17, components: [{ type: 14 }] }] } as DiscordMessage;
    expect(() => clipTexts(bare)).not.toThrow();
    expect(clipTexts(bare).components).toEqual(bare.components);
  });

  it("names three culprits, then counts the rest", () => {
    const culprits = Array.from({ length: 5 }, (_, i) => `${DIR}/test_other_${i}.py::test_${i}`);
    const text = all(caseMessage({ ...cookiecutter(), culprits }, NIGHT));
    expect(text).toMatch(/0\.py\]\([^)]+\) \+ \[[^\]]+1\.py\]\([^)]+\) \+ \[[^\]]+2\.py\]\([^)]+\) and 2 more ·/);
  });

  it("lists only the failed checks when one fails", () => {
    const c = cookiecutter();
    const checkList = c.checkList?.map((check) => (check.name === "fresh-orders" ? { ...check, pass: false, detail: "seed 4: t failed" } : check));
    const text = all(caseMessage({ ...c, checkList } as GazetteCase, NIGHT));
    expect(text).toContain("❌ **1 of 8 checks failed**\n-# random orders pass");
  });

  it("stays within the limits for an oversized case: the diff goes first, then the check list", () => {
    const c = cookiecutter();
    const big: GazetteCase = {
      ...c,
      culprits: Array.from({ length: 60 }, (_, i) => `${DIR}/test_${"long_".repeat(30)}${i}.py::test_${i}[${"p".repeat(80)}]`),
      leakExplanation: "x".repeat(6000),
      fix: { ...(c.fix as NonNullable<GazetteCase["fix"]>), excerpt: Array.from({ length: 8 }, () => `+${"y".repeat(69)}`).join("\n") },
      checkList: Array.from({ length: 40 }, (_, i) => ({ name: `check-${i}-${"w".repeat(80)}`, pass: true, detail: "" })),
    };
    const m = caseMessage(big, NIGHT);
    expect(textLength(m)).toBeLessThanOrEqual(4000);
    expect(componentCount(m)).toBeLessThanOrEqual(40);
    expect(all(m)).not.toContain("```diff");
    // A case that only overflows with its diff keeps the check list.
    const pad = DISCORD_TEXT - textLength(caseMessage(c, NIGHT)) + 50;
    const medium = caseMessage({ ...c, leakExplanation: `${"x".repeat(pad)} ${c.leakExplanation}` }, NIGHT);
    expect(textLength(medium)).toBeLessThanOrEqual(4000);
    expect(all(medium)).not.toContain("```diff");
    expect(all(medium)).toContain("5 random orders pass");
  });

  it("posts without art when the image files are missing", () => {
    const card = caseMessage(cookiecutter(), NIGHT, { assetsDir: EMPTY_ASSETS });
    expect(card.files).toBeUndefined();
    expect(children(card)[0]?.type).toBe(10);
    const front = totalsMessage(cookiecutterFacts(), undefined, { assetsDir: EMPTY_ASSETS });
    expect(front.files).toBeUndefined();
    expect(children(front)[0]?.type).toBe(10);
  });

  it("escapes hostile test names, explanations and diff lines", () => {
    const c = cookiecutter();
    const hostile: GazetteCase = {
      ...c,
      victim: "tests/test_`@everyone`.py::test_x",
      leakExplanation: "<@123> **boom**; @here",
      fix: { ...(c.fix as NonNullable<GazetteCase["fix"]>), excerpt: "+```\n+@everyone <@123>" },
    };
    const text = all(caseMessage(hostile, NIGHT));
    expect(text).not.toMatch(/@everyone|@here|<@\d/);
    expect(text).not.toContain("**boom**");
    expect(text.match(/```/g)).toHaveLength(4);
  });

  it("numbers the cases on the night", async () => {
    const sent: DiscordMessage[] = [];
    const facts = { ...cookiecutterFacts(), cases: [cookiecutter(), { ...cookiecutter(), caseId: "two" }] };
    await postGazetteToDiscord(facts, { send: async (m) => (sent.push(m), { id: String(sent.length) }) });
    expect(sent.slice(1).map((m) => contents(m)[0]?.split("\n")[0])).toEqual(["-# CASE #1 · cookiecutter/cookiecutter", "-# CASE #2 · cookiecutter/cookiecutter"]);
  });
});

describe("Discord front page", () => {
  it("renders the cookiecutter golden front page", () => {
    const m = totalsMessage(cookiecutterFacts());
    expect(m.flags).toBe(1 << 15);
    expect(m.components[0]?.accent_color).toBe(0x2056b8);
    expect(children(m).map((c) => c.type)).toEqual([12, 10, 14, 10, 10, 1]);
    expect(children(m)[0]).toMatchObject({ type: 12, items: [{ media: { url: "attachment://title.webp" } }] });
    expect(contents(m).map((t) => t.replace(ANSI, ""))).toEqual([
      "# The Night Shift Gazette\n-# Sunday, 20 December 2026",
      "## 🕵️ 1 flaky test solved overnight\nWhile you slept, Mafia CI ran your tests **24 times in different orders** and caught **1 test that was breaking other tests**.",
      "```ansi\n✔ 1 cause found   ✔ 1 fix ready   $0.42 AI cost\n```",
    ]);
  });

  it("says when nothing was found, leaves zero items out of the tally, and keeps the cost", () => {
    const facts = buildGazette({ night: NIGHT, log: [], cases: [], experiments: 3, repeated: 0, spendUsd: 0 });
    const text = contents(totalsMessage(facts)).join("\n").replace(ANSI, "");
    expect(text).toContain("## 🕵️ No flaky tests found tonight");
    expect(text).toContain("```ansi\n$0.00 AI cost\n```");
  });

  it("uses the model's headline only when it is in plain words", () => {
    const facts = cookiecutterFacts();
    const plain = { headline: "A quiet night with one catch", intro: "One test was tripping another, and a fix is ready.", signoff: "Bye." };
    expect(contents(totalsMessage(facts, plain))[1]).toBe("## 🕵️ A quiet night with one catch\nOne test was tripping another, and a fix is ready.");
    const insider = { ...plain, intro: "The culprit→victim pair awaits SonarQube review." };
    expect(contents(totalsMessage(facts, insider))[1]).toContain("1 flaky test solved overnight");
  });
});

/** Walks blocks for every text Slack shows and checks each against its limit. */
function checkSlackLimits(blocks: SlackBlock[]): void {
  expect(blocks.length).toBeLessThanOrEqual(SLACK_LIMITS.blocks);
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as { type?: string; text?: unknown };
      if (typeof o.text === "string") expect(Array.from(o.text).length).toBeLessThanOrEqual(SLACK_LIMITS.text);
      for (const x of Object.values(v)) walk(x);
    }
  };
  walk(blocks);
  for (const block of blocks) if (block.type === "header") expect(Array.from((block.text as { text: string }).text).length).toBeLessThanOrEqual(SLACK_LIMITS.header);
}

describe("Slack cards", () => {
  it("builds the cookiecutter case card with the same parts in Block Kit", () => {
    const { text, blocks } = caseBlocks(cookiecutter(), NIGHT, { n: 1, images: { cat: "F_CAT" } });
    expect(text).toBe("CASE #1 · cookiecutter/cookiecutter: Fix ready for review");
    expect(blocks.map((b) => b.type)).toEqual(["header", "context", "divider", "section", "rich_text", "rich_text", "divider", "context", "actions", "context"]);
    expect(blocks[3]).toMatchObject({ accessory: { type: "image", slack_file: { id: "F_CAT" } } });
    expect((blocks[3]?.text as { text: string }).text).toBe(
      [
        "*🔪 Who did it*",
        `• *<${BLOB}/test_determine_repo_dir_finds_subdirectories.py|finds_subdirectories.py>*`,
        "• Leaves a fake-repo folder behind in the shared directory.",
        "",
        "*🩸 Who got hurt*",
        `• *<${BLOB}/test_determine_repo_dir_finds_existing_cookiecutter.py|finds_existing_cookiecutter.py>*`,
        "• The next test finds that folder instead of its own.",
      ].join("\n"),
    );
    const json = JSON.stringify(blocks);
    expect(json).toContain(`<${BLOB}/test_determine_repo_dir_finds_subdirectories.py|finds_subdirectories.py>`);
    expect(json).toContain("Run it alone              ✔ passes 5 of 5\\nRun it after the culprit  ✘ fails 5 of 5\\nSwap their order          ✔ passes");
    expect(json).toContain("🟩    os.makedirs(cloned_cookiecutter_path, exist_ok=True)");
    expect(json).not.toContain("+    os.makedirs(cloned_cookiecutter_path, exist_ok=True)");
    expect(json).toContain("✅ *All checks have passed* · 8 successful checks");
    expect(json).not.toContain("\\u001b");
    const actions = blocks.find((b) => b.type === "actions") as unknown as { elements: { action_id?: string; url?: string }[] };
    expect(actions.elements.map((e) => e.action_id ?? e.url)).toEqual(["mafia_evidence", `${BLOB}/test_determine_repo_dir_finds_subdirectories.py`]);
    checkSlackLimits(blocks);
  });

  it("marks removed and added diff lines with red and green squares", () => {
    expect(markDiff("-    return x")).toBe("🟥    return x");
    expect(markDiff("+    yield x")).toBe("🟩    yield x");
    expect(markDiff("     x = 1")).toBe("      x = 1");
    expect(markDiff("+")).toBe("🟩");
    expect(markDiff("--- a/test_x.py\n+++ b/test_x.py")).toBe("--- a/test_x.py\n+++ b/test_x.py");
    expect(markDiff("@@ -1,2 +1,3 @@\n import os\n+import shutil\n")).toBe("  @ -1,2 +1,3 @@\n  import os\n🟩import shutil\n");
  });

  it("builds the front page with the title art from the Pages site", () => {
    const { blocks } = totalsBlocks(cookiecutterFacts());
    expect(blocks.map((b) => b.type)).toEqual(["image", "header", "context", "section", "section", "section", "actions"]);
    expect(blocks[0]).toEqual({ type: "image", image_url: "https://prx-my.github.io/mafia-ci/assets/title.png", alt_text: "The Night Shift Gazette" });
    expect(blocks.slice(3, 6).map((b) => (b.text as { text: string }).text)).toEqual([
      "*🕵️ 1 flaky test solved overnight*",
      ["*What happened*", "• Ran your tests *24 times* in different orders", "• Caught *1 test* breaking another: *finds_subdirectories.py*", "• *1 fix* ready to review (+3 −1)"].join("\n"),
      ["*Where it stands*", "• Checked on this machine only, not sent upstream", "• AI cost *$0.42*"].join("\n"),
    ]);
    checkSlackLimits(blocks);
  });

  const whoSection = (c: GazetteCase) => (caseBlocks(c, NIGHT).blocks[3]?.text as { text: string }).text.split("\n");

  it("gives each named culprit its own bullet, then counts the rest in a bullet of its own", () => {
    const culprits = Array.from({ length: 5 }, (_, i) => `${DIR}/test_other_${i}.py::test_${i}`);
    const lines = whoSection({ ...cookiecutter(), culprits });
    expect(lines[0]).toBe("*🔪 Who did it*");
    for (const i of [0, 1, 2]) expect(lines[i + 1]).toMatch(new RegExp(String.raw`^• \*<[^|>]+test_other_${i}\.py\|[^>]+>\*$`));
    expect(lines.slice(4, 7)).toEqual(["• and 2 more", "• Leaves a fake-repo folder behind in the shared directory.", ""]);
    expect(lines[7]).toBe("*🩸 Who got hurt*");
  });

  it("shows the test names in bold code when there is no repo to link to", () => {
    const lines = whoSection({ ...cookiecutter(), repo: "" });
    expect(lines).toEqual([
      "*🔪 Who did it*",
      "• *`finds_subdirectories.py`*",
      "• Leaves a fake-repo folder behind in the shared directory.",
      "",
      "*🩸 Who got hurt*",
      "• *`finds_existing_cookiecutter.py`*",
      "• The next test finds that folder instead of its own.",
    ]);
    expect(lines.join("\n")).not.toContain("<http");
  });

  it("stays within SLACK_LIMITS for an oversized case", () => {
    const c = cookiecutter();
    const big: GazetteCase = { ...c, leakExplanation: "x".repeat(9000), reasons: [], fix: { ...(c.fix as NonNullable<GazetteCase["fix"]>), excerpt: "y".repeat(9000) } };
    const { blocks, text } = caseBlocks(big, NIGHT);
    expect(text.length).toBeLessThanOrEqual(SLACK_LIMITS.text);
    checkSlackLimits(blocks);
  });

  it("uploads the PNG art once per post and posts without it when an upload fails", async () => {
    const uploads: string[] = [];
    const posted: { blocks: SlackBlock[] }[] = [];
    const facts = { ...cookiecutterFacts(), cases: [cookiecutter(), { ...cookiecutter(), caseId: "two" }] };
    const poster = {
      postMessage: async (args: { blocks: SlackBlock[] }) => (posted.push(args), { ts: String(posted.length) }),
      uploadImage: async (_file: string, name: string) => (uploads.push(name), `F_${name}`),
    };
    await postGazetteToSlack(facts, poster, "C1");
    expect(uploads).toEqual(["cat-avatar.png"]);
    expect(posted[0]?.blocks[0]).toMatchObject({ type: "image", image_url: "https://prx-my.github.io/mafia-ci/assets/title.png" });
    expect(JSON.stringify(posted[2]?.blocks)).toContain("F_cat-avatar.png");

    const failing = { postMessage: poster.postMessage, uploadImage: async () => Promise.reject(new Error("no scope")) };
    posted.length = 0;
    await postGazetteToSlack(facts, failing, "C1");
    expect(posted).toHaveLength(3);
    expect(JSON.stringify(posted)).not.toContain("slack_file");
  });

  it("uploads through the Bolt client's files.uploadV2", async () => {
    const calls: unknown[] = [];
    class App {
      client = {
        chat: { postMessage: async () => ({ ts: "1" }) },
        files: { uploadV2: async (args: unknown) => (calls.push(args), { files: [{ files: [{ id: "F1" }] }] }) },
      };
      action() {}
      view() {}
      async start() {}
      async stop() {}
    }
    const poster = await connectSlack({ botToken: "b", appToken: "a", channelId: "C1" }, async () => ({ App }));
    expect(await poster.uploadImage?.("/x/title.png", "title.png")).toBe("F1");
    expect(calls).toEqual([{ file: "/x/title.png", filename: "title.png", title: "title.png" }]);
  });
});

// ---------------------------------------------------------------- the Evidence reply

const PUBLIC_PAGE = `https://prx-my.github.io/mafia-ci/${NIGHT}/cases/cookiecutter.html`;
/** An absolute local path (macOS, Linux or the test's temp folder). */
const LOCAL_PATH = /(?:^|[\s(<`|])\/(?:private|tmp|var|Users|home|Volumes)\//;

/** A night folder with the cookiecutter record, its Gazette (case #1) and its evidence page. */
function evidenceNight(): { stateDir: string; runsDir: string } {
  const base = mkdtempSync(join(ROOT, "night-"));
  const paths = { stateDir: join(base, "state"), runsDir: join(base, "runs") };
  const record = cookiecutterRecord();
  const file = caseRecordPath(paths.stateDir, record.caseId);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(record));
  mkdirSync(join(paths.runsDir, NIGHT, "cases"), { recursive: true });
  writeFileSync(join(paths.runsDir, NIGHT, "gazette.json"), JSON.stringify({ facts: cookiecutterFacts() }));
  writeFileSync(join(paths.runsDir, NIGHT, "index.html"), "<!doctype html>");
  writeFileSync(join(paths.runsDir, NIGHT, "cases", "cookiecutter.html"), "<!doctype html>");
  return paths;
}

const evidenceReviewer = (isPublic: boolean): Reviewer =>
  createReviewer({ paths: evidenceNight(), isRunOpen: async () => false, isPublic: () => isPublic, gh: async () => "" });

/** Presses Evidence on Discord; returns the private reply. */
async function discordEvidence(reviewer: Reviewer): Promise<{ content: string; files?: { attachment: string; name: string }[]; allowedMentions?: unknown }> {
  const said: unknown[] = [];
  const fake: DiscordInteraction = {
    customId: `mafia:evidence:${NIGHT}:cookiecutter`,
    user: { id: "1", username: "prakhar" },
    isButton: () => true,
    isModalSubmit: () => false,
    reply: async (p) => said.push(p),
    deferReply: async () => undefined,
    editReply: async (p) => said.push(p),
    showModal: async (p) => said.push(p),
  };
  await handleInteraction(fake, reviewer);
  return said.at(-1) as { content: string; files?: { attachment: string; name: string }[] };
}

/** Presses Evidence on Slack; returns the ephemeral text. */
async function slackEvidence(reviewer: Reviewer): Promise<string> {
  const handlers = new Map<string, (args: SlackActionArgs) => Promise<void>>();
  registerSlackHandlers({ action: (id, handler) => handlers.set(id, handler), view: () => undefined }, reviewer);
  const texts: string[] = [];
  await handlers.get("mafia_evidence")?.({
    ack: async () => undefined,
    body: { user: { id: "U1" }, channel: { id: "C1" } },
    action: { value: JSON.stringify({ night: NIGHT, caseId: "cookiecutter" }) },
    client: { chat: { postEphemeral: async ({ text }) => texts.push(text) }, views: { open: async () => undefined } },
  });
  return texts[0] ?? "";
}

const checkLinesOf = (text: string) => blockUnder(text, "Every check of the fix");

/** The lines of the code block under a heading. */
function blockUnder(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.includes(heading));
  const end = lines.indexOf("```", at + 2);
  return lines.slice(at + 2, end);
}

describe("the Evidence reply", () => {
  it("tells the cookiecutter case in full on both apps, with no verdict id and no local path", async () => {
    const discord = await discordEvidence(evidenceReviewer(false));
    const slack = await slackEvidence(evidenceReviewer(false));
    for (const text of [discord.content, slack]) {
      expect(text).not.toContain("verified-locally");
      expect(text).not.toMatch(LOCAL_PATH);
      expect(text).not.toContain(ROOT);
      expect(text).toContain("🟢 Fix ready for review");
      expect(text).toContain("Evidence · Case #1 · cookiecutter/cookiecutter");
      expect(text).toContain("::test_local_repo_typo");
      expect(text).toContain("::test_should_find_existing_cookiecutter");
      expect(text).toContain(`${BLOB}/test_determine_repo_dir_finds_subdirectories.py`);
      const runs = blockUnder(text, "Every run we did");
      expect(runs).toEqual([
        "Run it alone                                  ✔ passed 5 of 5",
        "Run it after the culprit (3 tests before it)  ✘ failed 5 of 5",
        "Run it after the culprit (1 test before it)   ✘ failed 1 of 1",
        "Swap their order                              ✔ passed 1 of 1",
        "Only the two of them                          ✘ failed 1 of 1",
      ]);
      expect(text).not.toContain("test_a.py");
      const checks = blockUnder(text, "Every check of the fix");
      expect(checks).toHaveLength(8);
      expect(checks[0]).toBe("✔ fix doesn't skip or weaken any test · clean");
      expect(checks[7]).toBe("✔ 5 random orders pass · 5/5 fresh orders passed (seeds 1–5)");
      expect(text).not.toMatch(/victim|culprit→/i);
    }
    expect(discord.content).toContain(`[\`${DIR}/test_determine_repo_dir_finds_subdirectories.py\`](${BLOB}/test_determine_repo_dir_finds_subdirectories.py)\`::test_local_repo_typo\``);
    expect(discord.allowedMentions).toEqual({ parse: [] });
  });

  it("links the public evidence page and attaches nothing when the night is public", async () => {
    const discord = await discordEvidence(evidenceReviewer(true));
    expect(discord.content).toContain(`📄 [Full evidence page](${PUBLIC_PAGE})`);
    expect(discord.files).toBeUndefined();
    expect(await slackEvidence(evidenceReviewer(true))).toContain(`<${PUBLIC_PAGE}|Full evidence page>`);
  });

  it("attaches the page on Discord and points to the report folder on Slack when the night is private", async () => {
    const discord = await discordEvidence(evidenceReviewer(false));
    expect(discord.files?.map((f) => f.name)).toEqual(["cookiecutter.html"]);
    expect(discord.content).toContain("The full evidence page is attached.");
    expect(discord.content).not.toContain("https://prx-my.github.io");
    const slack = await slackEvidence(evidenceReviewer(false));
    expect(slack).toContain("The full evidence page is in the night's report folder.");
    expect(slack).not.toContain("https://prx-my.github.io");
  });

  it("stays within each app's limit: check details go first, then the rows beyond six", () => {
    const c = cookiecutter();
    const row = c.evidence[0] as GazetteCase["evidence"][number];
    // Each detail is cut to 80 characters; 20 checks with long details are still over 2000.
    const checkList = Array.from({ length: 20 }, (_, i) => ({ name: "baseline", pass: i > 0, detail: "d".repeat(500) }));
    const wide: EvidenceReport = { case: { ...c, checkList } };
    expect(checkLinesOf(evidenceReply({ case: { ...c, checkList: checkList.slice(0, 1) } }, false))[0]).toBe(`✘ no new failures in normal order · ${"d".repeat(79)}…`);
    const discord = evidenceReply(wide, false);
    expect(Array.from(discord).length).toBeLessThanOrEqual(2000);
    expect(discord).not.toContain("dddd");
    expect(checkLinesOf(discord)).toHaveLength(20);
    expect(blockUnder(discord, "Every run we did")).toHaveLength(5);
    const long: EvidenceReport = { case: { ...wide.case, evidence: Array.from({ length: 60 }, () => row) } };
    for (const [reply, max] of [
      [evidenceReply(long, false), 2000],
      [slackEvidenceReply(long), SLACK_LIMITS.text],
    ] as const) {
      expect(Array.from(reply).length).toBeLessThanOrEqual(max);
      const runs = blockUnder(reply, "Every run we did");
      expect(runs).toHaveLength(7);
      expect(runs.at(-1)).toBe("and 54 more runs");
    }
  });

  it("drops whole lines past every level, closing the code block and keeping the page line", () => {
    const c = cookiecutter();
    const checkList = Array.from({ length: 200 }, () => ({ name: "baseline", pass: true, detail: "" }));
    for (const [reply, max] of [
      [evidenceReply({ case: { ...c, checkList } }, false), 2000],
      [slackEvidenceReply({ case: { ...c, checkList } }), SLACK_LIMITS.text],
    ] as const) {
      expect(Array.from(reply).length).toBeLessThanOrEqual(max);
      expect((reply.match(/^```$/gm) ?? []).length % 2).toBe(0);
      expect(reply.endsWith("The full evidence page is in the night's report folder.")).toBe(true);
      expect(reply).toContain("…\n```");
    }
  });

  it("names five culprits, then counts the rest", () => {
    const culprits = Array.from({ length: 7 }, (_, i) => `${DIR}/test_other_${i}.py::test_${i}`);
    const reply = slackEvidenceReply({ case: { ...cookiecutter(), culprits } });
    expect(reply).toContain("test_other_4.py");
    expect(reply).not.toContain("test_other_5.py");
    expect(reply).toContain("\nand 2 more\n");
  });

  it("counts a night as public only when its front page and the case page are committed", () => {
    const repo = mkdtempSync(join(ROOT, "repo-"));
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init", "-q");
    mkdirSync(join(repo, NIGHT, "cases"), { recursive: true });
    writeFileSync(join(repo, NIGHT, "index.html"), "x");
    writeFileSync(join(repo, NIGHT, "cases", "cookiecutter.html"), "x");
    expect(isPublicNight(repo, NIGHT, "cookiecutter.html")).toBe(false);
    git("add", "--", join(NIGHT, "index.html"));
    expect(isPublicNight(repo, NIGHT, "cookiecutter.html")).toBe(false);
    git("add", "--", join(NIGHT, "cases", "cookiecutter.html"));
    expect(isPublicNight(repo, NIGHT, "cookiecutter.html")).toBe(true);
    expect(isPublicNight(repo, NIGHT, "other.html")).toBe(false);
    expect(isPublicNight(repo, "../etc", "cookiecutter.html")).toBe(false);
  });
});
