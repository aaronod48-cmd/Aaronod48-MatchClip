"use client";

import { UpChunk } from "@mux/upchunk";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { halfUploadedAction, startHalfUploadAction } from "@/app/matches/actions";
import { Message } from "@/components/ui";
import { maxVideoMinutes } from "@/config/formations";
import { type Half, halfLabels } from "@/lib/matches";

type Stage = "pick" | "checking" | "uploading" | "offline" | "finishing" | "error";

/** Size of each piece sent to the video service (8 MB). */
const PIECE_KB = 8 * 1024;

/**
 * Reads the video a piece at a time, only when the next piece is needed.
 * Safari on iPhone can otherwise try to hold a multi-GB file in memory and
 * crash the page (the page then reloads by itself). See
 * https://bugs.webkit.org/show_bug.cgi?id=272600
 */
function pieceByPiece(file: File): File {
  const slice = file.slice.bind(file);
  const stream = () => {
    let offset = 0;
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          if (offset >= file.size) return controller.close();
          const end = Math.min(offset + PIECE_KB * 1024, file.size);
          const bytes = new Uint8Array(await slice(offset, end).arrayBuffer());
          offset = end;
          controller.enqueue(bytes);
        },
      },
      { highWaterMark: 0 },
    );
  };
  Object.defineProperty(file, "stream", { value: stream, configurable: true });
  return file;
}

/** Reads how long a video is, on the phone, before uploading. */
function videoMinutes(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(v.duration) ? v.duration / 60 : null);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null); // some phones can't tell; the server checks again after upload
    };
    v.src = url;
  });
}

export function HalfUploader({
  matchId,
  half,
  failed,
}: {
  matchId: string;
  half: Half;
  failed: boolean;
}) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("pick");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(
    failed ? `The last upload didn't work, or was longer than ${maxVideoMinutes / 60} hours. Please try again.` : null,
  );
  const uploadRef = useRef<UpChunk | null>(null);

  // Warn before leaving the page mid-upload.
  useEffect(() => {
    if (stage !== "uploading" && stage !== "offline") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [stage]);

  async function start(file: File) {
    setError(null);
    if (!file.type.startsWith("video/")) return setError("Please choose a video file.");
    setStage("checking");
    const minutes = await videoMinutes(file);
    if (minutes !== null && minutes > maxVideoMinutes) {
      setStage("pick");
      return setError(
        `This video is ${Math.round(minutes)} minutes long. A match video can be up to ${maxVideoMinutes / 60} hours.`,
      );
    }

    const { url, videoId, error } = await startHalfUploadAction(matchId, half);
    if (!url || !videoId) {
      setStage("pick");
      return setError(error ?? "Couldn't start the upload.");
    }

    setStage("uploading");
    setProgress(0);
    const upload = UpChunk.createUpload({
      endpoint: url,
      file: pieceByPiece(file),
      chunkSize: PIECE_KB, // small pieces: phones never hold much of the video in memory
      attempts: 10,
      useLargeFileWorkaround: true,
    });
    uploadRef.current = upload;
    upload.on("progress", (e) => setProgress(Math.floor(e.detail as number)));
    upload.on("offline", () => setStage("offline"));
    upload.on("online", () => setStage("uploading"));
    upload.on("error", () => {
      setStage("error");
      setError("The upload stopped. Check your connection and try again.");
    });
    upload.on("success", async () => {
      setStage("finishing");
      await halfUploadedAction(videoId);
      router.refresh();
    });
  }

  if (stage === "uploading" || stage === "offline" || stage === "finishing") {
    return (
      <div className="mt-3 space-y-2">
        <div className="h-3 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={progress}>
          <div className="h-full bg-lime transition-all" style={{ width: `${progress}%` }} />
        </div>
        <p className="text-sm text-muted">
          {stage === "finishing"
            ? "Upload complete. Finishing off…"
            : stage === "offline"
              ? `No connection. Paused at ${progress}%. It will carry on by itself when you're back online.`
              : `Uploading ${halfLabels[half].toLowerCase()}: ${progress}%. Keep this page open (a full match can take a while).`}
        </p>
        {stage !== "finishing" && (
          <button
            type="button"
            className="text-sm text-muted underline"
            onClick={() => {
              uploadRef.current?.abort();
              setStage("pick");
            }}
          >
            Cancel upload
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      {error && <Message kind="error">{error}</Message>}
      <label
        className={`block w-full cursor-pointer rounded-xl bg-lime px-4 py-3 text-center font-semibold text-pitch ${
          stage === "checking" ? "opacity-60" : ""
        }`}
      >
        {stage === "checking" ? "Checking video…" : `Choose ${halfLabels[half].toLowerCase()} video`}
        <input
          type="file"
          accept="video/*"
          className="sr-only"
          disabled={stage === "checking"}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) start(f);
          }}
        />
      </label>
      <p className="text-xs text-muted">
        The whole match in one video, up to {maxVideoMinutes / 60} hours. Big files: use Wi-Fi, keep the phone plugged
        in and this page open. If the upload pauses, it carries on where it stopped.
      </p>
    </div>
  );
}
