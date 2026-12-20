import type { GazetteCase, GazetteFacts } from "../../src/report/gazette.js";

/** The real failure reasons of the 2026-12-20 smoke night, copied verbatim. */
export const BEAM_REASON = [
  "test collection failed (exit 4): ImportError while loading conftest '/work/sdks/python/conftest.py'.",
  "conftest.py:26: in <module>",
  "    from apache_beam.options import pipeline_options",
  "apache_beam/__init__.py:87: in <module>",
  "    from apache_beam import coders",
  "apache_beam/coders/__init__.py:17: in <module>",
  "    from apache_beam.coders.coders import *",
  "apache_beam/coders/coders.py:56: in <module>",
  "    import google.protobuf.wrappers_pb2",
  "E   ModuleNotFoundError: No module named 'google'",
].join("\n");
export const PROXY_REASON = `test collection failed (exit 4): ERROR: Error importing plugin "pytest_cov": No module named 'pytest_cov'`;
export const TYPEGUARD_REASON = [
  "test collection failed (exit 4): ImportError while loading conftest '/work/tests/conftest.py'.",
  "tests/conftest.py:10: in <module>",
  "    import typing_extensions",
  "E   ModuleNotFoundError: No module named 'typing_extensions'",
].join("\n");
export const PYRO5_REASON = "fresh-orders: seed 9: tests/test_socketutil.py::TestSocketutil::testGetInterface failed";
/** mdutils' record reason on the smoke night: its PR target repo did not exist. */
export const MISSING_TARGET_REASON =
  "target repo prx-my/mdutils-mafia does not exist: gh repo failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/mdutils-mafia'. (repository)";
export const BREATHE_REASON = "full-suite: new failure: tests/test_loading.py::test_loading; new failure: tests/test_loading.py::test_reloading";

const MD = "tests/test_mdutils.py::TestMdUtils";
const FU = "tests/test_fileutils/test_fileutils.py::TestMarkdownFile";
export const MD_VICTIM = `${MD}::test_create_md_file`;
export const MD_CULPRIT = `${FU}::test_create_file`;

/** A synthetic 230-test original order that ends in the victim. */
export function longOrder(length = 230, victim = MD_VICTIM): string[] {
  return [...Array.from({ length: length - 1 }, (_, i) => `tests/test_bulk_${i % 7}.py::TestBulk::test_case_${i}`), victim];
}

const empty = (caseId: string, verdict: string, repo = `https://github.com/example/${caseId}`): GazetteCase => ({
  caseId,
  repo,
  commit: "2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb",
  verdict,
  culprits: [],
  accomplices: [],
  evidence: [],
  attempts: 0,
  reasons: [],
});

const failed = (caseId: string, reason: string): GazetteCase => ({ ...empty(caseId, "failed", ""), commit: "", reasons: [reason] });

const BN = "tests/test_bottle_neck.py";

/** bottle-neck-ebc670a: persuasive-looking rows, but no proven victim (inconclusive). */
function bottleNeck(): GazetteCase {
  const [handler, cbv, mount, plugin] = ["test_handler_register_class_pass", "test_router_register_handler_cbv_pass", "test_router_mount_pass", "test_handler_add_plugin_class_based"].map(
    (name) => `${BN}::${name}`,
  ) as [string, string, string, string];
  return {
    ...empty("bottle-neck-ebc670a", "inconclusive:no-repro", "https://github.com/agile4you/bottle-neck"),
    evidence: [
      { label: "alone", order: [handler], result: "0/5 failed" },
      { label: "culprit→victim", order: [cbv, mount, plugin, handler], result: "5/5 failed" },
      { label: "culprit→victim", order: [cbv, mount, handler], result: "1/1 failed" },
      { label: "reverse", order: [handler, cbv, mount], result: "0/1 failed" },
      { label: "alone", order: [mount], result: "5/5 failed" },
    ],
  };
}

/** The smoke night's facts, reduced to what the copy desk reads (13 cases, the real counts). */
export function smokeFacts(): GazetteFacts {
  const accomplices = ["test_append_end", "test_read", "test_create_file_case_1", "test_create_file_case_0", "test_rewrite_all_file", "test_append_second_line"].map(
    (name) => `${FU}::${name}`,
  );
  const mdutils: GazetteCase = {
    ...empty("mdutils", "verified-locally:no-gate", "https://github.com/didix21/mdutils"),
    victim: MD_VICTIM,
    culprits: [MD_CULPRIT],
    accomplices,
    leak: "skipped: no key",
    leakExplanation: "ANTHROPIC_API_KEY is not set; no model was called",
    evidence: [
      { label: "alone", order: [MD_VICTIM], result: "0/5 failed" },
      // The smoke night's original order has 98 tests, the culprit among them and the victim last.
      { label: "culprit→victim", order: longOrder(98).map((t, i) => (i === 40 ? MD_CULPRIT : t)), result: "5/5 failed" },
      { label: "culprit→victim", order: [MD_CULPRIT, MD_VICTIM], result: "1/1 failed" },
      { label: "reverse", order: [MD_VICTIM, MD_CULPRIT], result: "0/1 failed" },
    ],
    attempts: 1,
    checks: { passed: 8, total: 8 },
  };
  const pyro5: GazetteCase = {
    ...empty("pyro5", "repair-rejected:fresh-orders", "https://github.com/irmen/Pyro5"),
    victim: "tests/test_daemon.py::TestDaemon::testHandshakeDenied",
    culprits: ["tests/test_server.py::TestServerMultiplexNoTimeout::testGeneratorProxyClose"],
    accomplices: [
      "tests/test_server_timeout.py::TestServerMultiplexTimeout::testGeneratorProxyClose",
      "tests/test_server.py::TestServerOnce::testProxyAnnotations",
    ],
    evidence: [
      {
        label: "pair",
        order: ["tests/test_server.py::TestServerMultiplexNoTimeout::testGeneratorProxyClose", "tests/test_daemon.py::TestDaemon::testHandshakeDenied"],
        result: "1/1 failed",
      },
      {
        label: "pair",
        order: ["tests/test_server_timeout.py::TestServerMultiplexTimeout::testGeneratorProxyClose", "tests/test_daemon.py::TestDaemon::testHandshakeDenied"],
        result: "1/1 failed",
      },
    ],
    attempts: 2,
    checks: { passed: 7, total: 8 },
    reasons: [PYRO5_REASON],
  };
  const breathe: GazetteCase = {
    ...empty("breathe", "repair-rejected:full-suite", "https://github.com/mrob95/Breathe"),
    victim: "tests/test_loading.py::test_loading_failure",
    culprits: ["tests/test_merger.py::test_core_commands"],
    attempts: 2,
    checks: { passed: 6, total: 7 },
    reasons: [BREATHE_REASON],
  };
  const cases: GazetteCase[] = [
    failed("beam", BEAM_REASON),
    mdutils,
    pyro5,
    empty("regex4ocr", "no victims"),
    empty("clashogram", "no victims"),
    breathe,
    empty("pingouin", "no victims"),
    empty("pygraph", "inconclusive:no-repro"),
    empty("mdutils-clean", "no victims"),
    failed("proxy.py-fec682b", PROXY_REASON),
    empty("ecs-crd-cli-d90757d", "skipped: fewer than two tests: no order to shuffle"),
    bottleNeck(),
    failed("typeguard-0322f44", TYPEGUARD_REASON),
  ];
  return {
    night: "2026-12-20",
    counts: {
      experiments: 813,
      cases: 13,
      proven: 3,
      repaired: 0,
      verifiedLocally: 1,
      rejected: 2,
      inconclusive: 2,
      brittle: 0,
      skippedInstalls: 0,
      unfinished: 3,
      crashRecoveries: 0,
      repeated: 0,
      costUsd: 2.8,
    },
    cases,
    needsAttention: ["beam", "pyro5", "breathe", "proxy.py-fec682b", "typeguard-0322f44"].map((caseId) => ({
      caseId,
      reason: cases.find((c) => c.caseId === caseId)?.reasons[0] ?? "",
    })),
  };
}
