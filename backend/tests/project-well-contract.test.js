import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canTransitionProject, canTransitionWell, PROJECT_TRANSITIONS, WELL_TRANSITIONS } from "../src/utils/project-rules.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

 test("project and well routers are registered", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/index.js"), "utf8");
  assert.match(source, /import projectsRoutes from "\.\/projects\.routes\.js"/);
  assert.match(source, /import wellsRoutes from "\.\/wells\.routes\.js"/);
  assert.match(source, /router\.use\("\/projects", projectsRoutes\)/);
  assert.match(source, /router\.use\("\/wells", wellsRoutes\)/);
});

test("project routes enforce authentication, permissions, transactions and audit", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/projects.routes.js"), "utf8");
  assert.match(source, /router\.use\(authenticate\)/);
  assert.match(source, /projects\.read/);
  assert.match(source, /projects\.create/);
  assert.match(source, /projects\.update/);
  assert.match(source, /quotations\.approve/);
  assert.match(source, /status !== "ACCEPTED"/);
  assert.match(source, /UPDATE quotations SET status = 'CONVERTED'/);
  assert.match(source, /beginTransaction\(\)/);
  assert.match(source, /writeAudit/);
});

test("well routes enforce project permissions and audit without hard deletes", () => {
  const projects = fs.readFileSync(path.join(root, "src/routes/projects.routes.js"), "utf8");
  const wells = fs.readFileSync(path.join(root, "src/routes/wells.routes.js"), "utf8");
  assert.match(projects, /router\.post\("\/:projectId\/wells"/);
  assert.match(projects, /router\.get\("\/:projectId\/wells"/);
  assert.match(wells, /projects\.read/);
  assert.match(wells, /projects\.update/);
  assert.match(wells, /writeAudit/);
  assert.doesNotMatch(wells, /DELETE FROM wells/i);
});

test("project transitions allow the intended lifecycle and reject shortcuts", () => {
  assert.equal(canTransitionProject("PLANNED", "IN_PROGRESS"), true);
  assert.equal(canTransitionProject("IN_PROGRESS", "TESTING"), true);
  assert.equal(canTransitionProject("COMPLETED", "DELIVERED"), true);
  assert.equal(canTransitionProject("PLANNED", "DELIVERED"), false);
  assert.equal(canTransitionProject("DELIVERED", "IN_PROGRESS"), false);
  assert.deepEqual(PROJECT_TRANSITIONS.CANCELLED, []);
});

test("well transitions follow the construction lifecycle", () => {
  assert.equal(canTransitionWell("PLANNED", "DRILLING"), true);
  assert.equal(canTransitionWell("DRILLING", "CONSTRUCTION"), true);
  assert.equal(canTransitionWell("CONSTRUCTION", "CLEANING"), true);
  assert.equal(canTransitionWell("TESTING", "EQUIPPED"), true);
  assert.equal(canTransitionWell("PLANNED", "ACTIVE"), false);
  assert.equal(canTransitionWell("CLOSED", "ACTIVE"), false);
  assert.deepEqual(WELL_TRANSITIONS.CLOSED, []);
});
