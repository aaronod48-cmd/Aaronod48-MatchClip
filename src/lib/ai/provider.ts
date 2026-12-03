import "server-only";
import { isFakeVideoAllowed } from "@/lib/video/provider";
import { keyMomentsRequest, type AiMoment, type TagRef } from "./moments";

/**
 * The AI service (Mux AI, "find key moments"), behind two functions so the
 * rest of the app never talks to it directly.
 *
 * Only ever called with a video the database lock has allowed
 * (see src/lib/ai/run.ts and start_ai_analysis): adults on the AI testing
 * list, with AI switched on. Never children's footage.
 *
 * Uses the same Mux keys as video (MUX_TOKEN_ID, MUX_TOKEN_SECRET); the
 * token needs "Mux Robots" read + write permission.
 * VIDEO_PROVIDER=fake swaps in a pretend AI for automatic tests (never on Vercel).
 */

export type AiJob = { state: "running" } | { state: "done"; moments: AiMoment[] } | { state: "failed"; error: string };

export interface AiProvider {
  name: "mux" | "fake";
  startKeyMoments(assetId: string, tags: TagRef[], maxMoments: number): Promise<string>;
  getJob(jobId: string): Promise<AiJob>;
  /** Everything the AI service says about a job (for the admin's AI details page). */
  getJobRaw(jobId: string): Promise<Record<string, unknown>>;
}

const WORKFLOW = "find-key-moments";

class MuxAiProvider implements AiProvider {
  name = "mux" as const;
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

  async startKeyMoments(assetId: string, tags: TagRef[], maxMoments: number) {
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
  private static checks = new Map<string, number>();
  async startKeyMoments(assetId: string) {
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

export function getAiProvider(): AiProvider | null {
  if (isFakeVideoAllowed()) return new FakeAiProvider();
  const id = process.env.MUX_TOKEN_ID?.trim();
  const secret = process.env.MUX_TOKEN_SECRET?.trim();
  return id && secret ? new MuxAiProvider(id, secret) : null;
}
