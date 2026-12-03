export const ALARM_CHECKPOINT = "focusstats-checkpoint";
export const MAX_CHECKPOINT_DELTA_MS = 2 * 60 * 1000;

export const DEFAULT_SETTINGS = {
  idleSeconds: 60,
  sessionGapMinutes: 5,
  excludedDomains: [],
  retentionDays: 0,
  paused: false,
  historyImportDays: 365
};
