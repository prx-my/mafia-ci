import { describe, expect, it } from "vitest";
import { DISCORD, SLACK } from "../../src/notify/format.js";

const URL = "https://github.com/o/r/blob/abc/tests/test_x.py";
const ZWSP = "\u200b";

/** The label between `[` and the `](` that closes it, honouring backslash escapes. */
function discordLabel(link: string): string {
  expect(link.startsWith("[")).toBe(true);
  let i = 1;
  while (i < link.length && link[i] !== "]") i += link[i] === "\\" ? 2 : 1;
  expect(link.slice(i)).toBe(`](${URL})`);
  return link.slice(1, i);
}

describe("DISCORD.link", () => {
  it("shows test names exactly, with no backslashes", () => {
    expect(DISCORD.link("finds_subdirectories.py", URL)).toBe(`[finds_subdirectories.py](${URL})`);
    expect(DISCORD.link("finds_existing_cookiecutter.py", URL)).toBe(`[finds_existing_cookiecutter.py](${URL})`);
    expect(DISCORD.link("Pull request #9", URL)).toBe(`[Pull request #9](${URL})`);
  });

  it.each(["a]b", "a[b", "]", "a\\", "a`b", "[x](https://evil.example)"])("keeps %j inside the link", (label) => {
    const inner = discordLabel(DISCORD.link(label, URL));
    expect(inner.replace(/\\(.)/g, "$1")).toBe(label);
  });

  it("leaves brackets balanced one level deep as they are", () => {
    expect(DISCORD.link("test_parse[a-b]", URL)).toBe(`[test_parse[a-b]](${URL})`);
    expect(DISCORD.link("_x[1]", URL)).toBe(`[\`_x[1]\`](${URL})`);
  });

  it.each(["a]b", "a[b[c]]", "a[b]\\c"])("escapes the brackets in unbalanced %j", (label) => {
    const inner = discordLabel(DISCORD.link(label, URL));
    expect(inner).toBe(label.replace(/[\\[\]]/g, "\\$&"));
  });

  it("pings nobody", () => {
    const link = DISCORD.link("@everyone <@123> @here", URL);
    expect(link).not.toMatch(/@everyone|@here|<@/);
    expect(link).toContain(`@${ZWSP}everyone`);
  });

  it.each(["_private.py", "a*b*c", "**bold**", "~~gone~~", "||secret||", "__init__.py"])("shows %j as code so nothing formats", (label) => {
    expect(DISCORD.link(label, URL)).toBe(`[\`${label}\`](${URL})`);
  });

  it("turns a backtick into a quote inside a code label", () => {
    expect(DISCORD.link("*a`b", URL)).toBe(`[\`*a'b\`](${URL})`);
  });

  it("still escapes formatting in normal text", () => {
    expect(DISCORD.text("finds_subdirectories.py")).toBe("finds\\_subdirectories.py");
  });

  it("encodes parentheses in the address", () => {
    expect(DISCORD.link("x", "https://e.example/a(b)")).toBe("[x](https://e.example/a%28b%29)");
  });
});

describe("SLACK.link", () => {
  it("shows test names exactly, with no backslashes", () => {
    expect(SLACK.link("finds_subdirectories.py", URL)).toBe(`<${URL}|finds_subdirectories.py>`);
    expect(SLACK.link("finds_existing_cookiecutter.py", URL)).toBe(`<${URL}|finds_existing_cookiecutter.py>`);
  });

  it.each(["a]b", "a[b", "a`b", "a>b", "a|b", "*bold*"])("keeps %j inside the link with no backslash", (label) => {
    const link = SLACK.link(label, URL);
    expect(link).not.toContain("\\");
    expect(link.startsWith(`<${URL}|`)).toBe(true);
    expect(link.endsWith(">")).toBe(true);
    expect(link.slice(1, -1)).not.toContain(">");
  });

  it("pings nobody", () => {
    const link = SLACK.link("@everyone <!channel> <@U123>", URL);
    expect(link).not.toMatch(/@everyone|<!|<@/);
    expect(link.slice(1, -1)).not.toContain("<");
  });
});
