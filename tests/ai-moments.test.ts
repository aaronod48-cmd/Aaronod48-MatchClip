import { describe, expect, it } from "vitest";
import {
  MAX_CLIP_SECONDS,
  MAX_SUGGESTIONS_PER_HALF,
  MIN_CLIP_SECONDS,
  fitClip,
  guessTag,
  keyMomentsRequest,
  maxMomentsFor,
  momentsToSuggestions,
} from "@/lib/ai/moments";

const tags = [
  { id: "t-shoot", name: "Shooting" },
  { id: "t-pass", name: "Passing" },
  { id: "t-duel", name: "Duels" },
  { id: "t-press", name: "Pressing" },
  { id: "t-new", name: "Set pieces" }, // a tag the admin added later: matched by its own name
];

describe("guessing a tag for an AI moment", () => {
  it("finds the obvious tag from the title", () => {
    expect(guessTag({ start_time: 0, end_time: 5, title: "Shot from the edge of the box" }, tags)).toBe("t-shoot");
    expect(guessTag({ start_time: 0, end_time: 5, title: "Through ball splits the defence" }, tags)).toBe("t-pass");
  });
  it("uses the description and visual concepts too", () => {
    const m = { start_time: 0, end_time: 5, title: "Big moment", notable_visual_concepts: [{ concept: "aerial header challenge" }] };
    expect(guessTag(m, tags)).toBe("t-duel");
  });
  it("matches whole words only ('passenger' is not a pass)", () => {
    expect(guessTag({ start_time: 0, end_time: 5, title: "Passenger in the stand" }, tags)).toBeNull();
  });
  it("leaves the tag empty when nothing fits, so the coach chooses", () => {
    expect(guessTag({ start_time: 0, end_time: 5, title: "Players gather near the bench" }, tags)).toBeNull();
    const pause = { start_time: 0, end_time: 5, title: "Pause", visual_narrative: "A break in play." };
    expect(guessTag(pause, [...tags, { id: "t-trans", name: "Transition" }])).toBeNull();
  });
  it("matches a new tag by its own name", () => {
    expect(guessTag({ start_time: 0, end_time: 5, title: "Set pieces routine at the corner" }, tags)).toBe("t-new");
  });
  it("only suggests active tags it was given", () => {
    expect(guessTag({ start_time: 0, end_time: 5, title: "Great shot" }, [{ id: "t-pass", name: "Passing" }])).toBeNull();
  });
});

describe("fitting clip times", () => {
  it("keeps a normal moment as it is", () => {
    expect(fitClip(12, 19, 600)).toEqual({ start: 12, end: 19 });
  });
  it("stretches a very short moment to the minimum", () => {
    const c = fitClip(50, 51, 600)!;
    expect(c.end - c.start).toBeCloseTo(MIN_CLIP_SECONDS);
    expect(c.start).toBeLessThanOrEqual(50);
  });
  it("trims a long moment to the maximum, keeping the middle", () => {
    const c = fitClip(100, 200, 600)!;
    expect(c.end - c.start).toBe(MAX_CLIP_SECONDS);
    expect(c.start).toBe(135);
  });
  it("never goes before the start or past the end of the video", () => {
    expect(fitClip(-5, 3, 600)!.start).toBe(0);
    expect(fitClip(598, 610, 600)).toEqual({ start: 596, end: 600 });
    expect(fitClip(700, 710, 600)).toBeNull();
  });
  it("rejects nonsense times", () => {
    expect(fitClip(Number.NaN, 5, 600)).toBeNull();
  });
});

describe("turning moments into suggestions", () => {
  it("keeps the best moments, in match order, with a short note", () => {
    const moments = Array.from({ length: 25 }, (_, i) => ({
      start_time: i * 20,
      end_time: i * 20 + 8,
      overall_score: i / 25,
      title: `Moment ${i}`,
      visual_narrative: "x".repeat(400),
    }));
    const out = momentsToSuggestions(moments, tags, 600);
    expect(out).toHaveLength(MAX_SUGGESTIONS_PER_HALF);
    expect(out[0].start).toBe(200); // lowest-scoring ten dropped
    expect(out.map((s) => s.start)).toEqual([...out.map((s) => s.start)].sort((a, b) => a - b));
    expect(out.every((s) => s.note.length <= 300)).toBe(true);
  });
  it("drops moments outside the video", () => {
    expect(momentsToSuggestions([{ start_time: 900, end_time: 905 }], tags, 600)).toEqual([]);
  });
});

describe("full match videos", () => {
  it("allow up to 25 suggestions (Mux's maximum), halves 15", () => {
    expect(maxMomentsFor("full")).toBe(25);
    expect(maxMomentsFor("first")).toBe(15);
    expect(keyMomentsRequest("a", [], maxMomentsFor("full")).parameters.max_moments).toBe(25);
    const moments = Array.from({ length: 30 }, (_, i) => ({ start_time: i * 100, end_time: i * 100 + 8, overall_score: 0.5 }));
    expect(momentsToSuggestions(moments, [], 7200, 25)).toHaveLength(25);
  });
});

describe("what we ask the AI for", () => {
  it("judges by what's on screen and sends our tag list", () => {
    const body = keyMomentsRequest("asset_1", tags);
    expect(body.parameters.asset_id).toBe("asset_1");
    expect(body.parameters.use_shots).toBe(true);
    // Action moments, not "educational takeaways" (which found 0 moments in a real match with no commentary).
    expect(body.parameters.output_steering.selection_strategy).toBe("standalone_hooks");
    expect(body.parameters.output_steering.audience.length).toBeLessThanOrEqual(160);
    expect(body.parameters.max_moments).toBeLessThanOrEqual(25);
    expect(body.parameters.output_steering.topic_taxonomy.values.map((v) => v.label)).toContain("Shooting");
  });
});
