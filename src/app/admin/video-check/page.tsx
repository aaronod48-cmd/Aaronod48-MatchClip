import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { createPrivateKey } from "node:crypto";
import { Suspense } from "react";
import { AuthShell } from "@/components/ui";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { signMuxToken } from "@/lib/video/signing";

export const metadata: Metadata = { title: "Video check" };

/**
 * Admin-only troubleshooting: checks each Mux setting against Mux and says
 * in plain English which one is wrong. Never shows any key or secret.
 */

type Result = { ok: boolean | null; label: string; detail: string };

async function muxApi(path: string) {
  const id = process.env.MUX_TOKEN_ID?.trim();
  const secret = process.env.MUX_TOKEN_SECRET?.trim();
  return fetch(`https://api.mux.com${path}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
    cache: "no-store",
  });
}

async function runChecks(): Promise<Result[]> {
  const out: Result[] = [];
  const has = (n: string) => Boolean(process.env[n]?.trim());
  const names = [
    "MUX_TOKEN_ID",
    "MUX_TOKEN_SECRET",
    "MUX_SIGNING_KEY_ID",
    "MUX_SIGNING_PRIVATE_KEY",
    "SUPABASE_SECRET_KEY",
  ];
  const missing = names.filter((n) => !has(n));
  out.push({
    ok: missing.length === 0,
    label: "1. All settings are filled in (Vercel)",
    detail: missing.length ? `Missing: ${missing.join(", ")}` : "All five are there.",
  });
  if (missing.length) return out;

  // The private key must be the base64 text exactly as Mux gave it.
  let keyReadable = false;
  try {
    createPrivateKey(Buffer.from(process.env.MUX_SIGNING_PRIVATE_KEY!.trim(), "base64").toString("utf8"));
    keyReadable = true;
  } catch {
    // not readable
  }
  out.push({
    ok: keyReadable,
    label: "2. MUX_SIGNING_PRIVATE_KEY can be read",
    detail: keyReadable
      ? "Looks like a proper private key."
      : "Not a valid key. It may be cut short, have extra characters, or be the wrong value (e.g. the key ID or token secret pasted here).",
  });

  // Token works at all?
  const tokenRes = await muxApi("/video/v1/assets?limit=1");
  out.push({
    ok: tokenRes.ok,
    label: "3. Mux token (MUX_TOKEN_ID + MUX_TOKEN_SECRET) is accepted",
    detail: tokenRes.ok
      ? "Mux accepts the token."
      : tokenRes.status === 401
        ? "Mux says 401: the ID or secret is wrong (or swapped)."
        : `Mux says ${tokenRes.status}: the token is missing Mux Video permission.`,
  });

  // Signing key belongs to the same Mux environment as the token?
  const kid = process.env.MUX_SIGNING_KEY_ID!.trim();
  const keyRes = await muxApi(`/system/v1/signing-keys/${encodeURIComponent(kid)}`);
  out.push({
    ok: keyRes.ok ? true : keyRes.status === 404 ? false : null,
    label: "4. Signing key ID exists in the token's Mux environment",
    detail: keyRes.ok
      ? "Found it."
      : keyRes.status === 404
        ? "Not found: the signing key was deleted in Mux, or it's in a different environment from the token."
        : `Couldn't check (Mux says ${keyRes.status}; the token may not have "System" permission). See check 6.`,
  });

  // The latest real video.
  const admin = createAdminClient();
  const { data: video } = admin
    ? await admin
        .from("match_videos")
        .select("provider_asset_id, provider_playback_id")
        .eq("status", "ready")
        .eq("provider", "mux")
        .not("provider_playback_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  if (!video) {
    out.push({ ok: null, label: "5–6. Latest video", detail: "No uploaded video found to test with." });
    return out;
  }

  const assetRes = await muxApi(`/video/v1/assets/${encodeURIComponent(video.provider_asset_id!)}`);
  out.push({
    ok: assetRes.ok,
    label: "5. The latest uploaded video is in the token's Mux environment",
    detail: assetRes.ok
      ? "Yes."
      : assetRes.status === 404
        ? "No: Mux can't find it with this token. The video is in a different environment, or was deleted in Mux."
        : `Mux says ${assetRes.status}.`,
  });

  if (keyReadable) {
    const id = video.provider_playback_id!;
    const token = signMuxToken(id, "v", 300);
    const playRes = await fetch(`https://stream.mux.com/${encodeURIComponent(id)}.m3u8?token=${token}`, {
      cache: "no-store",
    });
    let why = "";
    if (!playRes.ok) why = (await playRes.text()).replace(/\s+/g, " ").slice(0, 200);
    out.push({
      ok: playRes.ok,
      label: "6. The latest video can be played with a signed link",
      detail: playRes.ok
        ? "Yes: playback works. If the phone still shows an error, tell Claude."
        : `No (Mux says ${playRes.status}${why ? `: ${why}` : ""}). Usually the signing key ID and private key don't match each other, or don't belong to the video's environment.`,
    });
  }
  return out;
}

async function Checks() {
  await connection();
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const me = claims?.claims?.sub;
  if (!me) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", me).maybeSingle();
  if (profile?.role !== "admin") notFound();

  let results: Result[];
  try {
    results = await runChecks();
  } catch (e) {
    results = [{ ok: false, label: "The check itself failed", detail: String(e).slice(0, 200) }];
  }
  return (
    <ul className="space-y-3">
      {results.map((r) => (
        <li key={r.label} className="rounded-2xl border border-line bg-pitch-raised p-4 text-sm">
          <p className="font-semibold">
            <span className={r.ok === true ? "text-lime" : r.ok === false ? "text-workon" : "text-muted"}>
              {r.ok === true ? "✓" : r.ok === false ? "✗" : "?"}
            </span>{" "}
            {r.label}
          </p>
          <p className="mt-1 text-muted">{r.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export default function VideoCheckPage() {
  return (
    <AuthShell title="Video check">
      <p className="mb-4 text-sm text-muted">Tests each Mux setting. No keys are shown.</p>
      <Suspense fallback={<p className="text-muted">Checking with Mux…</p>}>
        <Checks />
      </Suspense>
    </AuthShell>
  );
}
