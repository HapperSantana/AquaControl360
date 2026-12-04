export const PROJECT_TRANSITIONS = Object.freeze({
  LEAD: ["PLANNED", "CANCELLED"],
  PLANNED: ["IN_PROGRESS", "ON_HOLD", "CANCELLED"],
  IN_PROGRESS: ["ON_HOLD", "TESTING", "COMPLETED"],
  ON_HOLD: ["IN_PROGRESS", "CANCELLED"],
  TESTING: ["IN_PROGRESS", "COMPLETED"],
  COMPLETED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: []
});

export const WELL_TRANSITIONS = Object.freeze({
  PLANNED: ["DRILLING", "CLOSED"],
  DRILLING: ["CONSTRUCTION", "INACTIVE", "CLOSED"],
  CONSTRUCTION: ["CLEANING", "TESTING", "INACTIVE", "CLOSED"],
  CLEANING: ["TESTING", "INACTIVE", "CLOSED"],
  TESTING: ["EQUIPPED", "ACTIVE", "INACTIVE", "CLOSED"],
  EQUIPPED: ["ACTIVE", "INACTIVE", "CLOSED"],
  ACTIVE: ["INACTIVE", "CLOSED"],
  INACTIVE: ["ACTIVE", "CLOSED"],
  CLOSED: []
});

export function canTransitionProject(currentStatus, nextStatus) {
  return (PROJECT_TRANSITIONS[currentStatus] || []).includes(nextStatus);
}

export function canTransitionWell(currentStatus, nextStatus) {
  return (WELL_TRANSITIONS[currentStatus] || []).includes(nextStatus);
}
