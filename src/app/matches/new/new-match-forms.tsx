"use client";

import { useActionState, useState } from "react";
import { createMatchAction, createMyPlayerProfileAction } from "@/app/matches/actions";
import { Field, Message, SubmitButton, TextLink } from "@/components/ui";
import {
  formationProblem,
  normaliseFormation,
  positionsFor,
  quickFormations,
  type Position,
} from "@/config/formations";

const selectClass =
  "mt-1 block w-full rounded-xl border border-line bg-pitch-raised px-4 py-3 text-base text-chalk focus:border-lime focus:outline-none";

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function NewMatchForm({
  players,
  preselected,
}: {
  players: { id: string; name: string }[];
  preselected?: string;
}) {
  const [state, action] = useActionState(createMatchAction, undefined);
  // Kept in memory so nothing is lost if the browser clears the form after an error.
  const [playerId, setPlayerId] = useState(preselected ?? (players.length === 1 ? players[0].id : ""));
  const [matchDate, setMatchDate] = useState(todayLocal);
  const [opponent, setOpponent] = useState("");
  const [shapeText, setShapeText] = useState("4-4-2");
  const [position, setPosition] = useState("");
  const [shirt, setShirt] = useState("");
  const [kit, setKit] = useState("");

  const shape = normaliseFormation(shapeText);
  const shapeProblem = formationProblem(shape);
  const positions = positionsFor(shape);
  const chosen = positions.find((p) => p.code === position);
  function changeShape(text: string) {
    setShapeText(text);
    setPosition("");
  }

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="playerId" value={playerId} />
      <input type="hidden" name="matchDate" value={matchDate} />
      <input type="hidden" name="opponent" value={opponent} />
      <input type="hidden" name="teamShape" value={shape} />
      <input type="hidden" name="position" value={position} />
      <input type="hidden" name="shirtNumber" value={shirt} />
      <input type="hidden" name="kitColour" value={kit} />

      {players.length > 1 && (
        <label className="block">
          <span className="text-sm font-medium">Who played?</span>
          <select value={playerId} onChange={(e) => setPlayerId(e.target.value)} className={selectClass}>
            <option value="">Choose…</option>
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <Field
        label="Match date"
        type="date"
        value={matchDate}
        onChange={(e) => setMatchDate(e.target.value)}
        max={todayLocal()}
      />
      <Field
        label="Opponent (optional)"
        value={opponent}
        onChange={(e) => setOpponent(e.target.value)}
        maxLength={80}
      />

      <div>
        <Field
          label="Your team's formation"
          value={shapeText}
          onChange={(e) => changeShape(e.target.value)}
          inputMode="numeric"
          maxLength={15}
          hint="Type it, e.g. 4-2-3-1, or tap one below. Don't count the keeper."
        />
        <div className="mt-2 flex flex-wrap gap-2" aria-label="Common formations">
          {quickFormations.map((f) => (
            <button
              key={f.shape}
              type="button"
              onClick={() => changeShape(f.shape)}
              aria-pressed={shape === f.shape}
              className={`rounded-full border px-3 py-1 text-sm ${shape === f.shape ? "border-lime bg-lime text-pitch" : "border-line"}`}
            >
              {f.shape}
              {f.note && <span className="text-xs opacity-75"> ({f.note})</span>}
            </button>
          ))}
        </div>
        {shapeText.trim() !== "" && shapeProblem && <p className="mt-2 text-sm text-workon">{shapeProblem}</p>}
      </div>

      {positions.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Your position: tap where you played</legend>
          <PositionPicker positions={positions} value={position} onChange={setPosition} />
          <p className="mt-2 text-sm" aria-live="polite">
            {chosen ? <span className="text-lime">{chosen.label}</span> : <span className="text-muted">Not chosen yet</span>}
          </p>
        </fieldset>
      )}

      <Field
        label="Shirt number"
        type="number"
        inputMode="numeric"
        min={1}
        max={99}
        value={shirt}
        onChange={(e) => setShirt(e.target.value)}
      />
      <Field
        label="Kit colour"
        value={kit}
        onChange={(e) => setKit(e.target.value)}
        maxLength={40}
        hint="Describe it so the coach can spot you, e.g. red shirt, white shorts, black socks."
      />

      {state?.error && <Message kind="error">{state.error}</Message>}
      <SubmitButton pendingText="Saving…">Next: upload the video</SubmitButton>
      <p className="text-center text-sm">
        <TextLink href="/dashboard">Cancel</TextLink>
      </p>
    </form>
  );
}

export function AdultProfileForm() {
  const [state, action] = useActionState(createMyPlayerProfileAction, undefined);
  const thisYear = new Date().getFullYear();
  return (
    <form action={action} className="space-y-5">
      <p className="text-muted">First, a little about you. You only do this once.</p>
      <label className="block">
        <span className="text-sm font-medium">Year you were born</span>
        <select name="birthYear" required className={selectClass} defaultValue="">
          <option value="">Choose a year</option>
          {Array.from({ length: 60 }, (_, i) => thisYear - 19 - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
      <Field label="Team (optional)" name="teamName" maxLength={80} />
      {state?.error && <Message kind="error">{state.error}</Message>}
      <SubmitButton pendingText="Saving…">Continue</SubmitButton>
    </form>
  );
}

/** A pitch (own goal at the bottom) with a button for every position in the formation. */
function PositionPicker({
  positions,
  value,
  onChange,
}: {
  positions: Position[];
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <div className="relative mx-auto mt-2 aspect-[5/7] w-full max-w-[280px] rounded-xl border-2 border-line bg-pitch-raised">
      <div aria-hidden className="absolute inset-x-0 top-1/2 border-t-2 border-line" />
      <div aria-hidden className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-line" />
      <div aria-hidden className="absolute bottom-0 left-1/2 h-10 w-1/2 -translate-x-1/2 border-2 border-b-0 border-line" />
      <div aria-hidden className="absolute left-1/2 top-0 h-10 w-1/2 -translate-x-1/2 border-2 border-t-0 border-line" />
      {positions.map((p) => {
        const on = p.code === value;
        return (
          <button
            key={p.code}
            type="button"
            aria-label={p.label}
            aria-pressed={on}
            onClick={() => onChange(p.code)}
            className={`absolute grid h-10 w-10 -translate-x-1/2 translate-y-1/2 place-items-center rounded-full border-2 text-xs font-bold ${
              on ? "border-lime bg-lime text-pitch" : "border-muted bg-pitch text-muted"
            }`}
            style={{ left: `${5 + p.x * 90}%`, bottom: `${5 + p.y * 90}%` }}
          >
            {on ? "You" : ""}
          </button>
        );
      })}
    </div>
  );
}
