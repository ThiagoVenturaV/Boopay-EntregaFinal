// Releases published by PHP on 19 November 2026.
// https://www.php.net/archive/2026.php
const patchFloors: Readonly<Record<string, number>> = Object.freeze({
  '8.3': 37, '8.4': 28, '8.5': 13, '8.6': 0
});

export const phpVersionPattern = /^\d{1,2}\.\d{1,2}\.\d{1,3}$/;

export function phpRuntimeStatus(version: string | null, reportedAt: Date | null, now = Date.now()) {
  if (!version || !reportedAt || !phpVersionPattern.test(version)) {
    return { status: 'unknown' as const };
  }
  if (now - reportedAt.getTime() > 3 * 24 * 60 * 60 * 1000) {
    return { status: 'stale' as const, reported_at: reportedAt };
  }
  const [major, minor, patch] = version.split('.').map(Number);
  const series = `${major}.${minor}`;
  const floor = patchFloors[series];
  const details = { version, reported_at: reportedAt };
  if (major < 8 || (major === 8 && minor < 3)) {
    return { ...details, status: 'below_plugin_minimum' as const };
  }
  if (floor === undefined) return { ...details, status: 'unknown_series' as const };
  return {
    ...details,
    status: patch < floor ? 'review_patch' as const : 'meets_baseline' as const,
    minimum_patch: `${series}.${floor}`
  };
}
