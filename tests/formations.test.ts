import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formationProblem,
  formationRules,
  formations,
  fullVideoKeepDays,
  maxVideoMinutes,
  normaliseFormation,
  positionLabel,
  positionsFor,
  quickFormations,
} from "@/config/formations";

const sql = readdirSync("supabase/migrations")
  .sort()
  .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"))
  .join("\n");

function lastDefinition(fn: string) {
  const matches = [...sql.matchAll(new RegExp(`create (?:or replace )?function private\\.${fn}\\([^)]*\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`, "gi"))];
  return matches.at(-1)?.[1] ?? "";
}

describe("team shapes match the database", () => {
  it("has the same positions for each shape", () => {
    const body = lastDefinition("valid_position");
    for (const [shape, positions] of Object.entries(formations)) {
      const m = body.match(new RegExp(`'${shape}' and p_position = any \\(array\\[([^\\]]+)\\]`));
      const dbCodes = (m?.[1] ?? "").match(/'([^']+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
      expect(dbCodes.sort()).toEqual(positions.map((p) => p.code).sort());
    }
  });

  it("has 11 positions per shape, each with a spot on the pitch", () => {
    for (const positions of Object.values(formations)) {
      expect(positions).toHaveLength(11);
      for (const p of positions) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
      }
    }
  });

  it("keeps the same video rules as the database", () => {
    expect(lastDefinition("full_video_keep_days")).toContain(`select ${fullVideoKeepDays}`);
    expect(lastDefinition("max_video_seconds")).toContain(`select ${maxVideoMinutes} * 60`);
  });
});

describe("typed formations", () => {
  it("tidies what people type", () => {
    expect(normaliseFormation(" 4 2 3 1 ")).toBe("4-2-3-1");
    expect(normaliseFormation("4–2–3–1")).toBe("4-2-3-1");
    expect(normaliseFormation("4.4.2")).toBe("4-4-2");
    expect(normaliseFormation("3--5-2-")).toBe("3-5-2");
  });

  it("accepts sensible formations, including small-sided", () => {
    for (const f of ["4-4-2", "4-2-3-1", "3-5-2", "4-1-4-1", "2-3-1", "3-2-3", "3-3"]) expect(formationProblem(f)).toBeNull();
    for (const q of quickFormations) expect(formationProblem(q.shape)).toBeNull();
  });

  it("explains what's wrong in plain English", () => {
    expect(formationProblem("4-4-4")).toMatch(/12 outfield players/);
    expect(formationProblem("4-4-2-1-1-1")).toMatch(/2 to 5 lines/);
    expect(formationProblem("10")).toMatch(/2 to 5 lines/);
    expect(formationProblem("6-3-1")).toMatch(/1 to 5 players/);
    expect(formationProblem("4-0-4")).toMatch(/1 to 5 players/);
    expect(formationProblem("four-four-two")).toMatch(/numbers with dashes/);
    expect(formationProblem("")).toMatch(/enter your formation/);
  });

  it("works out every position: keeper plus each line from the back", () => {
    const p = positionsFor("4-2-3-1");
    expect(p).toHaveLength(11);
    expect(p.map((x) => x.label)).toEqual([
      "Goalkeeper",
      "Left back", "Left centre back", "Right centre back", "Right back",
      "Left defensive midfield", "Right defensive midfield",
      "Left attacking midfield", "Attacking midfield", "Right attacking midfield",
      "Striker",
    ]);
    expect(positionsFor("4-3-3").slice(-3).map((x) => x.label)).toEqual(["Left winger", "Striker", "Right winger"]);
    expect(positionsFor("3-5-2").map((x) => x.label)).toContain("Centre midfield");
    expect(positionsFor("2-3-1")).toHaveLength(7); // 7-a-side
    expect(positionsFor("4-4-4")).toEqual([]);
  });

  it("puts every spot on the pitch, back to front", () => {
    for (const q of quickFormations) {
      const p = positionsFor(q.shape);
      for (const s of p) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(1);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThanOrEqual(1);
      }
      expect(new Set(p.map((s) => s.code)).size).toBe(p.length);
    }
  });

  it("still names positions on matches added before typed formations", () => {
    expect(positionLabel("4-3-3", "RW")).toBe("Right winger");
    expect(positionLabel("4-4-2", "2.1")).toBe("Left midfield");
  });

  it("uses the same rules as the database", () => {
    const body = lastDefinition("valid_team_shape");
    const r = formationRules;
    expect(body).toContain(`'^[1-${r.maxPerLine}](-[1-${r.maxPerLine}]){${r.minLines - 1},${r.maxLines - 1}}$'`);
    expect(body).toContain(`between ${r.minOutfield} and ${r.maxOutfield}`);
  });
});
