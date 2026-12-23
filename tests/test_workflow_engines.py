"""The engine of a workflow's nodes in a project: general -> project -> workflow -> dataset or node."""

import pytest

from databroom_gui.projects import manifest as mf
from tests.test_workflow_runs import (by_node, data_dir, datasets, get, inputs, ok, out_dir, put,  # noqa: F401
                                      run, runs, totals, totals_of)


def set_project(api, engine):
    return ok(api.patch("/api/project", json={"engine": engine}))


def changed(api, workflow, own=None, **nodes):
    document = get(api, workflow["id"])["document"]
    if own is not None:
        document["execution"]["engine"] = own
    for item in document["definition"]["nodes"]:
        if item["id"] in nodes:
            item["config"]["engine"] = nodes[item["id"]]
    return put(api, get(api, workflow["id"]), document)


def engines(result):
    return {name: item["engine"] for name, item in by_node(result).items()}


def test_a_new_project_sets_no_engine_and_an_old_one_keeps_its_own(api, tmp_path):
    state = ok(api.post("/api/projects", json={"parent": str(tmp_path), "name": "New"}))
    assert "engine" not in state["manifest"]["settings"]
    old = dict(mf.new_manifest("Old", {}), settings={"engine": "auto"})
    assert mf.validate(old)["settings"] == {"engine": "auto"}


def test_each_level_applies_until_a_closer_one_sets_another(api, totals):  # noqa: F811
    assert totals["document"]["execution"]["engine"] == "inherit"
    assert totals["engines"]["joined"] == {"engine": "auto", "level": "general"}
    assert set(engines(ok(run(api, totals, engine="polars"))).values()) == {"polars"}
    set_project(api, "pandas")
    assert get(api, totals["id"])["engines"]["joined"] == {"engine": "pandas", "level": "project"}
    assert set(engines(ok(run(api, totals, engine="polars"))).values()) == {"pandas"}
    own = changed(api, totals, "polars")
    assert own["engines"]["joined"] == {"engine": "polars", "level": "workflow"}
    assert set(engines(ok(run(api, own))).values()) == {"polars"}
    node = changed(api, own, joined="pandas")
    assert node["engines"]["joined"] == {"engine": "pandas", "level": "node"}
    result = ok(run(api, node))
    assert (engines(result)["s_loans"], engines(result)["joined"], engines(result)["by_segment"]) == (
        "polars", "pandas", "polars")
    assert [item["node"] for item in by_node(result)["joined"]["conversions"]] == ["s_loans", "s_clients"]
    assert totals_of(api, node, result) == [["Commercial", 200], ["Retail", 300]]


def test_the_engine_of_a_dataset_is_that_of_its_source(api, totals, datasets):  # noqa: F811
    ok(api.put(f"/api/datasets/{datasets['clients']}/source", json={"engine": "polars"}))
    assert get(api, totals["id"])["engines"]["s_clients"] == {"engine": "polars", "level": "dataset"}
    result = ok(run(api, totals))
    assert (engines(result)["s_clients"], engines(result)["joined"]) == ("polars", "pandas")
    assert by_node(result)["joined"]["conversions"] == [
        {"port": "right", "node": "s_clients", "from": "polars", "to": "pandas", "rows": 2}]


def test_what_reaches_a_node_says_its_engine_and_the_one_it_works_in(api, totals, datasets):  # noqa: F811
    ok(api.put(f"/api/datasets/{datasets['clients']}/source", json={"engine": "polars"}))
    found = ok(inputs(api, totals, "joined"))
    assert ([item["engine"] for item in found["inputs"]], found["engine"]) == (["pandas", "polars"], "pandas")
    own = changed(api, totals, joined="polars")
    assert ok(inputs(api, own, "joined"))["engine"] == "polars"
    general = ok(api.get(f"/api/workflows/{totals['id']}/nodes/by_segment/inputs", params={"engine": "pandas"}))
    assert (general["inputs"][0]["engine"], general["engine"]) == ("polars", "pandas")


def test_another_engine_makes_a_run_old(api, totals):  # noqa: F811
    ok(run(api, totals))
    assert runs(api, totals)[0]["stale"] is False
    set_project(api, "polars")
    assert runs(api, totals)[0]["stale"] is True
    ok(run(api, totals))
    changed(api, totals, by_segment="pandas")
    assert runs(api, totals)[0]["stale"] is True


def test_the_engine_of_the_project_is_kept_and_applies_to_its_datasets(api, datasets):  # noqa: F811
    shown = f"/api/datasets/{datasets['loans']}/preview"
    before = ok(api.get(shown))
    assert before["engine"] == "pandas"
    state = set_project(api, "polars")
    assert state["manifest"]["settings"] == {"engine": "polars"} and state["dirty"]
    after = ok(api.get(shown))
    assert after["engine"] == "polars" and after["rows"] == before["rows"]
    ok(api.post("/api/project/save"))
    path = state["path"]
    ok(api.post("/api/project/close", json={}))
    assert ok(api.post("/api/projects/open", json={"path": path}))["manifest"]["settings"] == {"engine": "polars"}
    assert set_project(api, "inherit")["manifest"]["settings"] == {}
    assert ok(api.get(shown))["engine"] == "pandas"


def test_a_wrong_engine_is_refused(api, totals):  # noqa: F811
    assert api.patch("/api/project", json={"engine": "dask"}).status_code == 422
    assert run(api, totals, engine="dask").status_code == 422
    wrong = changed(api, totals, joined="dask")
    assert [issue["code"] for issue in wrong["graph"]["issues"]] == ["workflow_invalid_config"]
    assert wrong["engines"] == {}


@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_an_exported_workflow_keeps_the_engine_of_its_datasets(api, totals, datasets, out_dir, engine):  # noqa: F811
    from databroom import workflow as core_workflow

    ok(api.put(f"/api/datasets/{datasets['clients']}/source", json={"engine": engine}))
    ok(api.post(f"/api/workflows/{totals['id']}/export", json={"folder": str(out_dir), "name": "t"}))
    result = core_workflow.run_workflow(core_workflow.load_workflow(out_dir / "t.json"), base_dir=out_dir)
    assert result.nodes["s_clients"].engine == engine
