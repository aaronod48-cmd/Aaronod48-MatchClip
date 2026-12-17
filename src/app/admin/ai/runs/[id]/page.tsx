import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Fragment, Suspense } from "react";
import { AuthShell, TextLink } from "@/components/ui";
import { fitClip, guessTag, type AiMoment, type TagRef } from "@/lib/ai/moments";
import { getAiProvider } from "@/lib/ai/provider";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "AI details" };

/**
 * Admin-only: what the AI service sent back for one run, and what the app
 * did with each moment (kept as a suggestion, or why not). For the AI trial
 * on adult test footage; never shown to players.
 */

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

async function Details({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const me = claims?.claims?.sub;
  if (!me) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", me).maybeSingle();
  if (profile?.role !== "admin") notFound();

  const { data: run } = await supabase
    .from("ai_runs")
    .select(
      "id, match_id, provider, provider_job, status, error, requested_at, finished_at, match_videos(duration_seconds)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!run) notFound();
  const duration = Number(
    (run.match_videos as unknown as { duration_seconds: number | null } | null)?.duration_seconds ?? 0,
  );
  const { data: tags } = await supabase.from("tags").select("id, name").eq("is_active", true).order("sort_order");
  const tagName = (tid: string | null) => (tags ?? []).find((t) => t.id === tid)?.name;

  let raw: Record<string, unknown> | null = null;
  let problem = "";
  const ai = getAiProvider();
  if (!run.provider_job) problem = "The AI job was never started (no job id).";
  else if (!ai || ai.name !== run.provider) problem = `This run used "${run.provider}", which isn't available here.`;
  else {
    try {
      raw = await ai.getJobRaw(run.provider_job);
    } catch (e) {
      problem = String(e).slice(0, 300);
    }
  }
  const moments = ((raw?.outputs as { moments?: AiMoment[] } | undefined)?.moments ?? []) as AiMoment[];
  const errors = (raw?.errors as { message?: string; type?: string }[] | undefined) ?? [];
  const otherOutputs = raw?.outputs ? Object.keys(raw.outputs as object).filter((k) => k !== "moments") : [];
  const service = run.provider === "tracker" ? "Tracker" : run.provider === "mux" ? "Mux" : "AI service";
  // The tracker's own numbers (how much of the match it followed), to tune it.
  const stats = (raw?.stats as Record<string, unknown> | undefined) ?? null;

  return (
    <div className="space-y-6 text-sm">
      <TextLink href="/admin/ai">‹ Back to AI suggestions</TextLink>
      <section className="rounded-2xl border border-line bg-pitch-raised p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">Our status</dt>
          <dd>
            {run.status}
            {run.error ? `: ${run.error}` : ""}
          </dd>
          <dt className="text-muted">Video length</dt>
          <dd>{duration ? `${Math.round(duration / 60)} min (${Math.round(duration)} s)` : "unknown"}</dd>
          <dt className="text-muted">{service} status</dt>
          <dd>{raw ? String(raw.status) : "—"}</dd>
          {run.provider === "mux" && (
            <>
              <dt className="text-muted">Mux AI units used</dt>
              <dd>{raw?.units_consumed !== undefined ? String(raw.units_consumed) : "—"}</dd>
            </>
          )}
          <dt className="text-muted">Moments from {service}</dt>
          <dd className="font-semibold">{raw ? moments.length : "—"}</dd>
          {stats &&
            Object.entries(stats).map(([k, v]) => (
              <Fragment key={k}>
                <dt className="text-muted">{k.replace(/_/g, " ")}</dt>
                <dd>{String(v)}</dd>
              </Fragment>
            ))}
        </dl>
        {problem && <p className="mt-3 text-workon">{problem}</p>}
        {errors.length > 0 && (
          <p className="mt-3 text-workon">
            {service} errors: {errors.map((e) => [e.type, e.message].filter(Boolean).join(": ")).join("; ")}
          </p>
        )}
        {otherOutputs.length > 0 && (
          <p className="mt-3 text-muted">
            Other results from {service}: {otherOutputs.join(", ")}
          </p>
        )}
      </section>

      {moments.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Each moment, and what the app did with it</h2>
          <ul className="space-y-2">
            {moments.map((m, i) => {
              const fit = fitClip(Number(m.start_time), Number(m.end_time), duration || null);
              const tag = guessTag(m, (tags ?? []) as TagRef[]);
              return (
                <li key={i} className="rounded-xl border border-line bg-pitch p-3">
                  <p className="font-semibold">
                    {clock(Number(m.start_time))} – {clock(Number(m.end_time))}
                    <span className="ml-2 font-normal text-muted">score {Number(m.overall_score ?? 0).toFixed(2)}</span>
                  </p>
                  <p className="mt-1">{m.title}</p>
                  {m.visual_narrative && <p className="mt-1 text-muted">{m.visual_narrative}</p>}
                  <p className={`mt-1 text-xs ${fit ? "text-lime" : "text-workon"}`}>
                    {fit
                      ? `Kept as ${clock(fit.start)}–${clock(fit.end)} · tag: ${tagName(tag) ?? "none"}`
                      : `Not kept: the times don't fit the video (raw: ${m.start_time} to ${m.end_time})`}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {raw && moments.length === 0 && (
        <section>
          <h2 className="font-semibold">What {service} sent back</h2>
          <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-pitch p-3 text-xs">
            {JSON.stringify({ ...raw, parameters: undefined }, null, 2).slice(0, 4000)}
          </pre>
        </section>
      )}
    </div>
  );
}

export default function AiRunDetailsPage(props: { params: Promise<{ id: string }> }) {
  return (
    <AuthShell title="AI details">
      <Suspense fallback={<p className="text-muted">Asking the AI service…</p>}>
        <Details params={props.params} />
      </Suspense>
    </AuthShell>
  );
}
