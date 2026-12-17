/**
 * The player tracker (our own, running on Modal's rented GPU computers).
 *
 * Unlike Mux AI, it follows ONE player: the one the player tapped. It gets
 * a private Mux link that stops working after a few hours, plus where and
 * when they tapped. Nothing else about the player is sent (no name, age,
 * kit colour or shirt number).
 *
 * Plain functions (no server or database), so they can be tested quickly.
 * The server-only part that calls Modal is in provider.ts.
 */
import type { AiMoment } from "./moments";

export type Tap = { seconds: number; x: number; y: number };

export type AiJob = { state: "running" } | { state: "done"; moments: AiMoment[] } | { state: "failed"; error: string };

/** How long the private video link given to the tracker keeps working. */
export const TRACKER_LINK_SECONDS = 4 * 60 * 60;

/** The private HLS link the tracker reads the match from. */
export function trackerVideoUrl(playbackId: string, token: string): string {
  return `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8?token=${token}`;
}

/** What we send to the tracker. */
export function trackerRequest(videoUrl: string, tap: Tap, maxMoments: number) {
  const clamp = (v: number) => Math.min(1, Math.max(0, Number(v)));
  return {
    video_url: videoUrl,
    tap_seconds: Math.max(0, Number(tap.seconds)),
    tap_x: clamp(tap.x),
    tap_y: clamp(tap.y),
    max_moments: Math.min(25, Math.max(1, Math.round(maxMoments))),
  };
}

/** Reads the tracker's answer about a job. */
export function parseTrackerJob(raw: Record<string, unknown>): AiJob {
  if (raw.status === "completed") {
    const outputs = raw.outputs as { moments?: AiMoment[] } | undefined;
    return { state: "done", moments: Array.isArray(outputs?.moments) ? outputs.moments : [] };
  }
  if (raw.status === "errored") {
    const errors = (raw.errors as { message?: string }[] | undefined) ?? [];
    return {
      state: "failed",
      error:
        errors
          .map((e) => e.message)
          .filter(Boolean)
          .join("; ") || "The tracker stopped with an error",
    };
  }
  return { state: "running" };
}

/** Only a job id the tracker gave us ("fc-..."), so nothing odd ends up in the address. */
export function isTrackerJobId(id: string): boolean {
  return /^fc-[A-Za-z0-9]{1,60}$/.test(id);
}

/** A tap the tracker can use for this video ("full", or the half the player tapped in). */
export function tapForHalf(
  match: { tap_half: string | null; tap_seconds: number | string | null; tap_x: number | string | null; tap_y: number | string | null },
  half: string,
): Tap | null {
  if (match.tap_half !== half || match.tap_seconds === null || match.tap_x === null || match.tap_y === null) return null;
  const tap = { seconds: Number(match.tap_seconds), x: Number(match.tap_x), y: Number(match.tap_y) };
  return [tap.seconds, tap.x, tap.y].every(Number.isFinite) ? tap : null;
}
