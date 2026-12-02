/** Plain-English labels for a match's progress. */
export const matchStatusLabels: Record<string, { label: string; tone: "muted" | "lime" | "workon" }> = {
  uploading: { label: "Not sent yet", tone: "workon" },
  waiting_for_coach: { label: "Waiting for coach", tone: "muted" },
  in_review: { label: "Coach is reviewing", tone: "muted" },
  published: { label: "Clips ready", tone: "lime" },
};

/** Which video of a match: "full" for every new match; "first"/"second" for matches uploaded before 3 Dec 2026. */
export type Half = "full" | "first" | "second";
export const halfLabels: Record<Half, string> = { full: "Full match", first: "First half", second: "Second half" };
export const isHalf = (h: unknown): h is Half => h === "full" || h === "first" || h === "second";
/** Display order of a match's videos. */
export const halfOrder: Record<Half, number> = { full: 0, first: 1, second: 2 };

const dateFmt = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** "Sat 22 Nov" from "2026-11-22" (a date with no time, so shown as-is). */
export function formatMatchDate(isoDate: string) {
  return dateFmt.format(new Date(`${isoDate}T00:00:00Z`));
}
