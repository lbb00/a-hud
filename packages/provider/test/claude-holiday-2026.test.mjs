import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promotionSources, resolvePromotion } from "../dist/index.js";

/** Pacific Standard Time (UTC-8) applies throughout Dec 21, 2026 – Jan 3, 2027. */
function pstSeconds(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour + 8, minute) / 1_000;
}

async function claudeHolidayWindows() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hud-claude-holiday-"));
  const sources = promotionSources({ AGENT_HUD_DATA_DIR: directory });
  assert.equal(sources.sharedOrigin, "bundled");
  return sources.shared.filter((window) => window.group === "claude-holiday-2026");
}

test("Claude Holiday 2026 2x window is bundled and scoped to first-party Claude Code", async () => {
  const windows = await claudeHolidayWindows();
  assert.equal(windows.length, 3);
  for (const window of windows) {
    assert.equal(window.label, "2x");
    assert.equal(window.timezone, "America/Los_Angeles");
    assert.deepEqual(window.platforms, ["claude"]);
    assert.deepEqual(window.endpoints, ["api.anthropic.com"]);
  }
});

test("reports pending before 2026-12-21 11:00 PT and active through 2027-01-03 16:00 PT", async () => {
  const windows = await claudeHolidayWindows();

  const beforeStart = resolvePromotion(windows, {
    platform: "claude",
    endpoint: "https://api.anthropic.com",
    now: pstSeconds(2026, 12, 21, 10, 0),
  });
  assert.equal(beforeStart.active, false);
  assert.equal(beforeStart.label, "2x");
  assert.equal(beforeStart.changesAt, pstSeconds(2026, 12, 21, 11, 0));

  const endInstant = pstSeconds(2027, 1, 3, 16, 0);
  for (const [label, now] of [
    ["Dec 26 inside main entry", pstSeconds(2026, 12, 26, 12, 0)],
    ["Dec 31 year boundary", pstSeconds(2026, 12, 31, 23, 30)],
    ["Jan 3 final day", pstSeconds(2027, 1, 3, 15, 0)],
  ]) {
    const status = resolvePromotion(windows, {
      platform: "claude",
      endpoint: "https://api.anthropic.com",
      now,
    });
    assert.equal(status.active, true, label);
    assert.equal(status.label, "2x", label);
    assert.equal(status.changesAt, endInstant, label);
  }

  assert.equal(
    resolvePromotion(windows, {
      platform: "claude",
      endpoint: "https://api.anthropic.com",
      now: endInstant,
    }),
    null,
  );
});

test("hides Claude Holiday 2026 2x on other hosts, proxies, and unstated endpoints", async () => {
  const windows = await claudeHolidayWindows();
  const during = pstSeconds(2026, 12, 26, 12, 0);

  for (const platform of ["codex", "pi", "antigravity", "cursor"]) {
    assert.equal(
      resolvePromotion(windows, {
        platform,
        endpoint: "https://api.anthropic.com",
        now: during,
      }),
      null,
      platform,
    );
  }
  assert.equal(
    resolvePromotion(windows, {
      platform: "claude",
      endpoint: "https://api.deepseek.com/v1",
      now: during,
    }),
    null,
  );
  assert.equal(
    resolvePromotion(windows, {
      platform: "claude",
      now: during,
    }),
    null,
  );
});
