import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSite, nightEntry, publishedNights, renderIndex } from "../../scripts/pages-site.js";
import { smokeFacts } from "../report/smoke-fixture.js";

let dir: string;
const runs = () => join(dir, "runs");
const site = () => join(dir, "_site");
const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pages-site-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("buildSite", () => {
  it("writes an index and no nights when runs/ is missing or empty", () => {
    expect(buildSite(runs(), site())).toEqual([]);
    expect(readFileSync(join(site(), "index.html"), "utf8")).toContain("<p>No nights published yet.</p>");
    mkdirSync(runs());
    expect(buildSite(runs(), site())).toEqual([]);
  });

  it("copies every night with a front page, newest first, without raw/", () => {
    write(join(runs(), "2026-12-19", "index.html"), "old");
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "cases", "mdutils.html"), "case");
    write(join(runs(), "2026-12-20", "raw", "big.log"), "raw");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    write(join(runs(), "2026-12-21", "gazette.md"), "no front page yet");
    write(join(runs(), "2026-12-21.jsonl"), "{}");
    write(join(site(), "stale.html"), "stale");

    expect(buildSite(runs(), site())).toEqual(["2026-12-20", "2026-12-19"]);
    expect(existsSync(join(site(), "2026-12-20", "cases", "mdutils.html"))).toBe(true);
    expect(existsSync(join(site(), "2026-12-20", "raw"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-21"))).toBe(false);
    expect(existsSync(join(site(), "stale.html"))).toBe(false);
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index.indexOf('href="2026-12-20/"')).toBeLessThan(index.indexOf('href="2026-12-19/"'));
    expect(index).toContain('<a href="https://github.com/prx-my/mafia-ci">Mafia CI on GitHub</a>');
  });
});

describe("the night list", () => {
  it("takes the headline and counts from gazette.json", () => {
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    expect(nightEntry(runs(), "2026-12-20")).toEqual({
      night: "2026-12-20",
      headline: "By dawn, 3 failing tests had a proven cause.",
      counts: "13 projects checked · 3 causes proven · 0 fixes approved by SonarQube · 5 cases need a human",
    });
  });

  it("lists a night by its date alone when gazette.json is missing or broken", () => {
    expect(nightEntry(runs(), "2026-12-20")).toEqual({ night: "2026-12-20" });
    write(join(runs(), "2026-12-21", "gazette.json"), "{not json");
    expect(nightEntry(runs(), "2026-12-21")).toEqual({ night: "2026-12-21" });
  });

  it("renders a plain, escaped, accessible list", () => {
    const html = renderIndex([{ night: "2026-12-20", headline: "<b>Caught</b>", counts: "1 project checked" }]);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<li><a href="2026-12-20/"><time datetime="2026-12-20">20 December 2026</time></a>\n<p>&lt;b&gt;Caught&lt;/b&gt;</p>\n<p>1 project checked</p></li>');
  });

  it("ignores folders that are not nights", () => {
    write(join(runs(), "notes", "index.html"), "x");
    expect(publishedNights(runs())).toEqual([]);
  });
});
