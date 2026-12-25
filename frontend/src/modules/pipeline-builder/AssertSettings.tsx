/** The settings of a node that checks a table: its rules, and where the values of their names come from. */
import { useTranslation } from "react-i18next";

import type { RuleType } from "../../api/workflows";
import { RulesEditor } from "../../operations/rules/RulesEditor";
import { NameValues, type NodeValues } from "./Bindings";
import { NeededValues, Outputs } from "./DecisionSettings";
import { neededNames, rulesOf } from "./decisions";

export function AssertSettings({ values, types }: { values: NodeValues; types: RuleType[] | undefined }) {
  const { t } = useTranslation();
  const { node, reaching, settings, takes } = values;
  return (
    <>
      <RulesEditor
        key={node.id}
        rules={rulesOf(node)}
        use="assert"
        types={types?.map((item) => item.type)}
        columns={reaching.find((input) => input.port === "input")?.columns ?? []}
        onSave={(change) => settings((now) => ({ config: { ...now.config, checks: change(rulesOf(now)) } }))}
      />
      <NeededValues values={values} title={t("flow.valuesTitle")} hint={t("flow.namesHint")} />
      <NameValues key={`names ${node.id}`} values={values} except={neededNames(node, takes)} />
      <Outputs values={values} ports={["data", "report"]} />
    </>
  );
}
