import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI_PATH = path.join(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  "dist",
  "cli.js",
);

async function modelConfigWorkspace() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hud-agy-promo-"));
  const configPath = path.join(directory, "config.json");
  await fs.writeFile(configPath, JSON.stringify({
    shared: false,
    promotions: [
      {
        id: "agy-gemini-offpeak",
        label: "50%",
        platforms: ["antigravity"],
        models: ["gemini"],
        start: "00:00",
        end: "00:00",
      },
    ],
  }), "utf8");
  return { directory, configPath };
}

test("Antigravity statusline applies model-scoped promotions only to matching models", async (t) => {
  const { directory, configPath } = await modelConfigWorkspace();
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const run = (model) => spawnSync(process.execPath, [CLI_PATH, "statusline"], {
    encoding: "utf8",
    input: JSON.stringify({
      product: "antigravity",
      session_id: "agy-model-promo",
      conversation_id: "agy-model-promo",
      cwd: directory,
      terminal_width: 120,
      model,
      agent_state: "idle",
    }),
    env: {
      ...process.env,
      AGENT_HUD_DATA_DIR: directory,
      AGENT_HUD_CONFIG: configPath,
      AGENT_HUD_NO_REMOTE: "1",
      COLUMNS: "120",
      NO_COLOR: "",
    },
  });

  const gemini = run({ id: "Gemini 4 Hydrogen (Medium)", display_name: "Gemini 4 Hydrogen (Medium)" });
  assert.equal(gemini.status, 0, gemini.stderr);
  assert.match(gemini.stdout.split("\n")[0], /\u001b\[32m%50%\u001b\[0m/);

  const claude = run({ id: "claude-opus-5-5-medium", display_name: "Claude Opus 5.5 (Medium)" });
  assert.equal(claude.status, 0, claude.stderr);
  assert.doesNotMatch(claude.stdout.split("\n")[0], /%50%/);
});

test("promotions diagnostic supports --model filtering", async (t) => {
  const { directory, configPath } = await modelConfigWorkspace();
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const run = (args) => spawnSync(process.execPath, [CLI_PATH, "promotions", ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      AGENT_HUD_DATA_DIR: directory,
      AGENT_HUD_CONFIG: configPath,
      AGENT_HUD_NO_REMOTE: "1",
    },
  });

  const matched = run(["--platform", "antigravity", "--model", "Gemini 4 Hydrogen"]);
  assert.equal(matched.status, 0, matched.stderr);
  assert.match(matched.stdout, /models gemini/);
  assert.match(matched.stdout, /filter: platform antigravity; .*model Gemini 4 Hydrogen/);
  assert.match(matched.stdout, /now: agy-gemini-offpeak active/);

  const excluded = run(["--platform", "antigravity", "--model", "Claude Opus 5.5"]);
  assert.equal(excluded.status, 0, excluded.stderr);
  assert.match(excluded.stdout, /now: no window active or upcoming/);
});
