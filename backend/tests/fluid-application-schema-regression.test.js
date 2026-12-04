import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("fluid application schema accepts and requires wellId", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/operations.routes.js"), "utf8");
  const match = source.match(/const fluidApplicationSchema = z\.object\(\{([\s\S]*?)\}\)\.strict\(\);/);
  assert.ok(match, "fluidApplicationSchema declaration must exist");
  assert.match(match[1], /wellId:\s*idSchema/, "wellId must be a required positive ID");
});

test("fluid application route persists the well association", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/operations.routes.js"), "utf8");
  assert.match(source, /if \(!v\.wellId\) return res\.status\(400\)/);
  assert.match(source, /wellId: v\.wellId/);
  assert.match(source, /INSERT INTO fluid_applications \(inventory_movement_id, well_id/);
});
