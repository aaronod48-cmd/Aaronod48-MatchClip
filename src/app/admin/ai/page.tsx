import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthShell, Message, TextLink } from "@/components/ui";
import { RunAiButton } from "./run-button";
import { ageGroupFromBirthYear } from "@/config/age-rules";
import { getAiProvider } from "@/lib/ai/provider";
import { formatMatchDate } from "@/lib/matches";
import { createClient } from "@/lib/supabase/server";
import {
  addAiTesterAction,
  checkAiNowAction,
  removeAiTesterAction,
  runAiNowAction,
  setAiEnabledAction,
} from "./actions";

export const metadata: Metadata = { title: "AI suggestions" };

const messages: Record<string, { kind: "success" | "error" | "info"; text: string }> = {
  on: {
    kind: "success",
    text: "AI suggestions are switched ON for players on the testing list.",
  },
  off: {
    kind: "info",
    text: "AI suggestions are switched OFF. Nothing new is sent to AI.",
  },
  added: { kind: "success", text: "Player added to the AI testing list." },
  removed: { kind: "info", text: "Player removed from the AI testing list." },
  started: {
    kind: "success",
    text: "Sent to AI. Suggestions usually take a few minutes; open the match's review to see them.",
  },
  refused: {
    kind: "error",
    text: "Not sent: AI must be switched on, and the player must be on the list and definitely 18 or over.",
  },
  failed: {
    kind: "error",
    text: "The AI service refused the video. See the error under the match below.",
  },
  nothing: {
    kind: "info",
    text: 'This match has already been analysed (or its video isn\'t ready yet). Press "Open review" to see the suggestions.',
  },
  checked: { kind: "info", text: "Checked for finished AI results." },
  choose: { kind: "error", text: "Please choose a player." },
  error: { kind: "error", text: "Something went wrong. Please try again." },
};

type Run = {
  id: string;
  match_id: string;
  status: string;
  error: string | null;
  requested_at: string;
};

function runSummary(runs: Run[], suggestions: number): string {
  if (!runs.length) return "Not analysed yet";
  if (runs.some((r) => r.status === "started")) return "AI is working…";
  const failed = runs.filter((r) => r.status === "failed");
  const okRuns = runs.length - failed.length;
  const parts = [];
  if (okRuns) parts.push(`${suggestions} suggestion${suggestions === 1 ? "" : "s"}`);
  if (failed.length) parts.push(`failed: ${failed[0].error ?? "unknown error"}`);
  return parts.join(" · ");
}

async function AiAdmin({ searchParams }: { searchParams: Promise<{ msg?: string; match?: string }> }) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const me = claims?.claims?.sub;
  if (!me) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", me).maybeSingle();
  if (profile?.role !== "admin") notFound();
  const { msg, match: msgMatch } = await searchParams;

  const [{ data: settings }, { data: testers }, { data: players }] = await Promise.all([
    supabase.from("app_settings").select("ai_enabled").maybeSingle(),
    supabase.from("ai_testing_players").select("player_id, added_at"),
    supabase.from("players").select("id, first_name, birth_year").order("first_name"),
  ]);
  const on = settings?.ai_enabled === true;
  const service = getAiProvider()?.name;
  const serviceText =
    service === "tracker"
      ? "the player tracker (it follows the player they tapped)"
      : service === "fake"
        ? "the pretend AI (tests only)"
        : "Mux AI";
  const testerIds = (testers ?? []).map((t) => t.player_id as string);
  const byId = new Map((players ?? []).map((p) => [p.id, p]));
  const isAdult = (birthYear: number) => ageGroupFromBirthYear(birthYear) === "adult";
  const canAdd = (players ?? []).filter((p) => isAdult(p.birth_year) && !testerIds.includes(p.id));

  const { data: matches } = testerIds.length
    ? await supabase
        .from("matches")
        .select("id, player_id, match_date, opponent, status")
        .in("player_id", testerIds)
        .neq("status", "uploading")
        .order("match_date", { ascending: false })
        .limit(20)
    : { data: [] };
  const matchIds = (matches ?? []).map((m) => m.id);
  const [{ data: runs }, { data: sugg }] = matchIds.length
    ? await Promise.all([
        supabase
          .from("ai_runs")
          .select("id, match_id, status, error, requested_at")
          .in("match_id", matchIds)
          .order("requested_at"),
        supabase.from("ai_suggestions").select("match_id").in("match_id", matchIds),
      ])
    : [{ data: [] }, { data: [] }];

  return (
    <div className="space-y-8">
      {msg && !msgMatch && messages[msg] && <Message kind={messages[msg].kind}>{messages[msg].text}</Message>}

      <section className="space-y-3">
        <h2 className="font-semibold">On or off</h2>
        <div className="rounded-2xl border border-line bg-pitch-raised p-4 text-sm">
          <p className={on ? "font-semibold text-lime" : "font-semibold text-workon"}>
            {on ? "Switched ON" : "Switched OFF"}
          </p>
          <p className="mt-2 text-muted">
            When on, matches from players on the testing list below are sent to {serviceText} when they&apos;re sent
            to the coach. Only players who are definitely 18 or over: the database refuses anyone younger, even if they&apos;re
            on the list. Suggestions are only ever shown to the coach.
          </p>
          <form action={setAiEnabledAction} className="mt-3">
            <input type="hidden" name="enabled" value={on ? "off" : "on"} />
            <button
              type="submit"
              className={`w-full rounded-xl px-4 py-3 font-semibold ${on ? "border border-line" : "bg-lime text-pitch"}`}
            >
              {on ? "Switch AI off" : "Switch AI on"}
            </button>
          </form>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">AI testing list</h2>
        {testerIds.length === 0 ? (
          <p className="text-sm text-muted">Nobody yet.</p>
        ) : (
          <ul className="space-y-2">
            {testerIds.map((id) => {
              const p = byId.get(id);
              const adult = p ? isAdult(p.birth_year) : false;
              return (
                <li
                  key={id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-pitch-raised p-3 text-sm"
                >
                  <div>
                    <p className="font-semibold">{p?.first_name ?? "Unknown player"}</p>
                    <p className={adult ? "text-xs text-muted" : "text-xs text-workon"}>
                      {adult ? `Born ${p?.birth_year} · 18+` : "Under 18 (or might be): AI will never run"}
                    </p>
                  </div>
                  <form action={removeAiTesterAction}>
                    <input type="hidden" name="playerId" value={id} />
                    <button type="submit" className="text-workon underline">
                      Remove
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
        {canAdd.length > 0 ? (
          <form action={addAiTesterAction} className="flex gap-2">
            <label className="sr-only" htmlFor="ai-add-player">
              Player to add
            </label>
            <select
              id="ai-add-player"
              name="playerId"
              defaultValue=""
              className="min-w-0 flex-1 rounded-xl border border-line bg-pitch px-3 py-2 text-base"
            >
              <option value="" disabled>
                Choose an adult player…
              </option>
              {canAdd.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.first_name} (born {p.birth_year})
                </option>
              ))}
            </select>
            <button type="submit" className="rounded-xl bg-lime px-4 py-2 font-semibold text-pitch">
              Add
            </button>
          </form>
        ) : (
          <p className="text-xs text-muted">Only players who are definitely 18 or over can be added.</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Matches from testing players</h2>
        {(matches ?? []).length === 0 ? (
          <p className="text-sm text-muted">No matches yet from testing players you coach.</p>
        ) : (
          <ul className="space-y-2">
            {(matches ?? []).map((m) => {
              const mRuns = ((runs ?? []) as Run[]).filter((r) => r.match_id === m.id);
              const count = (sugg ?? []).filter((s) => s.match_id === m.id).length;
              const busy = mRuns.some((r) => r.status === "started");
              const analysed = mRuns.some((r) => r.status === "done");
              const onlyFailed = mRuns.length > 0 && !busy && !analysed;
              return (
                <li key={m.id} className="rounded-2xl border border-line bg-pitch-raised p-3 text-sm">
                  <p className="font-semibold">
                    {byId.get(m.player_id)?.first_name} · {formatMatchDate(m.match_date)}
                    {m.opponent ? ` v ${m.opponent}` : ""}
                  </p>
                  <p className="mt-1 text-muted">{runSummary(mRuns, count)}</p>
                  {msg && msgMatch === m.id && messages[msg] && (
                    <div className="mt-2">
                      <Message kind={messages[msg].kind}>{messages[msg].text}</Message>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {!busy && (!analysed || count === 0) && (
                      <form action={runAiNowAction}>
                        <input type="hidden" name="matchId" value={m.id} />
                        {analysed && <input type="hidden" name="again" value="1" />}
                        <RunAiButton label={analysed ? "Run AI again" : onlyFailed ? "Try AI again" : "Run AI now"} />
                      </form>
                    )}
                    <TextLink href={`/review/${m.id}`}>Open review</TextLink>
                    {mRuns.map((r, i) => (
                      <TextLink key={r.id} href={`/admin/ai/runs/${r.id}`}>
                        {mRuns.length > 1 ? `AI details (try ${i + 1})` : "AI details"}
                      </TextLink>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <form action={checkAiNowAction}>
          <button type="submit" className="w-full rounded-xl border border-line px-4 py-2 text-sm">
            Check for finished AI results
          </button>
        </form>
      </section>
    </div>
  );
}

export default function AiAdminPage(props: { searchParams: Promise<{ msg?: string; match?: string }> }) {
  return (
    <AuthShell title="AI suggestions">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <AiAdmin searchParams={props.searchParams} />
      </Suspense>
    </AuthShell>
  );
}
