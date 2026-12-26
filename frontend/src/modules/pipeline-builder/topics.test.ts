import { describe, expect, it } from "vitest";

import wiki from "../../../../docs/wiki/pipeline-builder/wiki.json";
import i18n from "../../i18n";
import { makeProject } from "../../test/fakeApi";
import { WORKFLOW_CATALOG } from "../../test/fakeWorkflows";
import { nodeFamilies } from "./families";
import { nodeTopic } from "./topics";

describe("the guide of the Pipeline Builder", () => {
  // that it explains every kind of node of Core is in tests/test_wiki.py
  it("explains each menu and what each one puts on the canvas", () => {
    const families = nodeFamilies(i18n.t, {
      catalog: WORKFLOW_CATALOG, operations: [], manifest: makeProject("Ventas").manifest, own: undefined, tables: [],
    });
    const nodes = families.flatMap(({ entries }) => entries.map(({ kind, name }) => nodeTopic({ kind, config: { operation: name } })));
    expect(nodes).toEqual(expect.arrayContaining(["node.if", "node.output", "node.group"]));
    const wanted = [...families.map(({ id }) => `menu.${id}`), ...nodes, "connection"];
    expect(wanted.filter((topic) => !(topic in wiki.topics))).toEqual([]);
  });
});
