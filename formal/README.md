# Formal Verification

This directory holds machine-checked specifications for core `@agent-hud/provider`
invariants. Every proof and model is self-contained (Lean 4 core library and
standard SMT-LIB2 `QF_LIA`) with no external theorem-prover packages.

## Specifications

| File | Tool | What It Checks | Expected |
| --- | --- | --- | --- |
| [Promotions.lean](lean/Promotions.lean) | Lean 4.36.0 | Wall-clock interval positivity (`<= 1440` min), run-end chaining monotonicity/gap/coverage invariants, unbounded continuation (`none`), missing/empty `endpoint` and `model` narrowing (case-insensitive models), `disabled` and local-shadowing source precedence, active-over-pending priority | Zero warnings (`-DwarningAsError=true`), no forbidden constructs |
| [Lifecycle.lean](lean/Lifecycle.lean) | Lean 4.36.0 | `foldEvents` state transitions: `empty` is `idle`, `Stop` closes earlier running tools, `SessionEnd`/`SessionStart` close earlier running activity, subagents outlive `Stop`, `Stop` with `backgroundTasksRunning` stays `working`, `needsInput` (no tool/agent update, not `Stop`/`SessionEnd`) holds `waiting`, post-boundary running tool or subagent overrides to `working`, event order monotonicity | Zero warnings (`-DwarningAsError=true`), no forbidden constructs |
| [Oracle.lean](lean/Oracle.lean) | Lean 4.36.0 | Strict executable differential oracle importing the exact verified `Promotions` and `Lifecycle` definitions (fails non-zero on malformed input) | Matches every case in [vectors.json](vectors.json) |
| [hygiene_lock_toctou.smt2](smt/hygiene_lock_toctou.smt2) | Z3 | 4-step interleaved trace of `acquireHygieneLock` (`stat` → `stat` → `unlink` vs concurrent `open("wx")`) in `packages/provider/src/io.ts` | `sat` (witnesses real TOCTOU race) |
| [hygiene_lock_atomic.smt2](smt/hygiene_lock_atomic.smt2) | Z3 | Same 4-step interleaving when stale removal is guarded by atomic `unlink-if-inode-eq` and atomic replacement under non-reused inode/generation IDs | `unsat` (race ruled out within this 4-step interleaving) |

## Preventing Spec-vs-Code Drift

Keeping a proof green while TypeScript drifts away is the main risk of formal
methods in an application codebase. This repository uses three layered checks
with zero extra npm runtime or dev dependencies:

1. **Executable Lean 4 Differential Oracle ([Oracle.lean](lean/Oracle.lean) + [vectors.json](vectors.json))**:
   `npm run verify:formal` builds and runs `Oracle` directly from the proved
   Lean functions against `formal/vectors.json`. Meanwhile
   [formal-correspondence.test.mjs](../packages/provider/test/formal-correspondence.test.mjs)
   runs inside `npm test` (including CI) and checks the compiled
   `@agent-hud/provider` output against the exact same `formal/vectors.json`.
   Changing either the Lean model or the TypeScript implementation breaks parity
   immediately.
2. **Mirrored Source Fingerprint ([manifest.json](manifest.json))**:
   [formal-manifest.test.mjs](../scripts/formal-manifest.test.mjs) runs inside
   `npm test` (and CI across Ubuntu/macOS/Windows with no Lean/Z3 required) via
   `verifyManifest()`, verifying exact key sets, spec mappings, and SHA-256
   digests of `clock.ts`, `promotions.ts`, `store.ts`, and `io.ts`. Any edit to
   those files fails CI until the corresponding spec is reviewed and updated via
   `node scripts/verify-formal.mjs --update-manifest`.
3. **Seeded Property Testing ([formal-correspondence.test.mjs](../packages/provider/test/formal-correspondence.test.mjs))**:
   Runs deterministic randomized traces across DST transitions and all 11 hook
   event kinds against the real compiled provider and a reference fold matching
   `Lifecycle.lean` on every CI platform.

Alternative approaches for stricter coupling exist (for example, Aeneas/Charon
translation for Rust, Dafny/F* code extraction to JS, or `fast-check` stateful
model testing); for an existing TypeScript monorepo, pairing an executable Lean
oracle with shared vectors, a CI-enforced source manifest, and seeded property
tests avoids rewriting production code while catching both behavioral and
unreviewed source drift.

## Running Locally

Prerequisites for full theorem-prover and SMT verification:

- **Lean 4** via [elan](https://github.com/leanprover/elan) matching
  [lean-toolchain](lean/lean-toolchain) (`leanprover/lean4:v4.36.0`)
- **Z3** (`z3` on `PATH`, or `Z3_BIN=/path/to/z3`)

```bash
# Full check (manifest + anti-cheat scan + lake build + Lean oracle + Z3)
npm run verify:formal

# Fast cross-platform manifest-only check (no Lean/Z3 required; also runs in npm test)
node scripts/verify-formal.mjs --manifest-only
```

The runner rejects unknown CLI flags, tracks strings/chars while stripping Lean
comments, forbids `sorry`, `sorryAx`, `admit`, `axiom`, `unsafe`,
`implemented_by`, `@[extern]`, `native_decide`, `Lean.ofReduceBool`, and
`Lean.trustCompiler`, compiles with `-DwarningAsError=true`, executes the
compiled Lean `oracle` strictly against `formal/vectors.json`, and checks each
`.smt2` file with `z3` against its expected verdict (`sat` or `unsat`).

To refresh fingerprints after reviewing the formal specs for a mirrored source edit
(`--update-manifest` runs all Lean and Z3 checks first and writes `manifest.json`
only if everything passes):

```bash
node scripts/verify-formal.mjs --update-manifest
```

## Known Limitations & Findings

- **Advisory hygiene lock TOCTOU (`packages/provider/src/io.ts`)**: Z3 confirms
  that checking `before.dev/ino === current.dev/ino` before a path-based
  `fs.unlink(lockPath)` does not eliminate the race between the second `stat` and
  `unlink`. A contender paused there can delete another process's freshly created
  lock and admit concurrent sweeps. Comments in `io.ts` document this as
  best-effort narrowing rather than mutual exclusion; hardening the lock
  requires atomic identity-guarded removal or a generation-token design (and
  POSIX inode reuse must also be considered).
- **Abstraction boundaries**: `Promotions.lean` models normalized inputs (after
  `endpointHost()`, trimming, and `shared: false` / `enabled: false` folding into
  `disabled`) on minute/epoch timelines rather than formalizing the IANA
  timezone database; DST transitions are exercised via `Intl` in
  `formal-correspondence.test.mjs`. `MAX_CHAIN_STEPS = 64` in `clock.ts` is a
  concrete loop cap; `claude-holiday-2026.test.mjs` covers chaining past the
  8-day scan horizon, while exhaustion at 64 steps is not currently asserted.
- **Timestamp tie-breaking**: `Lifecycle.lean`'s `upsertActivity` prepends
  updated entries; `store.ts` sorts surviving entries by `updatedAt` descending,
  so the two agree for strictly increasing timestamps.
- **CI scope**: Existing CI runs layers 1 (TypeScript side), 2
  (`formal-manifest.test.mjs`), and 3 (property tests) on every platform;
  running Lean 4 and Z3 themselves currently happens via `npm run verify:formal`.
