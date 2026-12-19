"""Mafia CI pytest plugin, loaded with ``-p mafia_runner``.

``--mafia-order FILE``    JSON list of node ids: run exactly those, in that order,
                          and deselect everything else.
``--mafia-result FILE``   append one JSON line ``{"nodeid", "outcome"}`` per test
                          as soon as it is known, so a killed run keeps what finished.
                          A later line for the same node id replaces an earlier one.
``--mafia-collect FILE``  write the collected node ids as a JSON list.
"""

import json
import os

import pytest

_result_path = None


def pytest_addoption(parser):
    group = parser.getgroup("mafia")
    group.addoption("--mafia-order", default=None)
    group.addoption("--mafia-result", default=None)
    group.addoption("--mafia-collect", default=None)


def pytest_configure(config):
    global _result_path
    _result_path = config.getoption("mafia_result")


def _write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(session, config, items):
    collect_path = config.getoption("mafia_collect")
    if collect_path:
        _write_json(collect_path, [item.nodeid for item in items])
    order_path = config.getoption("mafia_order")
    if not order_path:
        return
    with open(order_path, encoding="utf-8") as f:
        order = json.load(f)
    by_id = {item.nodeid: item for item in items}
    selected = []
    seen = set()
    for nodeid in order:
        if nodeid in by_id and nodeid not in seen:
            seen.add(nodeid)
            selected.append(by_id[nodeid])
    deselected = [item for item in items if item.nodeid not in seen]
    items[:] = selected
    if deselected:
        config.hook.pytest_deselected(items=deselected)


def _record(nodeid, outcome):
    if not _result_path:
        return
    with open(_result_path, "a", encoding="utf-8") as f:
        f.write(json.dumps({"nodeid": nodeid, "outcome": outcome}) + "\n")
        f.flush()
        os.fsync(f.fileno())


_last = {}


def pytest_runtest_logreport(report):
    nodeid = report.nodeid
    if report.when == "setup":
        if report.failed:
            outcome = "error"
        elif report.skipped:
            outcome = "skipped"
        else:
            return
    elif report.when == "call":
        outcome = report.outcome  # passed | failed | skipped (xfail counts as skipped)
    else:  # teardown: only a failing teardown of a passed test changes the outcome
        if not (report.failed and _last.get(nodeid) == "passed"):
            return
        outcome = "error"
    _last[nodeid] = outcome
    _record(nodeid, outcome)
