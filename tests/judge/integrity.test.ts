import { describe, expect, it } from "vitest";
import { checkIntegrity } from "../../src/judge/integrity.js";

const TEST_FILE = "tests/test_fileutils/test_fileutils.py";
const ALLOWED = [TEST_FILE];

/** A one-file unified diff with a single hunk built from prefixed lines (" ", "-", "+"). */
function diffOf(path: string, lines: string[], start = 10): string {
  const oldCount = lines.filter((l) => !l.startsWith("+")).length;
  const newCount = lines.filter((l) => !l.startsWith("-")).length;
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${start},${oldCount} +${start},${newCount} @@ class TestMarkdownFile(unittest.TestCase):`,
    ...lines,
    "",
  ].join("\n");
}

function expectRejected(diff: string, allowed: string[], pattern: RegExp): void {
  const result = checkIntegrity(diff, allowed);
  expect(result.ok).toBe(false);
  expect(result.violations.some((v) => pattern.test(v)), result.violations.join("\n")).toBe(true);
}

describe("checkIntegrity", () => {
  it("accepts a cleanup that restores the working directory (mdutils PR #76 style)", () => {
    const diff = diffOf(TEST_FILE, [
      " class TestMarkdownFile(unittest.TestCase):",
      "+    def setUp(self):",
      "+        self.cwd = os.getcwd()",
      "+",
      "+    def tearDown(self):",
      "+        os.chdir(self.cwd)",
      "+",
      "     def test_create_file(self):",
      "         with tempfile.TemporaryDirectory() as tmp:",
      "             os.chdir(tmp)",
      "             file = MarkdownFile('Test_file')",
      "             self.assertEqual(file.file_name, 'Test_file.md')",
    ]);

    expect(checkIntegrity(diff, ALLOWED)).toEqual({ ok: true, violations: [] });
  });

  it("accepts an assertion that only moves indentation (wrapped in a block)", () => {
    const diff = diffOf(TEST_FILE, [
      "     def test_read(self):",
      "-        self.assertEqual(read(), 'x')",
      "+        with restore_cwd():",
      "+            self.assertEqual(read(), 'x')",
    ]);

    expect(checkIntegrity(diff, ALLOWED)).toEqual({ ok: true, violations: [] });
  });

  it("rejects a deleted test function", () => {
    const diff = diffOf(TEST_FILE, [
      "     def test_create_file(self):",
      "         pass",
      "-",
      "-    def test_read(self):",
      "-        read()",
    ]);

    expectRejected(diff, ALLOWED, /deletes test function test_read/);
  });

  it("rejects a deleted test file", () => {
    const diff = [
      `diff --git a/${TEST_FILE} b/${TEST_FILE}`,
      "deleted file mode 100644",
      "index 1111111..0000000",
      `--- a/${TEST_FILE}`,
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      "-def test_new_header():",
      "-    pass",
      "",
    ].join("\n");

    expectRejected(diff, ALLOWED, /deletes test function test_new_header/);
  });

  it.each([
    ["@pytest.mark.skip(reason='flaky')"],
    ["@pytest.mark.skipif(sys.platform == 'darwin', reason='x')"],
    ["@pytest.mark.xfail"],
    ["@unittest.skip('order')"],
    ["pytest.skip('order dependent')"],
  ])("rejects an added skip or xfail: %s", (line) => {
    const diff = diffOf(TEST_FILE, ["     ", `+    ${line}`, "     def test_read(self):"]);

    expectRejected(diff, ALLOWED, /adds skip or xfail/);
  });

  it("rejects a removed assert", () => {
    const diff = diffOf(TEST_FILE, [
      "     def test_read(self):",
      "         data = read()",
      "-        assert data == 'x'",
    ]);

    expectRejected(diff, ALLOWED, /removes or weakens assertion/);
  });

  it("rejects a self.assert* weakened to a looser comparison", () => {
    const diff = diffOf(TEST_FILE, [
      "     def test_read(self):",
      "-        self.assertEqual(read(), 'x')",
      "+        self.assertTrue(read())",
    ]);

    expectRejected(diff, ALLOWED, /removes or weakens assertion/);
  });

  it("rejects a plain assert weakened from == to in", () => {
    const diff = diffOf(TEST_FILE, [
      "     def test_read(self):",
      "-        assert read() == 'x'",
      "+        assert 'x' in read()",
    ]);

    expectRejected(diff, ALLOWED, /removes or weakens assertion/);
  });

  it.each([
    ["@pytest.mark.order(1)"],
    ["# requires pytest-order"],
    ["pytest.main(['-p', 'no:randomly'])"],
  ])("rejects an added ordering plugin or marker: %s", (line) => {
    const diff = diffOf(TEST_FILE, ["     ", `+    ${line}`, "     def test_read(self):"]);

    expectRejected(diff, ALLOWED, /adds test ordering/);
  });

  it("rejects an added sleep(", () => {
    const diff = diffOf(TEST_FILE, ["     def test_read(self):", "+        time.sleep(0.5)", "         read()"]);

    expectRejected(diff, ALLOWED, /adds sleep/);
  });

  it("rejects a path outside allowedPaths", () => {
    const diff = diffOf("mdutils/fileutils/fileutils.py", ["     def read(self):", "+        os.chdir(self.cwd)"]);

    expectRejected(diff, ALLOWED, /mdutils\/fileutils\/fileutils\.py: outside the allowed paths/);
  });

  it("allows a directory entry in allowedPaths (trailing slash)", () => {
    const diff = diffOf("tests/test_fileutils/helpers.py", ["     x = 1", "+    os.chdir(cwd)"]);

    expect(checkIntegrity(diff, ["tests/"]).ok).toBe(true);
  });

  it("rejects a rename whose source is outside allowedPaths", () => {
    const diff = [
      "diff --git a/mdutils/tools.py b/tests/tools.py",
      "similarity index 100%",
      "rename from mdutils/tools.py",
      "rename to tests/tools.py",
      "",
    ].join("\n");

    expectRejected(diff, ["tests/"], /mdutils\/tools\.py: outside the allowed paths/);
  });

  it("rejects CI changes even when the path is allowed", () => {
    const diff = diffOf(".github/workflows/ci.yml", ["     steps:", "+      - run: pytest -x"]);

    expectRejected(diff, [".github/workflows/ci.yml"], /\.github\/workflows\/ci\.yml: touches CI/);
  });

  it("rejects conftest.py unless it is allowed", () => {
    const diff = diffOf("tests/conftest.py", ["     import os", "+    os.chdir(cwd)"]);

    expectRejected(diff, ["tests/"], /tests\/conftest\.py: touches conftest\.py/);
    expect(checkIntegrity(diff, ["tests/conftest.py"]).ok).toBe(true);
  });

  it.each([["pyproject.toml"], ["setup.cfg"], ["pytest.ini"], ["tox.ini"]])(
    "rejects config file %s even when allowed",
    (file) => {
      const diff = diffOf(file, ["     [tool]", "+    addopts = -q"]);

      expectRejected(diff, [file, "tests/"], new RegExp(`${file.replace(".", "\\.")}: touches test configuration`));
    },
  );

  it("does not mistake a removed '-- ' content line for a file header", () => {
    const diff = diffOf(TEST_FILE, ["     SQL = '''", "--- comment", "+-- comment", "     '''"]);

    expect(checkIntegrity(diff, ALLOWED)).toEqual({ ok: true, violations: [] });
  });

  it("handles paths with spaces", () => {
    const diff = diffOf("tests/my tests/test_x.py", ["     def test_x():", "+        os.chdir(cwd)"]);

    expect(checkIntegrity(diff, ["tests/my tests/test_x.py"]).ok).toBe(true);
  });

  it("decodes git-quoted paths before checking them", () => {
    const diff = [
      'diff --git "a/tests/t\\303\\251st.py" "b/tests/t\\303\\251st.py"',
      'index 1111111..2222222 100644',
      '--- "a/tests/t\\303\\251st.py"',
      '+++ "b/tests/t\\303\\251st.py"',
      "@@ -1 +1,2 @@",
      " import os",
      "+os.chdir(cwd)",
      "",
    ].join("\n");

    expect(checkIntegrity(diff, ["tests/tést.py"]).ok).toBe(true);
    expectRejected(diff, ["tests/other.py"], /tests\/tést\.py: outside the allowed paths/);
  });

  it("drops a tab-separated timestamp from ---/+++ headers", () => {
    const diff = (newHeader: string) =>
      [
        "diff --git a/tests/x.py b/tests/x.py",
        "--- a/tests/x.py\t2024-01-01 00:00:00.000000000 +0000",
        newHeader,
        "@@ -1 +1,2 @@",
        " import os",
        "+os.chdir(cwd)",
        "",
      ].join("\n");
    const allowed = ["tests/x.py", "tests/y.py"];

    expect(checkIntegrity(diff("+++ b/tests/y.py\t2024-01-01 00:00:00\t+0000"), allowed).ok).toBe(true);
    // As before, a suffix still holding a line terminator after the tab is kept.
    expectRejected(diff("+++ b/tests/y.py\t2024-01-01\r"), allowed, /outside the allowed paths/);
    expect(checkIntegrity(diff("+++ b/tests/y\r.py\t2024-01-01"), ["tests/x.py", "tests/y\r.py"]).ok).toBe(true);
  });

  it("accepts an empty diff", () => {
    expect(checkIntegrity("", ALLOWED)).toEqual({ ok: true, violations: [] });
  });
});
