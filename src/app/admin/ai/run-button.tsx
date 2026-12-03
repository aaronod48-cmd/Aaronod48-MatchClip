"use client";

import { useFormStatus } from "react-dom";

/** "Run AI now" that shows it's working while the match is being sent. */
export function RunAiButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="font-semibold text-lime underline disabled:opacity-60">
      {pending ? "Sending to AI…" : label}
    </button>
  );
}
