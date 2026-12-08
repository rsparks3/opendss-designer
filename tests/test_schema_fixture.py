"""Schema-drift guard.

tests/fixtures/full-circuit.oneline.json contains every node type, both edge
types, handles, waypoints, and a busNames entry — exactly as the frontend's
toCircuitJSON emits them. The frontend's vitest suite round-trips the same
file through fromCircuitJSON/toCircuitJSON. If either side changes the wire
format, one of the two suites breaks and forces the mirror
(frontend/src/types/circuit.ts vs core/model.py) to be updated in lockstep.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from opendss_designer.core.compiler import compile_circuit
from opendss_designer.core.model import NODE_TERMINALS, Circuit
from opendss_designer.core.validate import validate

FIXTURE = Path(__file__).parent / "fixtures" / "full-circuit.oneline.json"


@pytest.fixture()
def fixture_json() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_fixture_covers_every_type(fixture_json):
    """Keep the fixture honest: it must exercise the full schema."""
    node_types = {n["type"] for n in fixture_json["nodes"]}
    edge_types = {e["type"] for e in fixture_json["edges"]}
    from opendss_designer.core import model

    assert node_types == set(model.NodeType.__args__)  # type: ignore[attr-defined]
    assert edge_types == set(model.EdgeType.__args__)  # type: ignore[attr-defined]
    assert any(e.get("waypoints") for e in fixture_json["edges"])
    assert fixture_json["busNames"]
    assert fixture_json["loadShapes"]
    assert fixture_json["lineCodes"]
    assert fixture_json["passthrough"]
    assert fixture_json["comments"]
    assert fixture_json["limits"]
    assert fixture_json["study"]
    assert fixture_json["voltageBases"]
    assert fixture_json["crs"]
    assert any(n.get("geo") for n in fixture_json["nodes"])
    assert any(e.get("geometry") for e in fixture_json["edges"])
    assert any(e["params"].get("linecode") in fixture_json["lineCodes"]
               for e in fixture_json["edges"])
    assert fixture_json["xyCurves"]
    assert fixture_json["loadLevels"] and fixture_json["activeLevel"]
    assert fixture_json["scenarios"]
    assert fixture_json["sheet"]["revisions"] and fixture_json["underlay"]
    assert any(n["params"].get("control") for n in fixture_json["nodes"])
    assert any(n["params"].get("invmode") for n in fixture_json["nodes"])


def test_fixture_validates_and_round_trips(fixture_json):
    circuit = Circuit.model_validate(fixture_json)
    dumped = circuit.model_dump(mode="json")
    # Everything the frontend sent must survive the model unchanged.
    assert dumped["version"] == fixture_json["version"]
    assert dumped["name"] == fixture_json["name"]
    assert dumped["busNames"] == fixture_json["busNames"]
    assert dumped["loadShapes"] == fixture_json["loadShapes"]
    assert dumped["lineCodes"] == fixture_json["lineCodes"]
    assert dumped["tccCurves"] == fixture_json["tccCurves"]
    assert dumped["passthrough"] == fixture_json["passthrough"]
    assert dumped["comments"] == fixture_json["comments"]
    assert dumped["limits"] == fixture_json["limits"]
    assert dumped["study"] == fixture_json["study"]
    assert dumped["voltageBases"] == fixture_json["voltageBases"]
    assert dumped["crs"] == fixture_json["crs"]
    assert dumped["xyCurves"] == fixture_json["xyCurves"]
    assert dumped["loadLevels"] == fixture_json["loadLevels"]
    assert dumped["activeLevel"] == fixture_json["activeLevel"]
    assert dumped["scenarios"] == fixture_json["scenarios"]
    assert dumped["sheet"] == fixture_json["sheet"]
    assert dumped["underlay"] == fixture_json["underlay"]
    # height, geo and geometry are optional on the wire: the frontend writes
    # them only when there is one.
    assert dumped["nodes"] == [
        {"height": None, "geo": None, **n} for n in fixture_json["nodes"]
    ], "node round trip drifted"
    assert dumped["edges"] == [{"geometry": None, **e} for e in fixture_json["edges"]]


def test_fixture_compiles_cleanly(fixture_json):
    circuit = Circuit.model_validate(fixture_json)
    assert not [i for i in validate(circuit) if i.severity == "error"]
    res = compile_circuit(circuit)
    assert not [i for i in res.issues if i.severity == "error"]
    # One command per element at minimum: circuit vsource, transformer,
    # line, breaker (as a switch line), load.
    joined = "\n".join(res.commands)
    for fragment in ("new circuit.", "new transformer.t1", "new line.ln1",
                     "new linecode.mtx601", "linecode=mtx601",
                     "new line.brk1", "new load.load1",
                     "new capacitor.cap1", "new generator.gen1",
                     "new loadshape.day24", "new loadshape.sun24",
                     "new pvsystem.pv1", "new storage.bat1",
                     "new transformer.reg1", "new regcontrol.reg1",
                     "new fuse.fu1", "new recloser.rec1", "new relay.rly1",
                     "new monitor.m1 element=line.ln1",
                     "new xycurve.vv_catb", "new capcontrol.cap1 capacitor=cap1",
                     "derlist=[pvsystem.pv1] mode=voltvar vvc_curve1=vv_catb"):
        assert fragment in joined.lower()


def test_node_terminals_matches_node_types():
    """Every fixed-terminal node type must declare its handles (busbars are
    dynamic and deliberately absent)."""
    from opendss_designer.core import model

    expected = set(model.NodeType.__args__) - {"busbar"}  # type: ignore[attr-defined]
    assert set(NODE_TERMINALS) == expected
