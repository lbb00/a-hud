import assert from "node:assert/strict";
import test from "node:test";
import { renderSnapshot } from "../dist/render.js";

function baseSnapshot(resets) {
  return {
    platform: "antigravity",
    model: "Gemini",
    effort: "",
    project: "",
    cwd: "",
    totalInput: null,
    contextSize: null,
    turns: 0,
    context: null,
    limits: [],
    resets,
    git: null,
    cost: null,
    linesAdded: null,
    linesRemoved: null,
    tools: [],
    agents: [],
    plan: [],
  };
}

test("groups dual-pool resets by pool prefix without dropping the inactive pool", () => {
  const future = new Date();
  future.setDate(future.getDate() + 2);
  const epoch = future.getTime() / 1_000;
  const output = renderSnapshot(baseSnapshot([
    { label: "5h", resetAt: epoch, group: "G" },
    { label: "7d", resetAt: epoch, group: "G" },
    { label: "5h", resetAt: epoch, group: "C" },
  ]), { colors: false, width: 120, activity: false });
  assert.match(output, /↻G\d{2}:\d{2}\/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\d{2}:\d{2} C\d{2}:\d{2}$/);
});

test("omits a pool whose reset times are unparseable instead of printing an empty prefix", () => {
  const future = new Date();
  future.setDate(future.getDate() + 2);
  const epoch = future.getTime() / 1_000;
  const output = renderSnapshot(baseSnapshot([
    { label: "5h", resetAt: "not-a-date", group: "G" },
    { label: "5h", resetAt: epoch, group: "C" },
  ]), { colors: false, width: 120, activity: false });
  assert.match(output, /↻C\d{2}:\d{2}$/);
});

test("keeps ungrouped resets free of pool prefixes", () => {
  const future = new Date();
  future.setDate(future.getDate() + 2);
  const epoch = future.getTime() / 1_000;
  const output = renderSnapshot(baseSnapshot([
    { label: "5h", resetAt: epoch },
    { label: "7d", resetAt: epoch },
  ]), { colors: false, width: 120, activity: false });
  assert.match(output, /↻\d{2}:\d{2}\/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\d{2}:\d{2}$/);
});
