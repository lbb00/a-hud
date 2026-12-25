import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  foldEvents,
  promotionSources,
  resolvePromotion,
  sharedCachePath,
  sharedPromotionsUrl,
} from "../dist/index.js";
import { occurrencesFor, runEnd } from "../dist/promotions/clock.js";

const vectorsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../formal/vectors.json",
);

const EVENT_TYPE_MAP = {
  sessionStart: "SessionStart",
  userPromptSubmit: "UserPromptSubmit",
  preToolUse: "PreToolUse",
  postToolUse: "PostToolUse",
  postToolUseFailure: "PostToolUseFailure",
  subagentStop: "SubagentStop",
  preInvocation: "PreInvocation",
  postInvocation: "PostInvocation",
  stop: "Stop",
  sessionEnd: "SessionEnd",
  other: "Notification",
};

const WORKING_TYPES = new Set([
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "SubagentStop",
  "PreInvocation",
  "PostInvocation",
]);

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hhmm(minutes) {
  assert.ok(minutes >= 0 && minutes < 1440, `minute out of range: ${minutes}`);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function utcSeconds(year, month, day, minuteOfDay) {
  return Date.UTC(year, month - 1, day, 0, minuteOfDay) / 1_000;
}

/** Reference lifecycle fold mirroring formal/lean/Lifecycle.lean. */
function referenceLifecycleFold(events) {
  let status = "idle";
  let lastEnd = -1;
  let lastStart = -1;
  let lastWaiting = -1;
  let lastStop = -1;
  let tools = [];
  let agents = [];

  for (let order = 0; order < events.length; order += 1) {
    const ev = events[order];
    if (WORKING_TYPES.has(ev.type)) status = "working";
    if (ev.type === "SessionStart") lastStart = order;
    if (ev.needsInput) {
      status = "waiting";
      lastWaiting = order;
    }
    if (ev.type === "Stop") {
      status = ev.backgroundTasksRunning ? "working" : "idle";
      lastStop = order;
    }
    if (ev.type === "SessionEnd") {
      status = "idle";
      lastEnd = order;
    }
    if (ev.tool) {
      tools = [
        { id: ev.tool.id, running: ev.tool.status === "running", order },
        ...tools.filter((entry) => entry.id !== ev.tool.id),
      ];
    }
    if (ev.agent) {
      agents = [
        { id: ev.agent.id, running: ev.agent.status === "running", order },
        ...agents.filter((entry) => entry.id !== ev.agent.id),
      ];
    }
  }

  const runningTools = tools
    .filter((e) => e.running && !(e.order < lastStart || e.order <= lastEnd || e.order < lastStop));
  const runningAgents = agents
    .filter((e) => e.running && !(e.order < lastStart || e.order <= lastEnd));
  const boundary = Math.max(lastEnd, lastStart - 1, lastWaiting);
  if (
    runningTools.some((e) => e.order > boundary) ||
    runningAgents.some((e) => e.order > boundary)
  ) {
    status = "working";
  }
  return {
    status,
    runningTools: runningTools.map((e) => e.id),
    runningAgents: runningAgents.map((e) => e.id),
  };
}

test("matches shared formal/vectors.json verified by the Lean 4 oracle", async (t) => {
  const vectors = JSON.parse(await fs.readFile(vectorsPath, "utf8"));

  for (const c of vectors.windowEndMinute) {
    const window = {
      id: c.id,
      label: "2x",
      timezone: "UTC",
      start: hhmm(c.startMin),
      end: hhmm(c.endMin),
    };
    const anchor = utcSeconds(2026, 6, 15, c.startMin);
    const occ = occurrencesFor(window, anchor).find(
      (entry) => entry.startsAt === anchor,
    );
    assert.ok(occ, `windowEndMinute:${c.id}: missing anchor occurrence`);
    assert.equal(
      (occ.endsAt - utcSeconds(2026, 6, 15, 0)) / 60,
      c.expected,
      `windowEndMinute:${c.id}`,
    );
  }

  for (const c of vectors.chainOccurrences) {
    const active = {
      window: { id: "seed", label: "2x", timezone: "UTC", start: "00:00", end: "01:00" },
      startsAt: 0,
      endsAt: c.initialEnd,
    };
    const occurrences = c.occurrences.map((o) => ({
      window: { id: o.id, label: "2x", timezone: "UTC", start: "00:00", end: "01:00" },
      startsAt: o.startsAt,
      endsAt: o.endsAt,
    }));
    assert.equal(
      runEnd(occurrences, active, 0, { horizon: false }),
      c.expected,
      `chainOccurrences:${c.id}`,
    );
  }

  for (const c of vectors.matchesScope) {
    const now = Date.UTC(2026, 11, 25, 12, 0) / 1_000;
    const window = {
      id: c.window.id,
      label: "2x",
      timezone: "UTC",
      start: "00:00",
      end: "00:00",
      ...(c.window.platforms.length ? { platforms: c.window.platforms } : {}),
      ...(c.window.endpoints.length ? { endpoints: c.window.endpoints } : {}),
      ...(c.window.models.length ? { models: c.window.models } : {}),
    };
    const result = resolvePromotion([window], {
      platform: c.query.platform ?? undefined,
      endpoint: c.query.endpoint ?? undefined,
      model: c.query.model ?? undefined,
      now,
    });
    assert.equal(result !== null, c.expected, `matchesScope:${c.id}`);
  }

  for (const c of vectors.resolveList) {
    const base = Date.UTC(2026, 6, 15, 0, 0) / 1_000;
    const windows = c.occurrences.map((o) => ({
      id: o.id,
      label: "2x",
      timezone: "UTC",
      start: hhmm(o.startsAt),
      end: hhmm(o.endsAt),
      from: "2026-07-15",
      until: "2026-07-15",
    }));
    const result = resolvePromotion(windows, { now: base + c.now * 60 });
    let actual = "none";
    if (result) {
      actual = result.active
        ? `active:${result.id}`
        : `pending:${result.id}:${(result.changesAt - base) / 60}`;
    }
    assert.equal(actual, c.expected, `resolveList:${c.id}`);
  }

  for (const c of vectors.mergeSources) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hud-merge-vec-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const configPath = path.join(directory, "config.json");
    const env = {
      HOME: directory,
      AGENT_HUD_DATA_DIR: directory,
      AGENT_HUD_CONFIG: configPath,
      AGENT_HUD_NO_REMOTE: "1",
    };
    const sharedPath = sharedCachePath(env);
    await fs.mkdir(path.dirname(sharedPath), { recursive: true });
    await fs.writeFile(
      configPath,
      JSON.stringify({
        shared: true,
        disabled: c.disabled,
        promotions: c.local.map((id) => ({
          id,
          label: "L",
          timezone: "UTC",
          start: "00:00",
          end: "00:00",
        })),
      }),
      "utf8",
    );
    await fs.writeFile(
      sharedPath,
      JSON.stringify({
        fetchedAt: Math.floor(Date.now() / 1_000),
        url: sharedPromotionsUrl(env),
        source: sharedPromotionsUrl(env),
        document: {
          promotions: c.shared.map((id) => ({
            id,
            label: "S",
            timezone: "UTC",
            start: "00:00",
            end: "00:00",
          })),
        },
      }),
      "utf8",
    );
    const sources = promotionSources(env);
    const mergedIds = [...sources.local, ...sources.shared].map((w) => w.id);
    assert.deepEqual(mergedIds, c.expected, `mergeSources:${c.id}`);
  }

  for (const c of vectors.lifecycle) {
    const events = c.events.map((ev, index) => ({
      v: 1,
      platform: "claude",
      sessionId: `vec-${c.id}`,
      type: EVENT_TYPE_MAP[ev.kind],
      at: 1_000 + index * 1_000,
      needsInput: Boolean(ev.needsInput),
      backgroundTasksRunning: Boolean(ev.backgroundTasksRunning),
      ...(ev.toolId
        ? { tool: { id: ev.toolId, name: "Bash", status: ev.toolRunning ? "running" : "completed" } }
        : {}),
      ...(ev.agentId
        ? { agent: { id: ev.agentId, name: "worker", status: ev.agentRunning ? "running" : "completed" } }
        : {}),
    }));
    const state = foldEvents(events, 1_000 + c.events.length * 1_000 + 500);
    assert.equal(state.status, c.expectedStatus, `lifecycle:${c.id}:status`);
    assert.deepEqual(
      state.tools.filter((entry) => entry.status === "running").map((entry) => entry.id),
      c.expectedRunningTools,
      `lifecycle:${c.id}:tools`,
    );
    assert.deepEqual(
      state.agents.filter((entry) => entry.status === "running").map((entry) => entry.id),
      c.expectedRunningAgents,
      `lifecycle:${c.id}:agents`,
    );
  }
});

test("occurrencesFor and runEnd preserve interval positivity, monotonicity, and DST bounds", () => {
  const rng = mulberry32(0x20261225);
  const zones = ["UTC", "America/Los_Angeles", "Europe/Berlin"];
  const anchors = [
    Date.UTC(2026, 2, 8, 10, 0) / 1_000, // US spring-forward
    Date.UTC(2026, 10, 1, 9, 0) / 1_000, // US fall-back
    Date.UTC(2026, 11, 25, 12, 0) / 1_000, // Holiday window
    Date.UTC(2027, 0, 1, 0, 0) / 1_000, // Year boundary
  ];

  for (let i = 0; i < 80; i += 1) {
    const startMin = Math.floor(rng() * 1440);
    const endMin = i % 10 === 0 ? startMin : Math.floor(rng() * 1440);
    const timezone = zones[i % zones.length];
    const now = anchors[i % anchors.length] + Math.floor(rng() * 86_400);
    const window = {
      id: `w-${i}`,
      label: "2x",
      timezone,
      start: hhmm(startMin),
      end: hhmm(endMin),
    };
    const occurrences = occurrencesFor(window, now);
    assert.ok(occurrences.length > 0);
    for (const occ of occurrences) {
      assert.ok(occ.startsAt < occ.endsAt, `${window.id}: startsAt >= endsAt`);
      // Across a fall-back DST transition, a 24h wall-clock interval can span 25h.
      assert.ok(
        occ.endsAt - occ.startsAt <= 25 * 3600,
        `${window.id}: duration exceeded 25h (${occ.endsAt - occ.startsAt}s)`,
      );
      const end = runEnd(occurrences, occ, now);
      if (end !== null) {
        assert.ok(end >= occ.endsAt, `${window.id}: runEnd shrank below active.endsAt`);
      }
    }
  }
});

test("unbounded 24-hour window resolves to null changesAt instead of inventing a date", () => {
  const now = Date.UTC(2026, 5, 15, 12, 0) / 1_000;
  const result = resolvePromotion(
    [
      {
        id: "always-on",
        label: "2x",
        timezone: "UTC",
        start: "00:00",
        end: "00:00",
      },
    ],
    { now },
  );
  assert.deepEqual(result, {
    id: "always-on",
    label: "2x",
    active: true,
    changesAt: null,
  });
});

test("foldEvents matches the Lean 4 reference lifecycle model across all 11 event kinds", () => {
  const rng = mulberry32(0x1f1ce9c1);
  const kinds = Object.values(EVENT_TYPE_MAP);

  for (let trial = 0; trial < 300; trial += 1) {
    const length = Math.floor(rng() * 18);
    const events = [];
    const baseAt = 1_700_000_000_000;

    for (let i = 0; i < length; i += 1) {
      const type = kinds[Math.floor(rng() * kinds.length)];
      const needsInput = rng() < 0.15;
      const backgroundTasksRunning = type === "Stop" && rng() < 0.35;
      const event = {
        v: 1,
        platform: "claude",
        sessionId: "formal-session",
        type,
        at: baseAt + i * 1_000,
        needsInput,
        backgroundTasksRunning,
      };
      if (type === "PreToolUse" || rng() < 0.25) {
        event.tool = {
          id: `t-${Math.floor(rng() * 4)}`,
          name: "Bash",
          status: rng() < 0.6 ? "running" : "completed",
        };
      }
      if (rng() < 0.25) {
        event.agent = {
          id: `a-${Math.floor(rng() * 3)}`,
          name: "sub",
          status: rng() < 0.6 ? "running" : "completed",
        };
      }
      events.push(event);
    }

    const now = baseAt + length * 1_000 + 500;
    const state = foldEvents(events, now);
    const expected = referenceLifecycleFold(events);
    assert.equal(state.status, expected.status, `trial ${trial}: status mismatch`);
    assert.deepEqual(
      state.tools.filter((entry) => entry.status === "running").map((entry) => entry.id),
      expected.runningTools,
      `trial ${trial}: running tools mismatch`,
    );
    assert.deepEqual(
      state.agents.filter((entry) => entry.status === "running").map((entry) => entry.id),
      expected.runningAgents,
      `trial ${trial}: running agents mismatch`,
    );
  }
});
