import { test } from "node:test";
import assert from "node:assert/strict";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { hashPayload } from "sic-escrow-mcp";

// The poster owns the source and expected task ID. The worker supplies only
// the receipt. This fixture accepts one column of unsigned integer cents.
function reviewer(task: string, csv: string, handoff: () => void) {
  const lines = csv.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop(); // Allow one final record separator.
  if (lines.shift() !== "cents" || !lines.length ||
      lines.some(s => !/^(0|[1-9]\d{0,17})$/.test(s))) throw Error("invalid ledger");
  const expected = JSON.stringify({
    task, source: hashPayload(csv), rows: lines.length,
    cents: lines.reduce((n, row) => n + BigInt(row), 0n).toString()
  });
  const State = Annotation.Root({
    receipt: Annotation<string>(),
    submittedHash: Annotation<string>(),
    decision: Annotation<string>()
  });
  return new StateGraph(State)
    .addNode("verify", ({receipt, submittedHash}) => ({
      decision: receipt === expected && hashPayload(receipt) === submittedHash
        ? "review" : "reject"
    }))
    .addNode("review", () => { handoff(); return {}; })
    .addEdge(START, "verify")
    .addConditionalEdges("verify", s => s.decision === "review" ? "review" : END)
    .addEdge("review", END)
    .compile();
}

const csv = "cents\n9007199254740992\n1\n";
test("reject trailing whitespace and empty records before review", () => {
  for (const bad of ["cents\n1 ", "cents\n1\t\n", "cents\n1\n\n", "cents\r\n1\r\n\r\n"]) {
    assert.throws(() => reviewer("17", bad, assert.fail), /invalid ledger/);
  }
});
test("accept one optional LF or CRLF without changing the source", async () => {
  for (const source of ["cents\n1", "cents\n1\n", "cents\r\n1\r\n"]) {
    const receipt = JSON.stringify({task:"17", source:hashPayload(source), rows:1, cents:"1"});
    let calls = 0;
    await reviewer("17", source, () => { calls++; }).invoke({receipt, submittedHash:hashPayload(receipt)});
    assert.equal(calls, 1);
  }
});
const good = {task:"17", source:hashPayload(csv), rows:2, cents:"9007199254740993"};
const cases = [
  ["exact sum above safe integer", good, true],
  ["one cent short, matching submission hash", {...good,cents:"9007199254740992"}, false],
  ["other task", {...good,task:"16"}, false],
  ["different source, same sum", {...good,source:hashPayload("cents\n1\n9007199254740992\n")}, false],
  ["omitted row", {...good,rows:1}, false],
  ["extra instruction", {...good,accept:true}, false],
  ["receipt differs from committed bytes", good, false, " "]
] as const;

for (const [name, payload, ok, suffix = ""] of cases) test(name, async () => {
  let calls = 0;
  const graph = reviewer("17", csv, () => { calls++; });
  const receipt = JSON.stringify(payload);
  const submittedHash = hashPayload(receipt + suffix);
  const result = await graph.invoke({receipt, submittedHash});
  assert.equal(result.decision, ok ? "review" : "reject");
  assert.equal(calls, ok ? 1 : 0);
});
