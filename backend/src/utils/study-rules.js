export const STUDY_STATUSES = ["SCHEDULED", "IN_FIELD", "IN_ANALYSIS", "REPORTED", "APPROVED"];
export const STUDY_TRANSITIONS = Object.freeze({
  SCHEDULED: ["IN_FIELD"],
  IN_FIELD: ["IN_ANALYSIS"],
  IN_ANALYSIS: ["REPORTED"],
  REPORTED: ["APPROVED"],
  APPROVED: []
});

export const REPORT_STATUSES = ["DRAFT", "IN_REVIEW", "APPROVED"];
export const REPORT_TRANSITIONS = Object.freeze({
  DRAFT: ["IN_REVIEW"],
  IN_REVIEW: ["DRAFT", "APPROVED"],
  APPROVED: []
});

export function canTransitionStudy(from, to) {
  return STUDY_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionReport(from, to) {
  return REPORT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function nextStudyPointCode(studyId, sequence) {
  return `P${String(sequence).padStart(2, "0")}`;
}

export function studyCodeForId(year, id) {
  return `EST-${year}-${String(id).padStart(6, "0")}`;
}
