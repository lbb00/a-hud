import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeAntigravityStatus,
  normalizeCursorStatus,
} from "../dist/index.js";

const state = {
  platform: "agent",
  sessionId: "session",
  cwd: "/fallback",
  transcriptPath: "",
  model: "",
  status: "idle",
  tools: [{ name: "Read", status: "completed" }],
  agents: [],
  plan: [],
  updatedAt: 0,
  turns: 0,
};

test("normalizes Cursor's documented live status fields without invented quota", () => {
  const facts = normalizeCursorStatus({
    cwd: "/cursor",
    model: {
      id: "cursor-model",
      display_name: "Composer 2",
      param_summary: "reasoning=high",
    },
    context_window: {
      used_percentage: 42,
      context_window_size: 200_000,
      total_input_tokens: 84_000,
    },
    autorun: true,
  }, { ...state, platform: "cursor", status: "working" }, 1_000);

  assert.equal(facts.platform, "cursor");
  assert.equal(facts.model, "Composer 2");
  assert.equal(facts.effort, "high");
  assert.equal(facts.context, 42);
  assert.equal(facts.status, "working");
  assert.deepEqual(facts.limits, []);
  assert.deepEqual(facts.resets, []);
});

test("maps a cached Cursor plan onto auto and api limits without inventing a missing pool", () => {
  const facts = normalizeCursorStatus({
    cwd: "/cursor",
    model: { display_name: "Grok 4.7" },
  }, { ...state, platform: "cursor" }, 1_000, {
    autoPercent: 0.71,
    apiPercent: null,
  });

  assert.deepEqual(facts.limits, [{ label: "auto", percent: 0.71 }]);
  assert.deepEqual(facts.resets, []);
});

test("normalizes Antigravity quota, VCS and live lifecycle", () => {
  const facts = normalizeAntigravityStatus({
    product: "antigravity",
    workspace: { current_dir: "/antigravity" },
    model: { display_name: "Gemini 3.5 Flash (High)" },
    context_window: {
      used_percentage: 14.24,
      context_window_size: 1_048_576,
      total_input_tokens: 88_244,
    },
    quota: {
      "gemini-weekly": {
        remaining_fraction: 0.9378,
        reset_time: "2026-08-04T07:50:32Z",
      },
    },
    agent_state: "tool_use",
    vcs: { type: "git", branch: "main", dirty: true },
    task_count: 2,
  }, { ...state, platform: "antigravity" }, 2_000);

  assert.equal(facts.platform, "antigravity");
  assert.equal(facts.effort, "high");
  assert.equal(facts.status, "working");
  assert.equal(facts.limits[0].label, "7d");
  assert.equal(Math.round(facts.limits[0].percent * 100), 622);
  assert.equal(facts.git.branch, "main");
  assert.equal(facts.git.dirty, true);
  assert.equal(facts.agents[0].type, "2 tasks");
});

test("renders both Antigravity model pools with active pool first, and ignores epoch-zero resets", () => {
  const sharedQuota = {
    "3p-5h": {
      remaining_fraction: 1,
      reset_time: "1970-01-01T00:00:00Z",
      reset_in_seconds: 0,
    },
    "3p-weekly": {
      remaining_fraction: 1,
      reset_time: "1970-01-01T00:00:00Z",
      reset_in_seconds: 0,
    },
    "gemini-weekly": {
      remaining_fraction: 0.98,
      reset_time: "2026-12-11T04:13:59Z",
      reset_in_seconds: 604_233,
    },
    "gemini-5h": {
      remaining_fraction: 0.97,
      reset_in_seconds: 17_433,
    },
  };

  const gemini = normalizeAntigravityStatus({
    product: "antigravity",
    model: { id: "Gemini 4 Hydrogen (Medium)", display_name: "Gemini 4 Hydrogen (Medium)" },
    quota: sharedQuota,
    agent_state: "authenticating",
  }, { ...state, platform: "antigravity" }, 1_000);

  assert.equal(gemini.status, "working");
  assert.deepEqual(
    gemini.limits.map((l) => `${l.group}:${l.label}`),
    ["G:5h", "G:7d", "C:5h", "C:7d"],
  );
  assert.equal(gemini.limits[0].windowSeconds, 18_000);
  assert.equal(gemini.limits[1].windowSeconds, 604_800);
  assert.equal(Math.round(gemini.limits[0].percent), 3);
  assert.equal(Math.round(gemini.limits[1].percent), 2);
  assert.deepEqual(gemini.resets, [
    { label: "5h", resetAt: 18_433, group: "G" },
    { label: "7d", resetAt: "2026-12-11T04:13:59Z", group: "G" },
  ]);

  const claude = normalizeAntigravityStatus({
    product: "antigravity",
    model: { id: "claude-opus-5-5-medium", display_name: "Claude Opus 5.5 (Medium)" },
    quota: sharedQuota,
    agent_state: "idle",
  }, { ...state, platform: "antigravity" }, 1_000);

  assert.equal(claude.status, "idle");
  assert.deepEqual(
    claude.limits.map((l) => `${l.group}:${l.label}`),
    ["C:5h", "C:7d", "G:5h", "G:7d"],
  );
  assert.deepEqual(claude.limits.map((l) => Math.round(l.percent)), [0, 0, 3, 2]);
  assert.deepEqual(claude.resets, [
    { label: "5h", resetAt: 18_433, group: "G" },
    { label: "7d", resetAt: "2026-12-11T04:13:59Z", group: "G" },
  ]);

  const bothActive = normalizeAntigravityStatus({
    product: "antigravity",
    model: { id: "Gemini 4 Hydrogen (Medium)", display_name: "Gemini 4 Hydrogen (Medium)" },
    quota: {
      ...sharedQuota,
      "3p-5h": {
        remaining_fraction: 0.85,
        reset_in_seconds: 7_200,
      },
      "3p-weekly": {
        remaining_fraction: 0.9,
        reset_time: "2026-12-12T05:00:00Z",
      },
    },
    agent_state: "idle",
  }, { ...state, platform: "antigravity" }, 1_000);

  assert.deepEqual(bothActive.resets, [
    { label: "5h", resetAt: 18_433, group: "G" },
    { label: "7d", resetAt: "2026-12-11T04:13:59Z", group: "G" },
    { label: "5h", resetAt: 8_200, group: "C" },
    { label: "7d", resetAt: "2026-12-12T05:00:00Z", group: "C" },
  ]);
});
