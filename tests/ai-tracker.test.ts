import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTrackerJobId, parseTrackerJob, tapForHalf, trackerRequest, trackerVideoUrl } from "@/lib/ai/tracker";

vi.mock("server-only", () => ({}));
const { getAiProvider } = await import("@/lib/ai/provider");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pemB64 = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }).toString()).toString("base64");

describe("player tracker request", () => {
  it("sends only the private link, the tap and the moment limit", () => {
    const body = trackerRequest("https://stream.mux.com/P.m3u8?token=T", { seconds: 61.5, x: 0.4, y: 0.7 }, 25);
    expect(Object.keys(body).sort()).toEqual(["max_moments", "tap_seconds", "tap_x", "tap_y", "video_url"]);
    expect(body).toMatchObject({ tap_seconds: 61.5, tap_x: 0.4, tap_y: 0.7, max_moments: 25 });
  });
  it("keeps the tap on the frame and the limit at 25", () => {
    const body = trackerRequest("u", { seconds: -3, x: 1.4, y: -0.2 }, 99);
    expect(body).toMatchObject({ tap_seconds: 0, tap_x: 1, tap_y: 0, max_moments: 25 });
  });
  it("builds a signed Mux link", () => {
    expect(trackerVideoUrl("abc", "tok")).toBe("https://stream.mux.com/abc.m3u8?token=tok");
  });
});

describe("reading the tracker's answer", () => {
  it("still working", () => {
    expect(parseTrackerJob({ status: "processing" })).toEqual({ state: "running" });
  });
  it("done, with moments", () => {
    const m = { start_time: 10, end_time: 18, title: "Near the ball" };
    expect(parseTrackerJob({ status: "completed", outputs: { moments: [m] } })).toEqual({ state: "done", moments: [m] });
  });
  it("failed, with the reason", () => {
    expect(parseTrackerJob({ status: "errored", errors: [{ message: "no frames" }] })).toEqual({
      state: "failed",
      error: "no frames",
    });
  });
  it("only accepts the tracker's own job ids", () => {
    expect(isTrackerJobId("fc-01ABCdef")).toBe(true);
    expect(isTrackerJobId("../jobs")).toBe(false);
    expect(isTrackerJobId("fc-abc/../x")).toBe(false);
  });
});

describe("which tap the tracker uses", () => {
  const match = { tap_half: "full", tap_seconds: "75.5", tap_x: "0.25", tap_y: "0.6" };
  it("uses the tap in the same video", () => {
    expect(tapForHalf(match, "full")).toEqual({ seconds: 75.5, x: 0.25, y: 0.6 });
  });
  it("no tap for a different half, or no tap at all", () => {
    expect(tapForHalf(match, "second")).toBeNull();
    expect(tapForHalf({ tap_half: null, tap_seconds: null, tap_x: null, tap_y: null }, "full")).toBeNull();
  });
});

describe("choosing the AI service", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const k of ["VIDEO_PROVIDER", "AI_PROVIDER", "MODAL_TRACKER_URL", "MODAL_TRACKER_KEY", "MODAL_TRACKER_SECRET"])
      delete process.env[k];
    process.env.MUX_TOKEN_ID = "id";
    process.env.MUX_TOKEN_SECRET = "secret";
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
  });

  it("uses Mux AI unless told otherwise", () => {
    expect(getAiProvider()?.name).toBe("mux");
  });
  it("never falls back to Mux when the tracker is chosen but not set up", () => {
    process.env.AI_PROVIDER = "tracker";
    expect(getAiProvider()).toBeNull();
  });
  it("uses the tracker when it's chosen and set up", () => {
    Object.assign(process.env, {
      AI_PROVIDER: "tracker",
      MODAL_TRACKER_URL: "https://example--player-tracker-api.modal.run/",
      MODAL_TRACKER_KEY: "wk-1",
      MODAL_TRACKER_SECRET: "ws-1",
    });
    const ai = getAiProvider();
    expect(ai?.name).toBe("tracker");
    expect(ai?.needsTap).toBe(true);
  });

  it("sends a signed link and the tap to the tracker, with its password", async () => {
    Object.assign(process.env, {
      AI_PROVIDER: "tracker",
      MODAL_TRACKER_URL: "https://example--player-tracker-api.modal.run",
      MODAL_TRACKER_KEY: "wk-1",
      MODAL_TRACKER_SECRET: "ws-1",
      MUX_SIGNING_KEY_ID: "KEY1",
      MUX_SIGNING_PRIVATE_KEY: pemB64,
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "fc-123" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const ai = getAiProvider()!;
    const id = await ai.start({
      assetId: "A",
      playbackId: "PB",
      tags: [],
      maxMoments: 25,
      tap: { seconds: 30, x: 0.5, y: 0.5 },
    });
    expect(id).toBe("fc-123");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example--player-tracker-api.modal.run/jobs");
    expect((init.headers as Record<string, string>)["Modal-Key"]).toBe("wk-1");
    const body = JSON.parse(String(init.body));
    expect(body.video_url).toMatch(/^https:\/\/stream\.mux\.com\/PB\.m3u8\?token=/);
    expect(body.tap_seconds).toBe(30);
  });

  it("refuses to start without the player's tap", async () => {
    Object.assign(process.env, {
      AI_PROVIDER: "tracker",
      MODAL_TRACKER_URL: "https://example.modal.run",
      MODAL_TRACKER_KEY: "k",
      MODAL_TRACKER_SECRET: "s",
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      getAiProvider()!.start({ assetId: "A", playbackId: "PB", tags: [], maxMoments: 25, tap: null }),
    ).rejects.toThrow(/tapped/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
