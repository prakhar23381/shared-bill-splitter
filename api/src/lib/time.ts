// One place that reads the clock, stored as ISO-8601 UTC text (sorts correctly as a string).
export function nowIso(): string {
  return new Date().toISOString()
}
