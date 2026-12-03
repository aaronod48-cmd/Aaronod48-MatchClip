// End-to-end check of AI suggestions with the PRETEND AI (VIDEO_PROVIDER=fake):
// an adult on the AI testing list gets suggestions for the coach; a teen on
// the same list (by mistake) never has footage sent; the coach uses and
// dismisses suggestions; the admin's AI page works. LOCAL only.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = process.env.APP_URL ?? "http://localhost:3000";
const API = process.env.SUPABASE_LOCAL_URL ?? "http://127.0.0.1:54321";
const KEY = process.env.SUPABASE_LOCAL_SECRET_KEY;
if (!API.includes("127.0.0.1") && !API.includes("localhost")) throw new Error("Local Supabase only!");
if (!KEY) throw new Error("Set SUPABASE_LOCAL_SECRET_KEY (see docs/testing.md)");

const stamp = Date.now();
const S = stamp % 100000;
const PASSWORD = "goodpass123";
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures++;
};
const gone = (loc) => loc.first().waitFor({ state: "hidden", timeout: 4000 }).then(() => true, () => false);
const visible = (loc, timeout = 8000) => loc.first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", Prefer: "return=representation" };
async function api(path, body, method = "POST") {
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
async function makeUser(name, metadata = {}) {
  return api("/auth/v1/admin/users", { email: `${name}.${stamp}@test.local`, password: PASSWORD, email_confirm: true, user_metadata: { display_name: name, ...metadata } });
}
async function logIn(browser, email) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.goto(`${APP}/login`);
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", PASSWORD);
  await page.click("form button[type=submit] >> nth=0");
  await page.waitForURL(/\/dashboard/);
  return page;
}
async function poll(fn, ms = 10000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 300));
  }
}
const year = new Date().getFullYear();

const coach = await makeUser("aicoach");
const admin = await makeUser("aiadmin");
await api(`/rest/v1/profiles?id=eq.${admin.id}`, { role: "admin" }, "PATCH");
await api(`/rest/v1/profiles?id=eq.${coach.id}`, { role: "coach" }, "PATCH");
const adultUser = await makeUser("aiadult", { account_type: "player" });
const parent = await makeUser("aiparent");
const [adult, teen] = await api("/rest/v1/players", [
  { first_name: `Senior${S}`, birth_year: year - 30, user_id: adultUser.id },
  { first_name: `Teen${S}`, birth_year: year - 15, user_id: null },
]);
await api("/rest/v1/guardianships", [{ guardian_id: parent.id, player_id: teen.id }]);
await api("/rest/v1/consents", [{ player_id: teen.id, guardian_id: parent.id, consent_version: "v1-draft" }]);
await api("/rest/v1/coach_assignments", [{ coach_id: coach.id, player_id: adult.id }, { coach_id: coach.id, player_id: teen.id }]);

const today = new Date().toISOString().slice(0, 10);
const [ma, mt] = await api("/rest/v1/matches", [adult, teen].map((p) => ({
  player_id: p.id, match_date: today, opponent: "Rovers", team_shape: "4-4-2", kit_colour: "Red", shirt_number: 9,
  position: "RST", tap_half: "full", tap_seconds: 20, tap_x: 0.4, tap_y: 0.5, status: "uploading",
})));
await api("/rest/v1/match_videos", [ma, mt].flatMap((m) => ["full"].map((half) => ({
  match_id: m.id, half, provider: "fake", provider_asset_id: `fake-asset-${half}-${m.id}`,
  provider_playback_id: `fake-playback-${half}-${m.id}`, status: "ready", duration_seconds: 125,
}))));

// The admin switches AI on and puts BOTH on the testing list (the teen by mistake).
const [settingsBefore] = await api("/rest/v1/app_settings?select=ai_enabled", undefined, "GET");
await api("/rest/v1/app_settings?id=eq.true", { ai_enabled: true }, "PATCH");
await api("/rest/v1/ai_testing_players", [{ player_id: adult.id }, { player_id: teen.id }]);

const browser = await chromium.launch();
try {
  // ---- The adult sends their match to the coach ----
  const a = await logIn(browser, adultUser.email);
  await a.goto(`${APP}/matches/${ma.id}`);
  await a.getByRole("button", { name: "Send to coach" }).click();
  await a.waitForURL(/sent=1/);
  const runs = await poll(async () => {
    const r = await api(`/rest/v1/ai_runs?match_id=eq.${ma.id}&select=status,provider,provider_job`, undefined, "GET");
    return r.length === 1 && r.every((x) => x.provider_job) ? r : null;
  });
  check(Boolean(runs), "sending the adult's match starts AI on the full match");
  check(runs?.every((r) => r.provider === "fake" && r.status === "started"), "using the pretend AI, still working");

  // ---- The parent sends the teen's match ----
  const p = await logIn(browser, parent.email);
  await p.goto(`${APP}/matches/${mt.id}`);
  await p.getByRole("button", { name: "Send to coach" }).click();
  await p.waitForURL(/sent=1/);
  await new Promise((r) => setTimeout(r, 2000)); // give the background step time to (not) run
  const teenRuns = await api(`/rest/v1/ai_runs?match_id=eq.${mt.id}&select=id`, undefined, "GET");
  check(teenRuns.length === 0, "the teen's footage is NEVER sent to AI, even on the testing list");

  // ---- The coach opens the review: results are collected ----
  const c = await logIn(browser, coach.email);
  await c.goto(`${APP}/review/${ma.id}`); // 1st check: pretend AI still working
  const none = await api(`/rest/v1/ai_suggestions?match_id=eq.${ma.id}&select=id`, undefined, "GET");
  check(none.length === 0, "nothing stored while the AI is still working");
  await c.goto(`${APP}/review/${ma.id}`); // 2nd check: done
  const sugg = await poll(async () => {
    const s = await api(`/rest/v1/ai_suggestions?match_id=eq.${ma.id}&select=start_seconds,end_seconds,note,status,tags(name)&order=start_seconds`, undefined, "GET");
    return s.length === 3 ? s : null;
  });
  check(Boolean(sugg), "3 suggestions stored");
  check(sugg?.filter((s) => s.tags?.name === "Shooting").length === 1, "the shot is tagged Shooting");
  check(sugg?.filter((s) => s.tags?.name === "Passing").length === 1, "the through ball is tagged Passing");
  check(sugg?.filter((s) => s.tags === null).length === 1, "a moment with no football words is left untagged");
  check(sugg?.every((s) => s.status === "pending"), "all waiting for the coach");
  const done = await api(`/rest/v1/ai_runs?match_id=eq.${ma.id}&select=status`, undefined, "GET");
  check(done.every((r) => r.status === "done"), "the AI run is marked done");

  // ---- The player never sees AI output ----
  await a.goto(`${APP}/matches/${ma.id}`);
  const playerText = await a.locator("main").innerText();
  check(!playerText.includes("Shot from the edge of the box"), "the player's page shows no AI text");

  // ---- Opening the review again does not analyse twice ----
  const allRuns = await api(`/rest/v1/ai_runs?match_id=eq.${ma.id}&select=id`, undefined, "GET");
  check(allRuns.length === 1, "the match is analysed only once");

  // ===================== Step 3: the coach's review screen =====================
  await c.goto(`${APP}/review/${ma.id}`);
  const box = c.getByRole("region", { name: "AI suggestions" });
  check(await visible(box.getByText("AI suggestions · Full match (3)")), "coach sees 3 AI suggestions for the full match");
  check(await visible(box.getByText("AI guess: Shooting")), "with the AI's tag guess");
  if (process.env.SCREENSHOTS) await box.screenshot({ path: "docs/screenshot-ai-suggestions.png" });
  await box.locator("li", { hasText: "Players gather near the bench" }).getByRole("button", { name: "Dismiss" }).click();
  await poll(async () => (await box.getByText("AI suggestions · Full match (2)").count()) > 0, 5000);
  const dismissed = await poll(async () => {
    const r = await api(`/rest/v1/ai_suggestions?match_id=eq.${ma.id}&status=eq.dismissed&select=id`, undefined, "GET");
    return r.length === 1;
  });
  check(dismissed, "Dismiss hides it and records it");

  await box.locator("li", { hasText: "Shot from the edge of the box" }).getByRole("button", { name: "Use it" }).click();
  check(await visible(c.getByText("New clip from AI suggestion")), "Use it fills the clip form");
  check(await visible(c.getByText("Mark start · 0:12.0")) && await visible(c.getByText("Mark end · 0:19.0")), "with the AI's times");
  check((await c.getByRole("button", { name: "Shooting", exact: true }).getAttribute("aria-pressed")) === "true", "and the AI's tag picked");
  check((await c.getByLabel("Strength note").inputValue()) === "", "the strength note is left for the coach to write");
  if (process.env.SCREENSHOTS) await c.getByText("New clip from AI suggestion").locator("..").screenshot({ path: "docs/screenshot-ai-use-it.png" });
  await c.getByRole("button", { name: "Duels", exact: true }).click();
  await c.getByLabel("Strength note").fill(`Coach words ${S}`);
  await c.getByRole("button", { name: "Save clip" }).click();
  await c.getByText("Clip saved.").waitFor({ timeout: 8000 });
  const used = await poll(async () => {
    const r = await api(`/rest/v1/ai_suggestions?match_id=eq.${ma.id}&status=eq.used&select=clip_id`, undefined, "GET");
    return r.length === 1 && r[0].clip_id ? r[0] : null;
  });
  check(Boolean(used), "the suggestion is marked used and linked to the clip");
  const ctags = used ? await api(`/rest/v1/clip_tags?clip_id=eq.${used.clip_id}&select=source,confirmed_by,tags(name)`, undefined, "GET") : [];
  const shootTag = ctags.find((t) => t.tags.name === "Shooting");
  check(shootTag?.source === "ai" && shootTag?.confirmed_by === coach.id, "the kept AI tag is recorded as AI-suggested, coach-confirmed");
  check(ctags.find((t) => t.tags.name === "Duels")?.source === "coach", "the coach's extra tag is a coach tag");
  const [clipRow] = used ? await api(`/rest/v1/clips?id=eq.${used.clip_id}&select=strength_note,status`, undefined, "GET") : [{}];
  check(clipRow.strength_note === `Coach words ${S}` && clipRow.status === "draft", "the clip has the coach's words and is a draft");

  // Editing the clip later keeps the AI record
  await c.locator("li", { hasText: `Coach words ${S}` }).getByRole("button", { name: "Edit" }).click();
  await c.getByLabel("Strength note").fill(`Coach words ${S} edited`);
  await c.getByRole("button", { name: "Update clip" }).click();
  await c.getByText("Clip updated.").waitFor({ timeout: 8000 });
  const after = used ? await api(`/rest/v1/clip_tags?clip_id=eq.${used.clip_id}&select=source,tags(name)`, undefined, "GET") : [];
  check(after.find((t) => t.tags.name === "Shooting")?.source === "ai", "editing the clip keeps the AI-suggested record");

  await c.reload();
  check(await visible(c.getByRole("region", { name: "AI suggestions" }).getByText("AI suggestions · Full match (1)")), "only the untouched suggestion is left");

  // ===================== Step 3: the admin's AI page =====================
  // The owner is both admin and coach: the admin only sees matches of players they coach.
  await api("/rest/v1/coach_assignments", [{ coach_id: admin.id, player_id: adult.id }]);
  const ad = await logIn(browser, admin.email);
  await ad.getByRole("link", { name: /AI suggestions/ }).click();
  await ad.waitForURL(/\/admin\/ai/);
  check(await visible(ad.getByText("Switched ON")), "admin sees AI is on");
  check(await visible(ad.getByText(`Senior${S}`).first()), "the adult is on the testing list");
  check(await visible(ad.getByText("Under 18 (or might be): AI will never run").first()), "the teen is flagged: AI will never run");
  const options = await ad.locator("#ai-add-player option").allTextContents();
  check(!options.some((o) => o.includes(`Teen${S}`)), "a teen can't be picked to add");
  await ad.locator("li", { hasText: `Teen${S}` }).getByRole("button", { name: "Remove" }).click();
  await ad.waitForURL(/msg=removed/);
  check((await api(`/rest/v1/ai_testing_players?player_id=eq.${teen.id}`, undefined, "GET")).length === 0, "admin removes the teen from the list");
  check(await visible(ad.getByText("3 suggestions")), "the adult's match shows its suggestions");
  if (process.env.SCREENSHOTS) await ad.screenshot({ path: "docs/screenshot-ai-admin.png", fullPage: true });
  const analysedRow = ad.locator("li", { hasText: `Senior${S}` }).filter({ hasText: "Rovers" });
  check(await gone(analysedRow.getByRole("button", { name: "Run AI now" })), "no 'Run AI now' on a match that's already been analysed");
  await analysedRow.getByRole("link", { name: "AI details" }).click();
  await ad.waitForURL(/\/admin\/ai\/runs\//);
  check(await visible(ad.getByText("Moments from Mux")), "AI details shows what came back from the AI service");
  check(await visible(ad.getByText("Kept as 0:12–0:19 · tag: Shooting")), "and what the app did with each moment");
  check(await visible(ad.getByText("Players gather near the bench")), "including the AI's own description");
  await ad.goto(`${APP}/admin/ai`);

  // A second match, sent to the coach before AI was involved: Run AI now, with the answer shown on that match.
  const [m2] = await api("/rest/v1/matches", [{
    player_id: adult.id, match_date: today, opponent: "United", team_shape: "4-4-2", kit_colour: "Red", shirt_number: 9,
    position: "RST", tap_half: "full", tap_seconds: 20, tap_x: 0.4, tap_y: 0.5, status: "in_review",
  }]);
  await api("/rest/v1/match_videos", [{ match_id: m2.id, half: "full", provider: "fake", provider_asset_id: `fake-asset-full-${m2.id}`,
    provider_playback_id: `fake-playback-full-${m2.id}`, status: "ready", duration_seconds: 125 }]);
  await ad.getByRole("button", { name: "Switch AI off" }).click();
  await ad.waitForURL(/msg=off/);
  const [st] = await api("/rest/v1/app_settings?select=ai_enabled", undefined, "GET");
  check(st.ai_enabled === false, "admin switches AI off");
  const row2 = ad.locator("li", { hasText: `Senior${S}` }).filter({ hasText: "United" });
  await row2.getByRole("button", { name: "Run AI now" }).click();
  await ad.waitForURL(/msg=refused/);
  check(await visible(ad.locator("li", { hasText: "United" }).getByText(/Not sent: AI must be switched on/)), "with AI off, Run AI now explains why, right on that match");
  check((await api(`/rest/v1/ai_runs?match_id=eq.${m2.id}&select=id`, undefined, "GET")).length === 0, "and nothing is sent");
  await ad.getByRole("button", { name: "Switch AI on" }).click();
  await ad.waitForURL(/msg=on/);
  await ad.locator("li", { hasText: `Senior${S}` }).filter({ hasText: "United" }).getByRole("button", { name: "Run AI now" }).click();
  await ad.waitForURL(/msg=started/);
  check(await visible(ad.locator("li", { hasText: "United" }).getByText(/Sent to AI/)), "with AI on, Run AI now says 'Sent to AI' on that match");
  check(await visible(ad.locator("li", { hasText: "United" }).getByText("AI is working…")), "and shows the AI is working");
  check((await api(`/rest/v1/ai_runs?match_id=eq.${m2.id}&select=id`, undefined, "GET")).length === 1, "one AI run started");
  await ad.getByRole("button", { name: "Switch AI off" }).click();
  await ad.waitForURL(/msg=off/);

  // A coach can't open the admin AI page
  await c.goto(`${APP}/admin/ai`);
  check(!(await visible(c.getByText("AI testing list"), 3000)), "a coach can't open the AI admin page");
} catch (e) {
  console.log("✗ crashed:", e.message);
  failures++;
} finally {
  await browser.close();
  await api(`/rest/v1/ai_testing_players?player_id=in.(${adult.id},${teen.id})`, undefined, "DELETE");
  await api("/rest/v1/app_settings?id=eq.true", { ai_enabled: settingsBefore?.ai_enabled ?? false }, "PATCH");
}
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
