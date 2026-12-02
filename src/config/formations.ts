/**
 * TEAM SHAPES (formations) and positions, used when adding a match and on
 * the "tap yourself" screen.
 *
 * Since 3 Dec 2026 the player or parent TYPES their formation (e.g. 4-2-3-1),
 * with quick buttons for common ones. Positions are worked out from the
 * numbers: keeper, then each line from the back. A position code is
 * "line.spot" counted from the back and from the left (e.g. "2.1" = left
 * player of the second line), or "GK".
 *
 * The same rules are checked by the database (private.valid_team_shape and
 * private.valid_position in supabase/migrations). A test fails if they differ.
 *
 * x, y are where each position sits on a pitch drawing, as fractions:
 * x = 0 left touchline, 1 right touchline; y = 0 own goal, 1 opponent's goal.
 */
export type Position = { code: string; label: string; x: number; y: number };

/** What a typed formation may look like (also checked by the database). */
export const formationRules = { minLines: 2, maxLines: 5, maxPerLine: 5, minOutfield: 6, maxOutfield: 10 } as const;

/** Quick buttons on "Add a match". The last two are for 7-a-side and 9-a-side junior football. */
export const quickFormations = [
  { shape: "4-4-2", note: "" },
  { shape: "4-3-3", note: "" },
  { shape: "4-2-3-1", note: "" },
  { shape: "3-5-2", note: "" },
  { shape: "4-5-1", note: "" },
  { shape: "3-4-3", note: "" },
  { shape: "2-3-1", note: "7-a-side" },
  { shape: "3-2-3", note: "9-a-side" },
] as const;

/** Tidies what someone typed: "4 2 3 1", "4–2–3–1" or "4.2.3.1" all become "4-2-3-1". */
export function normaliseFormation(input: string): string {
  return input
    .trim()
    .replace(/[\s.\u2010-\u2015/]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A plain-English problem with a formation, or null if it's fine. */
export function formationProblem(shape: string): string | null {
  const r = formationRules;
  if (!shape) return "Please enter your formation, e.g. 4-4-2.";
  if (!/^[0-9]+(-[0-9]+)*$/.test(shape)) return "Use numbers with dashes between them, e.g. 4-2-3-1.";
  const lines = shape.split("-").map(Number);
  if (lines.length < r.minLines || lines.length > r.maxLines)
    return `A formation has ${r.minLines} to ${r.maxLines} lines, e.g. 4-4-2 or 4-2-3-1.`;
  if (lines.some((n) => n < 1 || n > r.maxPerLine)) return `Each line has 1 to ${r.maxPerLine} players.`;
  const total = lines.reduce((a, b) => a + b, 0);
  if (total < r.minOutfield || total > r.maxOutfield)
    return `That adds up to ${total} outfield players. Please check your formation (${r.minOutfield} to ${r.maxOutfield}, not counting the keeper).`;
  return null;
}

const sideNames: Record<number, string[]> = {
  1: ["Centre"],
  2: ["Left", "Right"],
  3: ["Left", "Centre", "Right"],
  4: ["Left", "Left centre", "Right centre", "Right"],
  5: ["Left", "Left centre", "Centre", "Right centre", "Right"],
};

function labelFor(line: number, lines: number, spot: number, count: number): string {
  const side = sideNames[count][spot - 1];
  const outer = count >= 4 && (spot === 1 || spot === count);
  if (line === 1) {
    // Defence
    if (outer) return `${side} back`;
    if (side === "Centre") return "Centre back";
    return `${side.replace(" centre", "")} centre back`;
  }
  if (line === lines) {
    // Attack
    if (count === 1) return "Striker";
    if (count === 2) return `${side} striker`;
    if (spot === 1 || spot === count) return `${side} winger`;
    return side === "Centre" ? "Striker" : `${side.replace(" centre", "")} striker`;
  }
  // Midfield: with two or more midfield lines, the deepest is defensive and the highest attacking.
  const midLines = lines - 2;
  const role =
    midLines === 1 ? "midfield" : line === 2 ? "defensive midfield" : line === lines - 1 ? "attacking midfield" : "midfield";
  if (outer) return `${side} ${role === "midfield" ? "midfield" : role}`;
  if (side === "Centre") return role === "midfield" ? "Centre midfield" : role[0].toUpperCase() + role.slice(1);
  if (role === "midfield") return `${side.replace(" centre", "")} centre midfield`;
  return `${side.replace(" centre", "")} ${role}`;
}

/** Every position in a formation (keeper first), or [] if the formation isn't valid. */
export function positionsFor(shape: string): Position[] {
  if (formationProblem(shape)) return [];
  const lines = shape.split("-").map(Number);
  const out: Position[] = [{ code: "GK", label: "Goalkeeper", x: 0.5, y: 0.05 }];
  lines.forEach((count, i) => {
    const line = i + 1;
    const y = lines.length === 1 ? 0.5 : 0.22 + (i * 0.6) / (lines.length - 1);
    for (let spot = 1; spot <= count; spot++) {
      const x = count === 1 ? 0.5 : 0.15 + ((spot - 1) * 0.7) / (count - 1);
      out.push({ code: `${line}.${spot}`, label: labelFor(line, lines.length, spot, count), x, y });
    }
  });
  return out;
}

/** The positions to draw for a saved match (older matches used fixed 4-4-2 / 4-3-3 codes). */
export function positionsForMatch(shape: string, code: string): readonly Position[] {
  const legacy = (formations as Record<string, readonly Position[]>)[shape];
  if (legacy && code !== "GK" && legacy.some((p) => p.code === code)) return legacy;
  return positionsFor(shape);
}

/** Plain-English name of a saved match's position. */
export function positionLabel(shape: string, code: string): string | undefined {
  return positionsForMatch(shape, code).find((p) => p.code === code)?.label;
}

/** Fixed positions used by matches added before 3 Dec 2026 (still shown for those matches). */
export const formations = {
  "4-4-2": [
    { code: "GK", label: "Goalkeeper", x: 0.5, y: 0.05 },
    { code: "RB", label: "Right back", x: 0.85, y: 0.25 },
    { code: "RCB", label: "Right centre back", x: 0.62, y: 0.2 },
    { code: "LCB", label: "Left centre back", x: 0.38, y: 0.2 },
    { code: "LB", label: "Left back", x: 0.15, y: 0.25 },
    { code: "RM", label: "Right midfield", x: 0.85, y: 0.52 },
    { code: "RCM", label: "Right centre midfield", x: 0.62, y: 0.48 },
    { code: "LCM", label: "Left centre midfield", x: 0.38, y: 0.48 },
    { code: "LM", label: "Left midfield", x: 0.15, y: 0.52 },
    { code: "RST", label: "Right striker", x: 0.6, y: 0.8 },
    { code: "LST", label: "Left striker", x: 0.4, y: 0.8 },
  ],
  "4-3-3": [
    { code: "GK", label: "Goalkeeper", x: 0.5, y: 0.05 },
    { code: "RB", label: "Right back", x: 0.85, y: 0.25 },
    { code: "RCB", label: "Right centre back", x: 0.62, y: 0.2 },
    { code: "LCB", label: "Left centre back", x: 0.38, y: 0.2 },
    { code: "LB", label: "Left back", x: 0.15, y: 0.25 },
    { code: "RCM", label: "Right centre midfield", x: 0.7, y: 0.48 },
    { code: "CM", label: "Centre midfield", x: 0.5, y: 0.42 },
    { code: "LCM", label: "Left centre midfield", x: 0.3, y: 0.48 },
    { code: "RW", label: "Right winger", x: 0.85, y: 0.78 },
    { code: "ST", label: "Striker", x: 0.5, y: 0.84 },
    { code: "LW", label: "Left winger", x: 0.15, y: 0.78 },
  ],
} as const satisfies Record<string, readonly Position[]>;


/** The full match is uploaded as one video (owner's choice), up to this long. */
export const maxVideoMinutes = 120;

/** The full match video is deleted this many days after the coach publishes; clips are kept. */
export const fullVideoKeepDays = 60;
