import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canTransitionStudy, canTransitionReport, nextStudyPointCode, studyCodeForId } from "../src/utils/study-rules.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("study and report routers are registered", () => {
  const index = read("src/routes/index.js");
  assert.match(index, /import studiesRoutes from "\.\/studies\.routes\.js"/);
  assert.match(index, /import studyReportsRoutes from "\.\/study-reports\.routes\.js"/);
  assert.match(index, /router\.use\(studiesRoutes\)/);
  assert.match(index, /router\.use\(studyReportsRoutes\)/);
});

test("study routes use existing SOIL-MEX tables and permission middleware", () => {
  const source = read("src/routes/studies.routes.js");
  for (const table of ["localization_studies", "study_visits", "study_points", "study_images"]) assert.match(source, new RegExp(table));
  for (const permission of ["studies.create", "studies.read", "studies.update", "studies.images.upload"]) assert.match(source, new RegExp(permission.replaceAll(".", "\\.")));
  assert.match(source, /router\.post\("\/study-points\/:pointId\/images"/);
  assert.match(source, /sha256/);
  assert.match(source, /isValidImageBuffer/);
});

test("report routes use existing report table, approval permissions and PDF generation", () => {
  const source = read("src/routes/study-reports.routes.js");
  assert.match(source, /study_reports/);
  assert.match(source, /studies\.reports\.manage/);
  assert.match(source, /studies\.reports\.approve/);
  assert.match(source, /generateStudyReportPdf/);
  assert.match(source, /IN_REVIEW/);
});

test("study lifecycle rejects skipping technical stages", () => {
  assert.equal(canTransitionStudy("SCHEDULED", "IN_FIELD"), true);
  assert.equal(canTransitionStudy("IN_FIELD", "IN_ANALYSIS"), true);
  assert.equal(canTransitionStudy("IN_ANALYSIS", "REPORTED"), true);
  assert.equal(canTransitionStudy("SCHEDULED", "APPROVED"), false);
  assert.equal(canTransitionStudy("APPROVED", "IN_FIELD"), false);
});

test("report lifecycle requires review before approval", () => {
  assert.equal(canTransitionReport("DRAFT", "IN_REVIEW"), true);
  assert.equal(canTransitionReport("IN_REVIEW", "APPROVED"), true);
  assert.equal(canTransitionReport("DRAFT", "APPROVED"), false);
  assert.equal(canTransitionReport("APPROVED", "DRAFT"), false);
});

test("study codes and point codes are deterministic and readable", () => {
  assert.equal(studyCodeForId(2026, 14), "EST-2026-000014");
  assert.equal(nextStudyPointCode(5, 1), "P01");
  assert.equal(nextStudyPointCode(5, 12), "P12");
});

test("study report template retains editable specialist interpretation fields", () => {
  const schema = read("src/routes/study-reports.routes.js");
  for (const field of ["objectiveText", "methodologyText", "interpretationText", "findingsText", "recommendationsText", "conclusionText"]) {
    assert.match(schema, new RegExp(field));
  }
});

test("storage paths are constrained beneath the configured storage directory", () => {
  const source = read("src/utils/file-storage.js");
  assert.match(source, /path\.relative\(storageRoot, absolute\)/);
  assert.match(source, /relative\.startsWith\("\.\."\)/);
});

test("new dependencies are declared and image upload size is configurable", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.dependencies.multer);
  assert.ok(pkg.dependencies.pdfkit);
  assert.match(read("src/config/env.js"), /MAX_STUDY_IMAGE_MB/);
});
