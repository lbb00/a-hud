import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promotionSources, resolvePromotion } from "../dist/index.js";

function utcSeconds(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) / 1_000;
}

async function configEnv(content) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hud-promo-models-"));
  const configPath = path.join(directory, "config.json");
  await fs.writeFile(configPath, JSON.stringify(content), "utf8");
  return {
    AGENT_HUD_DATA_DIR: directory,
    AGENT_HUD_CONFIG: configPath,
    AGENT_HUD_NO_REMOTE: "1",
  };
}

test("matches a model-scoped window case-insensitively and hides it on other models", async () => {
  const env = await configEnv({
    shared: false,
    promotions: [
      {
        id: "agy-gemini-offpeak",
        label: "50%",
        platforms: ["antigravity"],
        models: ["Gemini"],
        timezone: "UTC",
        start: "22:00",
        end: "06:00",
      },
    ],
  });
  const windows = promotionSources(env).local;
  assert.deepEqual(windows[0].models, ["gemini"]);

  const activeNow = utcSeconds(2026, 12, 25, 23, 0);
  const gemini = resolvePromotion(windows, {
    platform: "antigravity",
    model: "Gemini 4 Hydrogen (Medium)",
    now: activeNow,
  });
  assert.equal(gemini.active, true);
  assert.equal(gemini.label, "50%");

  const peakNow = utcSeconds(2026, 12, 25, 12, 0);
  const pending = resolvePromotion(windows, {
    platform: "antigravity",
    model: "gemini-3.5-flash",
    now: peakNow,
  });
  assert.equal(pending.active, false);
  assert.equal(pending.changesAt, utcSeconds(2026, 12, 25, 22, 0));

  assert.equal(
    resolvePromotion(windows, {
      platform: "antigravity",
      model: "Claude Opus 5.5 (Medium)",
      now: activeNow,
    }),
    null,
  );
  assert.equal(
    resolvePromotion(windows, {
      platform: "antigravity",
      now: activeNow,
    }),
    null,
  );

  // Direct programmatic callers may pass un-normalized uppercase patterns.
  assert.equal(
    resolvePromotion(
      [{ id: "raw", label: "50%", models: ["Gemini"], start: "00:00", end: "00:00" }],
      { platform: "antigravity", model: "gemini-3.5-flash", now: activeNow },
    ).active,
    true,
  );
});

test("drops a window whose models field is present but unusable", async () => {
  for (const models of [[], ["", "   "], "gemini", [42]]) {
    const env = await configEnv({
      shared: false,
      promotions: [
        { id: "bad", label: "50%", models, start: "00:00", end: "23:59" },
      ],
    });
    assert.deepEqual(promotionSources(env).local, [], JSON.stringify(models));
  }
});
