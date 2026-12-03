/**
 * Turns the "key moments" the AI service finds into suggestions for the
 * coach: a start/end time, a best-guess tag, and a short note.
 *
 * Mux AI doesn't know our tags, so we pick one ourselves by looking for
 * football words in the moment's title and description. If nothing fits,
 * the tag is left empty and the coach chooses.
 *
 * Plain functions (no server or database), so they can be tested quickly.
 */

export type AiMoment = {
  start_time: number;
  end_time: number;
  overall_score?: number;
  title?: string;
  visual_narrative?: string;
  audible_narrative?: string;
  notable_visual_concepts?: { concept: string; score?: number }[];
  notable_audible_concepts?: string[];
};

export type TagRef = { id: string; name: string };
export type SuggestionItem = {
  start: number;
  end: number;
  tag_id: string | null;
  note: string;
};

/** Clip length the coach usually wants (seconds). */
export const MIN_CLIP_SECONDS = 4;
export const MAX_CLIP_SECONDS = 30;
/** Never flood the coach: at most this many suggestions per video. */
export const MAX_SUGGESTIONS_PER_HALF = 15;
/** A full match is one video, so it gets more (Mux's maximum is 25). */
export const MAX_SUGGESTIONS_FULL_MATCH = 25;
export const maxMomentsFor = (half: string) =>
  half === "full" ? MAX_SUGGESTIONS_FULL_MATCH : MAX_SUGGESTIONS_PER_HALF;

/** Football words that point to each starter tag (matched as whole words, any case). */
export const TAG_KEYWORDS: Record<string, string[]> = {
  shooting: [
    "shot",
    "shots",
    "shoots",
    "shooting",
    "strike",
    "strikes",
    "finish",
    "finishes",
    "volley",
    "scores",
    "goal attempt",
    "on target",
    "shot on goal",
  ],
  "1v1 attack": [
    "dribble",
    "dribbles",
    "dribbling",
    "takes on",
    "beats the defender",
    "beats a defender",
    "skill move",
    "one-on-one",
    "1v1",
    "runs at",
  ],
  "1v1 defence": [
    "jockey",
    "jockeys",
    "stops the attacker",
    "defends one-on-one",
    "one-on-one defending",
    "beaten",
    "gets past him",
    "gets past her",
  ],
  passing: [
    "pass",
    "passes",
    "passing",
    "cross",
    "crosses",
    "through ball",
    "assist",
    "long ball",
    "switch of play",
    "distribution",
  ],
  duels: [
    "duel",
    "duels",
    "challenge",
    "challenges",
    "header",
    "aerial",
    "tackle",
    "tackles",
    "shoulder",
    "battle",
    "contest",
    "50-50",
  ],
  "first touch": ["first touch", "control", "controls", "receives", "receiving", "trap", "traps", "touch"],
  positioning: [
    "position",
    "positioning",
    "positioned",
    "off the ball",
    "run into space",
    "makes a run",
    "shape",
    "space",
  ],
  pressing: ["press", "presses", "pressing", "closes down", "closing down", "chases", "harries"],
  defending: [
    "defend",
    "defends",
    "defending",
    "block",
    "blocks",
    "clearance",
    "clears",
    "interception",
    "intercepts",
    "save",
    "saves",
    "goal line",
  ],
  transition: [
    "counter",
    "counterattack",
    "counter-attack",
    "on the break",
    "breakaway",
    "transition",
    "turnover",
    "wins the ball back",
    "fast break",
  ],
};

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countHits(text: string, words: string[]): number {
  let hits = 0;
  for (const w of words) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRegex(w.toLowerCase())}($|[^a-z0-9])`, "g");
    hits += (text.match(re) ?? []).length * (w.includes(" ") ? 2 : 1); // phrases count double
  }
  return hits;
}

/** Best-guess tag for a moment, or null if nothing fits. Only active tags are passed in. */
export function guessTag(moment: AiMoment, tags: TagRef[]): string | null {
  const title = (moment.title ?? "").toLowerCase();
  const rest = [
    moment.visual_narrative,
    moment.audible_narrative,
    ...(moment.notable_visual_concepts ?? []).map((c) => c.concept),
    ...(moment.notable_audible_concepts ?? []),
  ]
    .filter(Boolean)
    .join(" . ")
    .toLowerCase();

  let best: { id: string; score: number } | null = null;
  for (const tag of tags) {
    const words = TAG_KEYWORDS[tag.name.toLowerCase()] ?? [tag.name];
    const score = countHits(title, words) * 2 + countHits(rest, words); // the title matters most
    if (score > 0 && (!best || score > best.score)) best = { id: tag.id, score };
  }
  return best?.id ?? null;
}

/** Keeps a clip inside the video and between the min and max length. Null if unusable. */
export function fitClip(
  start: number,
  end: number,
  durationSeconds: number | null,
): { start: number; end: number } | null {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const limit = durationSeconds && durationSeconds > 0 ? durationSeconds : Infinity;
  let s = Math.max(0, start);
  let e = Math.min(end, limit);
  if (s >= limit) return null;
  if (e - s > MAX_CLIP_SECONDS) {
    const mid = (s + e) / 2; // keep the middle of a long moment
    s = Math.max(0, mid - MAX_CLIP_SECONDS / 2);
    e = s + MAX_CLIP_SECONDS;
  }
  if (e - s < MIN_CLIP_SECONDS) {
    const pad = (MIN_CLIP_SECONDS - (e - s)) / 2;
    s = Math.max(0, s - pad);
    e = Math.min(limit, s + MIN_CLIP_SECONDS);
    s = Math.max(0, e - MIN_CLIP_SECONDS);
  }
  if (e <= s) return null;
  return { start: Math.round(s * 100) / 100, end: Math.round(e * 100) / 100 };
}

function noteFor(m: AiMoment): string {
  const title = (m.title ?? "").trim();
  const what = (m.visual_narrative ?? m.audible_narrative ?? "").trim();
  const text = title && what ? `${title}: ${what}` : title || what || "Key moment";
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

/** The whole conversion: best-scoring moments first, capped, then back in match order. */
export function momentsToSuggestions(
  moments: AiMoment[],
  tags: TagRef[],
  durationSeconds: number | null,
  maxSuggestions: number = MAX_SUGGESTIONS_PER_HALF,
): SuggestionItem[] {
  const items: (SuggestionItem & { score: number })[] = [];
  for (const m of moments ?? []) {
    const fit = fitClip(Number(m.start_time), Number(m.end_time), durationSeconds);
    if (!fit) continue;
    items.push({
      ...fit,
      tag_id: guessTag(m, tags),
      note: noteFor(m),
      score: Number(m.overall_score ?? 0),
    });
  }
  return items
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSuggestions)
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, tag_id, note }) => ({ start, end, tag_id, note }));
}

/** What we ask the AI service for (Mux AI "find key moments"). */
export function keyMomentsRequest(assetId: string, tags: TagRef[], maxMoments: number = MAX_SUGGESTIONS_PER_HALF) {
  return {
    parameters: {
      asset_id: assetId,
      max_moments: Math.min(25, maxMoments),
      use_shots: true, // match videos rarely have useful speech: judge by what's on screen
      target_duration: { min: MIN_CLIP_SECONDS, max: 20 },
      output_steering: {
        // Stand-alone action moments. ("educational_takeaways" found nothing in a
        // 111-minute Veo match with no commentary: 0 moments.)
        selection_strategy: "standalone_hooks",
        rubric_priorities: ["clarity_in_isolation", "emotional_intensity"],
        title_style: "descriptive",
        audience:
          "Football coaches looking for the key action in a match: shots, saves, tackles, dribbles, passes, chances",
        topic_taxonomy: {
          name: "Football coaching tags",
          values: tags.slice(0, 50).map((t) => ({ label: t.name.slice(0, 100) })),
          allow_other: true,
        },
      },
    },
  };
}
