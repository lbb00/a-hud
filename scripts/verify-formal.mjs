import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const leanDir = path.join(workspaceRoot, "formal", "lean");
const smtDir = path.join(workspaceRoot, "formal", "smt");
const vectorsPath = path.join(workspaceRoot, "formal", "vectors.json");
const manifestPath = path.join(workspaceRoot, "formal", "manifest.json");
const toolchainFile = path.join(leanDir, "lean-toolchain");

const MIRRORED_SOURCES = [
  { file: "packages/provider/src/promotions/clock.ts", spec: "formal/lean/Promotions.lean" },
  { file: "packages/provider/src/promotions.ts", spec: "formal/lean/Promotions.lean" },
  { file: "packages/provider/src/store.ts", spec: "formal/lean/Lifecycle.lean" },
  { file: "packages/provider/src/io.ts", spec: "formal/smt/hygiene_lock_toctou.smt2" },
];

const FORBIDDEN_LEAN_PATTERNS = [
  { name: "sorry", pattern: /\bsorry\b/u },
  { name: "sorryAx", pattern: /\bsorryAx\b/u },
  { name: "admit", pattern: /\badmit\b/u },
  { name: "axiom", pattern: /\baxiom\b/u },
  { name: "unsafe", pattern: /\bunsafe\b/u },
  { name: "implemented_by", pattern: /\bimplemented_by\b/u },
  { name: "extern", pattern: /@\[[^\]]*\bextern\b/u },
  { name: "native_decide", pattern: /\bnative_decide\b/u },
  { name: "Lean.ofReduceBool", pattern: /\bLean\.ofReduceBool\b/u },
  { name: "Lean.trustCompiler", pattern: /\bLean\.trustCompiler\b/u },
];

const SMT_EXPECTATIONS = new Map([
  ["hygiene_lock_toctou.smt2", "sat"],
  ["hygiene_lock_atomic.smt2", "unsat"],
]);

const KNOWN_FLAGS = new Set(["--manifest-only", "--update-manifest"]);
const DELIMITER_RE = /[|;,\r\n]/u;

function exeSuffix() {
  return process.platform === "win32" ? ".exe" : "";
}

function sha256File(relativePath) {
  const bytes = fs.readFileSync(path.join(workspaceRoot, relativePath));
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function buildManifest() {
  return {
    description:
      "SHA-256 fingerprints of TypeScript source files mirrored by formal specifications. Update only after reviewing the corresponding Lean/SMT spec.",
    sources: MIRRORED_SOURCES.map(({ file, spec }) => ({
      file,
      spec,
      sha256: sha256File(file),
    })),
  };
}

export function verifyManifest() {
  const current = buildManifest();
  assert.ok(
    fs.existsSync(manifestPath),
    "Missing formal/manifest.json (run node scripts/verify-formal.mjs --update-manifest)",
  );
  const recorded = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(
    Array.isArray(recorded.sources),
    true,
    "formal/manifest.json must contain a sources array",
  );
  const expectedFiles = new Set(current.sources.map((entry) => entry.file));
  const byFile = new Map();
  for (const entry of recorded.sources) {
    assert.ok(
      expectedFiles.has(entry.file),
      `formal/manifest.json contains unexpected entry: ${entry.file}`,
    );
    assert.equal(
      byFile.has(entry.file),
      false,
      `formal/manifest.json contains duplicate entry: ${entry.file}`,
    );
    byFile.set(entry.file, entry);
  }
  for (const entry of current.sources) {
    const prev = byFile.get(entry.file);
    assert.ok(prev, `formal/manifest.json is missing ${entry.file}`);
    assert.equal(
      prev.spec,
      entry.spec,
      `formal/manifest.json spec mismatch for ${entry.file}: expected ${entry.spec}, got ${prev.spec}`,
    );
    assert.equal(
      prev.sha256,
      entry.sha256,
      `Source drift detected in ${entry.file} (mirrored by ${entry.spec}). Review the formal spec and run: node scripts/verify-formal.mjs --update-manifest`,
    );
  }
  return current.sources.length;
}

function writeManifest() {
  const current = buildManifest();
  fs.writeFileSync(manifestPath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  process.stdout.write("manifest updated: formal/manifest.json\n");
}

function stripLeanComments(source) {
  let out = "";
  let i = 0;
  let blockDepth = 0;
  let inString = false;
  let inChar = false;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (blockDepth > 0) {
      if (ch === "/" && next === "-") {
        blockDepth += 1;
        i += 2;
      } else if (ch === "-" && next === "/") {
        blockDepth -= 1;
        i += 2;
      } else {
        if (ch === "\n") out += "\n";
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
      } else {
        if (ch === "\"") inString = false;
        i += 1;
      }
      continue;
    }
    if (inChar) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
      } else {
        if (ch === "'") inChar = false;
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "-") {
      blockDepth = 1;
      i += 2;
      continue;
    }
    if (ch === "-" && next === "-") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "\"") {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "'" && (next === "\\" || (source[i + 2] === "'" && next !== "'"))) {
      inChar = true;
      out += ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function resolveBinary(envKey, toolName, pinnedToolchain) {
  const explicit = process.env[envKey];
  if (explicit) {
    if (!fs.existsSync(explicit)) {
      throw new Error(`${envKey} points to a missing executable: ${explicit}`);
    }
    return explicit;
  }
  const binaryName = `${toolName}${exeSuffix()}`;
  if (pinnedToolchain) {
    const elanHome = process.env.ELAN_HOME || path.join(os.homedir(), ".elan");
    const folderName = pinnedToolchain.replaceAll("/", "--").replaceAll(":", "---");
    const candidate = path.join(elanHome, "toolchains", folderName, "bin", binaryName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return binaryName;
}

function runCommand(command, args, cwd, input, { stripTrailingNewline = true } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
  });
  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  const combined = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${result.status}):\n${combined}`,
    );
  }
  const stdout = stripTrailingNewline
    ? (result.stdout ?? "").replace(/\r?\n$/u, "")
    : (result.stdout ?? "");
  return { stdout, stderr: result.stderr ?? "", combined };
}

function assertSafeField(value, context) {
  const text = String(value);
  assert.equal(
    DELIMITER_RE.test(text),
    false,
    `${context} contains a protocol delimiter: ${JSON.stringify(text)}`,
  );
  assert.notEqual(
    text,
    "-",
    `${context} cannot equal the '-' sentinel`,
  );
  return text;
}

function formatOpt(value, context) {
  if (value === null || value === undefined) return "-";
  return assertSafeField(value, context);
}

function formatList(items, context) {
  return items.map((item, idx) => assertSafeField(item, `${context}[${idx}]`)).join(",");
}

function formatOccs(occurrences, context) {
  return occurrences
    .map((o, idx) =>
      `${assertSafeField(o.id, `${context}[${idx}].id`)},${o.startsAt},${o.endsAt}`,
    )
    .join(";");
}

function buildOracleQueries(vectors) {
  const queries = [];
  const expectations = [];

  for (const c of vectors.windowEndMinute) {
    queries.push(`WIN_END|${c.startMin}|${c.endMin}`);
    expectations.push({ label: `windowEndMinute:${c.id}`, expected: String(c.expected) });
  }
  for (const c of vectors.chainOccurrences) {
    queries.push(`CHAIN|${c.initialEnd}|${formatOccs(c.occurrences, `chainOccurrences:${c.id}`)}`);
    expectations.push({ label: `chainOccurrences:${c.id}`, expected: String(c.expected) });
  }
  for (const c of vectors.matchesScope) {
    const w = c.window;
    const q = c.query;
    const label = `matchesScope:${c.id}`;
    queries.push(
      `SCOPE|${formatList(w.platforms, `${label}.platforms`)}|${formatList(w.endpoints, `${label}.endpoints`)}|${formatList(w.models, `${label}.models`)}|${formatOpt(q.platform, `${label}.platform`)}|${formatOpt(q.endpoint, `${label}.endpoint`)}|${formatOpt(q.model, `${label}.model`)}`,
    );
    expectations.push({ label, expected: String(c.expected) });
  }
  for (const c of vectors.resolveList) {
    queries.push(`RESOLVE|${c.now}|${formatOccs(c.occurrences, `resolveList:${c.id}`)}`);
    expectations.push({ label: `resolveList:${c.id}`, expected: c.expected });
  }
  for (const c of vectors.mergeSources) {
    const label = `mergeSources:${c.id}`;
    queries.push(
      `MERGE|${formatList(c.local, `${label}.local`)}|${formatList(c.shared, `${label}.shared`)}|${formatList(c.disabled, `${label}.disabled`)}`,
    );
    expectations.push({ label, expected: c.expected.join(",") });
  }
  for (const c of vectors.lifecycle) {
    const label = `lifecycle:${c.id}`;
    const encoded = c.events
      .map((ev, idx) => [
        assertSafeField(ev.kind, `${label}.events[${idx}].kind`),
        ev.needsInput ? "1" : "0",
        ev.backgroundTasksRunning ? "1" : "0",
        formatOpt(ev.toolId, `${label}.events[${idx}].toolId`),
        ev.toolRunning ? "1" : "0",
        formatOpt(ev.agentId, `${label}.events[${idx}].agentId`),
        ev.agentRunning ? "1" : "0",
      ].join(","))
      .join(";");
    queries.push(`FOLD|${encoded}`);
    const expected = `${c.expectedStatus}|${c.expectedRunningTools.join(",")}|${c.expectedRunningAgents.join(",")}`;
    expectations.push({ label, expected });
  }
  return { queries, expectations };
}

function verifyLeanAndOracle() {
  const files = fs
    .readdirSync(leanDir)
    .filter((name) => name.endsWith(".lean"))
    .sort();
  assert.ok(files.length > 0, "Expected at least one Lean 4 specification");

  for (const name of files) {
    const code = stripLeanComments(fs.readFileSync(path.join(leanDir, name), "utf8"));
    for (const rule of FORBIDDEN_LEAN_PATTERNS) {
      assert.equal(
        rule.pattern.test(code),
        false,
        `formal/lean/${name} contains forbidden construct: ${rule.name}`,
      );
    }
  }

  const pinned = fs.readFileSync(toolchainFile, "utf8").trim();
  const lakeBin = resolveBinary("LAKE_BIN", "lake", pinned);
  const build = runCommand(lakeBin, ["build"], leanDir);
  assert.equal(
    /\bwarning:/u.test(build.combined),
    false,
    `lake build emitted warnings:\n${build.combined}`,
  );
  process.stdout.write(`lake build ok (${pinned}): formal/lean/\n`);

  const vectors = JSON.parse(fs.readFileSync(vectorsPath, "utf8"));
  const { queries, expectations } = buildOracleQueries(vectors);
  const oracleBin = path.join(leanDir, ".lake", "build", "bin", `oracle${exeSuffix()}`);
  const run = runCommand(oracleBin, [], leanDir, `${queries.join("\n")}\n`);
  const actualLines = expectations.length === 0 ? [] : run.stdout.split(/\r?\n/u);
  assert.equal(
    actualLines.length,
    expectations.length,
    `Oracle returned ${actualLines.length} lines for ${expectations.length} queries`,
  );
  for (let i = 0; i < expectations.length; i += 1) {
    assert.equal(
      actualLines[i],
      expectations[i].expected,
      `Lean oracle mismatch on ${expectations[i].label}: expected ${expectations[i].expected}, got ${actualLines[i]}`,
    );
  }
  process.stdout.write(`lean oracle ok (${expectations.length} shared vectors)\n`);
}

function verifySmt() {
  const files = fs
    .readdirSync(smtDir)
    .filter((name) => name.endsWith(".smt2"))
    .sort();
  assert.ok(files.length > 0, "Expected at least one SMT-LIB2 specification");

  const z3Bin = resolveBinary("Z3_BIN", "z3");
  for (const name of files) {
    const expected = SMT_EXPECTATIONS.get(name);
    assert.ok(expected, `Missing expected satisfiability for formal/smt/${name}`);
    const filePath = path.join(smtDir, name);
    const { stdout } = runCommand(z3Bin, [filePath], smtDir);
    const firstLine = stdout.split(/\r?\n/u, 1)[0]?.trim();
    assert.equal(
      firstLine,
      expected,
      `formal/smt/${name}: expected ${expected}, got ${firstLine}\n${stdout}`,
    );
    process.stdout.write(`z3 ok (${expected}): formal/smt/${name}\n`);
  }
}

function main() {
  const flags = process.argv.slice(2);
  for (const flag of flags) {
    assert.ok(KNOWN_FLAGS.has(flag), `Unknown argument: ${flag}`);
  }
  const manifestOnly = flags.includes("--manifest-only");
  const updateManifest = flags.includes("--update-manifest");
  assert.equal(
    manifestOnly && updateManifest,
    false,
    "--manifest-only and --update-manifest are mutually exclusive",
  );

  if (manifestOnly) {
    const count = verifyManifest();
    process.stdout.write(`manifest ok (${count} mirrored sources)\n`);
    return;
  }
  if (!updateManifest) {
    const count = verifyManifest();
    process.stdout.write(`manifest ok (${count} mirrored sources)\n`);
  }
  verifyLeanAndOracle();
  verifySmt();
  if (updateManifest) {
    writeManifest();
  }
  process.stdout.write("Formal verification passed\n");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
