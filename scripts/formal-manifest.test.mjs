import assert from "node:assert/strict";
import test from "node:test";
import { verifyManifest } from "./verify-formal.mjs";

test("formal/manifest.json matches mirrored TypeScript source files", () => {
  const count = verifyManifest();
  assert.equal(count, 4);
});
