import "server-only";
import { isFakeVideoAllowed } from "@/lib/video/provider";
import { signMuxToken } from "@/lib/video/signing";
import { keyMomentsRequest, type AiMoment, type TagRef } from "./moments";
import {
  TRACKER_LINK_SECONDS,
  isTrackerJobId,
  parseTrackerJob,
  trackerRequest,
  trackerVideoUrl,
  type AiJob,
  type Tap,
} from "./tracker";

/**
 * The AI service, behind a few functions so the rest of the app never talks
 * to it directly. Two real choices (AI_PROVIDER in Vercel):
 *
 *   mux      (default) Mux AI "find key moments". Uses the Mux keys
 *            (MUX_TOKEN_ID, MUX_TOKEN_SECRET; needs "Mux Robots" permission).
 *   tracker  our own player tracker on Modal (tracker/ folder). Follows the
 *            player the player tapped. Needs MODAL_TRACKER_URL,
 *            MODAL_TRACKER_KEY, MODAL_TRACKER_SECRET and the Mux signing key.
 *
 * Only ever called with a video the database lock has allowed
 * (see src/lib/ai/run.ts and start_ai_analysis): adults on the AI testing
 * list, with AI switched on. Never children's footage.
 *
 * VIDEO_PROVIDER=fake swaps in a pretend AI for automatic tests (never on Vercel).
 */

export type { AiJob } from "./tracker";

export type AiStart = {
  assetId: string;
  /** Private playback id of the same video (the tracker reads it through a signed link). */
  playbackId: string | null;
  tags: TagRef[];
  maxMoments: number;
  /** Where and when the player tapped themselves in this video, if they did. */
  tap: Tap | null;
};

export interface AiProvider {
  name: "mux" | "tracker" | "fake";
  /** True if this AI can only work from the player's tap (it follows one player). */
  needsTap: boolean;
  start(input: AiStart): Promise<string>;
  getJob(jobId: string): Promise<AiJob>;
  /** Everything the AI service says about a job (for the admin's AI details page). */
  getJobRaw(jobId: string): Promise<Record<string, unknown>>;
}

const WORKFLOW = "find-key-moments";

class MuxAiProvider implements AiProvider {
  name = "mux" as const;
  needsTap = false;
  constructor(
    private tokenId: string,
    private tokenSecret: string,
  ) {}

  private async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`https://api.mux.com${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.tokenId}:${this.tokenSecret}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (!res.ok) {
      let detail = "";
      try {
        const err = (await res.json()) as {
          error?: { type?: string; messages?: string[]; message?: string };
        };
        detail = [err.error?.type, err.error?.message, ...(err.error?.messages ?? [])].filter(Boolean).join(": ");
      } catch {
        // no readable body
      }
      throw new Error(`Mux AI ${method} failed: ${res.status}${detail ? ` (${detail})` : ""}`);
    }
    return ((await res.json()) as { data: Record<string, unknown> }).data;
  }

  async start({ assetId, tags, maxMoments }: AiStart) {
    const data = await this.call("POST", `/robots/v1/jobs/${WORKFLOW}`, keyMomentsRequest(assetId, tags, maxMoments));
    return String(data.id);
  }

  async getJobRaw(jobId: string) {
    return this.call("GET", `/robots/v1/jobs/${WORKFLOW}/${encodeURIComponent(jobId)}`);
  }

  async getJob(jobId: string): Promise<AiJob> {
    const data = await this.getJobRaw(jobId);
    if (data.status === "completed") {
      const outputs = data.outputs as { moments?: AiMoment[] } | undefined;
      return { state: "done", moments: outputs?.moments ?? [] };
    }
    if (data.status === "errored" || data.status === "cancelled") {
      const errors = (data.errors as { message?: string }[] | undefined) ?? [];
      return {
        state: "failed",
        error:
          errors
            .map((e) => e.message)
            .filter(Boolean)
            .join("; ") || String(data.status),
      };
    }
    return { state: "running" };
  }
}

/**
 * Pretend AI for automatic tests. Jobs finish on the second check, with
 * three made-up moments (one per tag word), so tests can see both
 * "still working" and "done".
 */
class FakeAiProvider implements AiProvider {
  name = "fake" as const;
  needsTap = false;
  private static checks = new Map<string, number>();
  async start({ assetId }: AiStart) {
    if (assetId.includes("ai-fail")) throw new Error("Pretend AI refused this video");
    return `fake-job-${assetId}-${Math.random().toString(36).slice(2, 8)}`;
  }
  async getJobRaw(jobId: string) {
    const job = await this.getJob(jobId);
    return {
      id: jobId,
      status: job.state === "done" ? "completed" : "processing",
      outputs: job.state === "done" ? { moments: job.moments } : undefined,
    };
  }
  async getJob(jobId: string): Promise<AiJob> {
    const n = (FakeAiProvider.checks.get(jobId) ?? 0) + 1;
    FakeAiProvider.checks.set(jobId, n);
    if (n < 2) return { state: "running" };
    return {
      state: "done",
      moments: [
        {
          start_time: 12,
          end_time: 19,
          overall_score: 0.9,
          title: "Shot from the edge of the box",
          visual_narrative: "Player strikes the ball towards goal.",
        },
        {
          start_time: 40,
          end_time: 46,
          overall_score: 0.7,
          title: "Through ball splits the defence",
          visual_narrative: "A pass between two defenders.",
        },
        {
          start_time: 80,
          end_time: 85,
          overall_score: 0.5,
          title: "Players gather near the bench",
          visual_narrative: "A break in play.",
        },
      ],
    };
  }
}

/**
 * Our own player tracker on Modal. Modal's "proxy auth" keeps the two web
 * addresses private: every call carries MODAL_TRACKER_KEY / _SECRET.
 */
class TrackerAiProvider implements AiProvider {
  name = "tracker" as const;
  needsTap = true;
  constructor(
    private baseUrl: string,
    private key: string,
    private secret: string,
  ) {}

  private async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { "Modal-Key": this.key, "Modal-Secret": this.secret, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = String(((await res.json()) as { detail?: unknown }).detail ?? "").slice(0, 200);
      } catch {
        // no readable body
      }
      throw new Error(`Tracker ${method} failed: ${res.status}${detail ? ` (${detail})` : ""}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async start({ playbackId, tap, maxMoments }: AiStart) {
    if (!tap) throw new Error("The player hasn't tapped themselves in this video");
    if (!playbackId) throw new Error("This video has no private playback id");
    const token = signMuxToken(playbackId, "v", TRACKER_LINK_SECONDS);
    const data = await this.call("POST", "/jobs", trackerRequest(trackerVideoUrl(playbackId, token), tap, maxMoments));
    const id = String(data.id ?? "");
    if (!isTrackerJobId(id)) throw new Error("The tracker didn't return a job id");
    return id;
  }

  async getJobRaw(jobId: string) {
    if (!isTrackerJobId(jobId)) throw new Error("Not a tracker job id");
    return this.call("GET", `/jobs/${jobId}`);
  }

  async getJob(jobId: string): Promise<AiJob> {
    return parseTrackerJob(await this.getJobRaw(jobId));
  }
}

export function getAiProvider(): AiProvider | null {
  if (isFakeVideoAllowed()) return new FakeAiProvider();
  if (process.env.AI_PROVIDER?.trim() === "tracker") {
    const url = process.env.MODAL_TRACKER_URL?.trim().replace(/\/+$/, "");
    const key = process.env.MODAL_TRACKER_KEY?.trim();
    const secret = process.env.MODAL_TRACKER_SECRET?.trim();
    // Never fall back to Mux AI by surprise: no settings = no AI.
    return url?.startsWith("https://") && key && secret ? new TrackerAiProvider(url, key, secret) : null;
  }
  const id = process.env.MUX_TOKEN_ID?.trim();
  const secret = process.env.MUX_TOKEN_SECRET?.trim();
  return id && secret ? new MuxAiProvider(id, secret) : null;
}
