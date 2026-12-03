"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { checkAiRuns, startAiForMatch } from "@/lib/ai/run";
import { createClient } from "@/lib/supabase/server";

/** Every action here is admin-only. The database rules check this too. */
async function requireAdmin() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const me = claims?.claims?.sub;
  if (!me) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", me).maybeSingle();
  if (profile?.role !== "admin") notFound();
  return supabase;
}

function done(msg: string, matchId?: string): never {
  revalidatePath("/admin/ai");
  redirect(`/admin/ai?msg=${msg}${matchId ? `&match=${matchId}` : ""}`);
}

export async function setAiEnabledAction(form: FormData) {
  const supabase = await requireAdmin();
  const on = form.get("enabled") === "on";
  const { data, error } = await supabase.from("app_settings").update({ ai_enabled: on }).eq("id", true).select("id");
  if (error || !data?.length) done("error");
  done(on ? "on" : "off");
}

export async function addAiTesterAction(form: FormData) {
  const supabase = await requireAdmin();
  const playerId = String(form.get("playerId") ?? "");
  if (!playerId) done("choose");
  const { error } = await supabase.from("ai_testing_players").insert({ player_id: playerId });
  done(error ? "error" : "added");
}

export async function removeAiTesterAction(form: FormData) {
  const supabase = await requireAdmin();
  const playerId = String(form.get("playerId") ?? "");
  const { error } = await supabase.from("ai_testing_players").delete().eq("player_id", playerId);
  done(error ? "error" : "removed");
}

/** Send a match to AI now (e.g. one sent to the coach before AI was switched on). The database lock still decides. */
export async function runAiNowAction(form: FormData) {
  await requireAdmin();
  const matchId = String(form.get("matchId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(matchId)) done("error");
  const r = await startAiForMatch(matchId, { again: form.get("again") === "1" });
  if (r.started > 0) done("started", matchId);
  if (r.refused > 0) done("refused", matchId);
  if (r.failed > 0) done("failed", matchId);
  done("nothing", matchId);
}

export async function checkAiNowAction() {
  await requireAdmin();
  await checkAiRuns();
  done("checked");
}
