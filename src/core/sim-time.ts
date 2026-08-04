export const TICKS_PER_MINUTE = 60;
export const TICKS_PER_HOUR = 3600;
export const TICKS_PER_DAY = 86_400;

export const tickToDay = (tick: number): number => Math.floor(tick / TICKS_PER_DAY);

// 1 tick = 1 sim second (design §3.1)
export const tickToSeconds = (tick: number): number => tick;

// 60-step power pattern (design §3.4)
export const patternStepIndex = (tick: number): number => tick % 60;

// design §3.2
export const offlineRateFor = (elapsedOfflineSeconds: number): number =>
  elapsedOfflineSeconds <= 24 * 3600 ? 1.0 : elapsedOfflineSeconds <= 72 * 3600 ? 0.5 : 0;
