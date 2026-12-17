import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAiProvider } from "./provider";
import { maxMomentsFor, momentsToSuggestions, type TagRef } from "./moments";
import { tapForHalf } from "./tracker";

/**
 * Running AI on a match, from the server only.
 *
 *   startAiForMatch  asks the database lock (start_ai_analysis) for each half.
 *                    The player tracker only runs on the video the player
 *                    tapped themselves in (it follows that one player).
 *                    The lock refuses unless AI is on, the player is on the
 *                    AI testing list and is definitely 18+. Only then is the
 *                    video sent to the AI service.
 *   checkAiRuns      picks up finished AI jobs and stores the suggestions
 *                    (save_ai_suggestions checks the lock again).
 *
 * Suggestions are only ever shown to the player's coach.
 */

/** "full" for new matches; "first"/"second" for matches uploaded as halves before 3 Dec 2026. */
const HALVES = ["full", "first", "second"] as const;
/** Give up on a job the AI service hasn't finished in this time. */
const GIVE_UP_AFTER_MS = 3 * 60 * 60 * 1000;
/** A run that never got a job id (the server stopped halfway) is closed after this. */
const NO_JOB_AFTER_MS = 10 * 60 * 1000;

async function activeTags(admin: NonNullable<ReturnType<typeof createAdminClient>>): Promise<TagRef[]> {
  const { data } = await admin.from("tags").select("id, name").eq("is_active", true).order("sort_order");
  return (data ?? []) as TagRef[];
}

export type StartResult = {
  started: number;
  refused: number;
  skipped: number;
  failed: number;
};

/** Sends each ready half of the match to the AI service, if (and only if) the lock allows. */
/** again: analyse even if it was done before (admin "Run AI again"); never while one is still working. */
export async function startAiForMatch(matchId: string, opts: { again?: boolean } = {}): Promise<StartResult> {
  const result: StartResult = { started: 0, refused: 0, skipped: 0, failed: 0 };
  const admin = createAdminClient();
  const ai = getAiProvider();
  if (!admin || !ai) return result;

  const { data: match } = await admin
    .from("matches")
    .select("tap_half, tap_seconds, tap_x, tap_y")
    .eq("id", matchId)
    .maybeSingle();

  for (const half of HALVES) {
    const tap = match ? tapForHalf(match, half) : null;
    if (ai.needsTap && !tap) {
      result.skipped++; // the tracker needs the player's tap in this video
      continue;
    }
    // Don't analyse the same half twice (unless the last try failed).
    const { data: existing } = await admin
      .from("ai_runs")
      .select("id, match_videos!inner(half)")
      .eq("match_id", matchId)
      .eq("match_videos.half", half)
      .in("status", opts.again ? ["started"] : ["started", "done"])
      .limit(1);
    if (existing && existing.length > 0) {
      result.skipped++;
      continue;
    }

    const { data: rows, error } = await admin.rpc("start_ai_analysis", {
      p_match: matchId,
      p_half: half,
    });
    if (error) {
      // 42501 = the lock said no (AI off, not on the list, or under 18). 22023 = half not ready.
      if (error.code === "42501") result.refused++;
      else result.skipped++;
      continue;
    }
    const run = (rows as { run_id: string; video_id: string; provider_asset_id: string }[] | null)?.[0];
    if (!run) continue;

    try {
      const { data: video } = await admin
        .from("match_videos")
        .select("provider_playback_id")
        .eq("id", run.video_id)
        .maybeSingle();
      const jobId = await ai.start({
        assetId: run.provider_asset_id,
        playbackId: (video?.provider_playback_id as string | null) ?? null,
        tags: await activeTags(admin),
        maxMoments: maxMomentsFor(half),
        tap,
      });
      await admin.from("ai_runs").update({ provider: ai.name, provider_job: jobId }).eq("id", run.run_id);
      result.started++;
    } catch (e) {
      await admin.rpc("save_ai_suggestions", {
        p_run: run.run_id,
        p_items: [],
        p_error: String(e),
      });
      result.failed++;
    }
  }
  return result;
}

export type CheckResult = { finished: number; failed: number; waiting: number };

/** Collects results for unfinished AI jobs (for one match, or all of them). */
export async function checkAiRuns(matchId?: string): Promise<CheckResult> {
  const result: CheckResult = { finished: 0, failed: 0, waiting: 0 };
  const admin = createAdminClient();
  const ai = getAiProvider();
  if (!admin || !ai) return result;

  let query = admin
    .from("ai_runs")
    .select("id, provider, provider_job, requested_at, match_videos(half, duration_seconds)")
    .eq("status", "started")
    .order("requested_at")
    .limit(50);
  if (matchId) query = query.eq("match_id", matchId);
  const { data: runs } = await query;
  if (!runs?.length) return result;
  const tags = await activeTags(admin);

  for (const run of runs as unknown as {
    id: string;
    provider: string;
    provider_job: string | null;
    requested_at: string;
    match_videos: { half: string; duration_seconds: number | null } | null;
  }[]) {
    const age = Date.now() - new Date(run.requested_at).getTime();
    const fail = async (why: string) => {
      await admin.rpc("save_ai_suggestions", {
        p_run: run.id,
        p_items: [],
        p_error: why,
      });
      result.failed++;
    };
    if (!run.provider_job) {
      if (age > NO_JOB_AFTER_MS) await fail("The AI job was never started");
      else result.waiting++;
      continue;
    }
    if (run.provider !== ai.name) continue; // e.g. a pretend run from a test

    try {
      const job = await ai.getJob(run.provider_job);
      if (job.state === "done") {
        const items = momentsToSuggestions(
          job.moments,
          tags,
          run.match_videos?.duration_seconds ?? null,
          maxMomentsFor(run.match_videos?.half ?? "full"),
        );
        const { error } = await admin.rpc("save_ai_suggestions", {
          p_run: run.id,
          p_items: items,
        });
        if (error)
          result.failed++; // e.g. the lock now says no: nothing is stored
        else result.finished++;
      } else if (job.state === "failed") {
        await fail(job.error);
      } else if (age > GIVE_UP_AFTER_MS) {
        await fail("The AI service took too long");
      } else {
        result.waiting++;
      }
    } catch (e) {
      if (age > GIVE_UP_AFTER_MS) await fail(String(e));
      else result.waiting++; // a hiccup: try again next time
    }
  }
  return result;
}

/** Best effort: a problem with AI must never break the page someone is on. */
export async function startAiQuietly(matchId: string) {
  try {
    return await startAiForMatch(matchId);
  } catch (e) {
    console.error("AI start failed", e);
  }
}

export async function checkAiQuietly(matchId?: string) {
  try {
    return await checkAiRuns(matchId);
  } catch (e) {
    console.error("AI check failed", e);
  }
}
