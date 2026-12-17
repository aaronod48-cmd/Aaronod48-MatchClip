"""Reading the match video and finding people and the ball (runs on Modal's GPU).

  frames      ffmpeg reads the private, short-lived Mux link and hands us a
              few frames a second. Nothing is saved to disk.
  detector    RT-DETR (Apache 2.0 licence) finds people and the ball. A Veo
              frame is very wide, so each frame is cut into overlapping tiles
              so far-away players are big enough to find.
  tracker     ByteTrack (from the "supervision" library, MIT licence) gives
              each person a track number while they stay in view.
  colour      a small colour fingerprint of each person's shirt area, used to
              join tracks of the same player (see follow.py).

Heavy libraries are imported inside the functions so the plain logic in
follow.py and moments.py can be tested without them.
"""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from typing import Iterator

from .follow import Person

MODEL_ID = "PekingU/rtdetr_r50vd"  # COCO classes, Apache 2.0
SAMPLE_FPS = 5
FRAME_WIDTH = 1920
TILES = 3  # side by side, with overlap
PERSON_MIN_SCORE = 0.35
BALL_MIN_SCORE = 0.2
BATCH = 12


@dataclass
class Detections:
    people: list[Person]
    balls: dict[float, list[tuple[float, float]]]
    frames: int
    duration: float


def _probe(url: str) -> tuple[int, int, float]:
    out = subprocess.run(
        [
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=width,height:format=duration", "-of", "json", url,
        ],
        capture_output=True, text=True, timeout=120, check=True,
    )
    info = json.loads(out.stdout)
    st = info["streams"][0]
    return int(st["width"]), int(st["height"]), float(info.get("format", {}).get("duration") or 0)


def iter_frames(url: str, width: int, height: int) -> Iterator["object"]:
    """RGB frames (numpy arrays), SAMPLE_FPS a second, scaled to FRAME_WIDTH wide."""
    import numpy as np

    out_w = FRAME_WIDTH
    out_h = int(round(height * out_w / width / 2) * 2)
    proc = subprocess.Popen(
        [
            "ffmpeg", "-loglevel", "error", "-i", url,
            "-vf", f"fps={SAMPLE_FPS},scale={out_w}:{out_h}",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
        ],
        stdout=subprocess.PIPE,
    )
    size = out_w * out_h * 3
    assert proc.stdout is not None
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(out_h, out_w, 3)
    finally:
        proc.kill()
        proc.wait()


def shirt_colour(frame, box) -> tuple[float, ...]:
    """14-number colour fingerprint of the shirt area (12 hues + white + black)."""
    import cv2
    import numpy as np

    h, w = frame.shape[:2]
    x1, y1, x2, y2 = box
    bh, bw = y2 - y1, x2 - x1
    # Shirt: upper body, middle of the box (skips grass, head and legs).
    sx1, sx2 = int(max(0, x1 + 0.25 * bw)), int(min(w, x2 - 0.25 * bw))
    sy1, sy2 = int(max(0, y1 + 0.2 * bh)), int(min(h, y1 + 0.5 * bh))
    if sx2 - sx1 < 2 or sy2 - sy1 < 2:
        return ()
    hsv = cv2.cvtColor(np.ascontiguousarray(frame[sy1:sy2, sx1:sx2]), cv2.COLOR_RGB2HSV).reshape(-1, 3)
    hue, sat, val = hsv[:, 0].astype(int), hsv[:, 1], hsv[:, 2]
    coloured = (sat >= 60) & (val >= 50)
    white = (sat < 60) & (val >= 170)
    black = val < 50
    bins = [0.0] * 14
    for b in (hue[coloured] * 12 // 180):
        bins[int(b)] += 1
    bins[12] = float(white.sum())
    bins[13] = float(black.sum())
    total = sum(bins)
    return tuple(round(b / total, 4) for b in bins) if total else ()


class Detector:
    def __init__(self, device: str = "cuda"):
        import torch
        from transformers import RTDetrForObjectDetection, RTDetrImageProcessor

        self.torch = torch
        self.device = device
        self.processor = RTDetrImageProcessor.from_pretrained(MODEL_ID)
        self.model = RTDetrForObjectDetection.from_pretrained(MODEL_ID).to(device).eval()
        labels = {v.lower(): int(k) for k, v in self.model.config.id2label.items()}
        self.person_id = labels["person"]
        self.ball_id = labels["sports ball"]

    def _tiles(self, w: int) -> list[tuple[int, int]]:
        width = int(w / TILES * 1.2)
        step = (w - width) / max(1, TILES - 1)
        return [(int(i * step), int(i * step) + width) for i in range(TILES)]

    def detect(self, frames: list) -> list[tuple[list, list]]:
        """For each frame: (people boxes + scores, ball centres + scores), in pixels."""
        from torchvision.ops import nms

        torch = self.torch
        h, w = frames[0].shape[:2]
        tiles = self._tiles(w)
        crops, owners = [], []
        for fi, f in enumerate(frames):
            for x0, x1 in tiles:
                crops.append(f[:, x0:x1])
                owners.append((fi, x0))
        inputs = self.processor(images=crops, return_tensors="pt").to(self.device)
        with torch.no_grad():
            outputs = self.model(**inputs)
        sizes = torch.tensor([c.shape[:2] for c in crops], device=self.device)
        results = self.processor.post_process_object_detection(outputs, target_sizes=sizes, threshold=BALL_MIN_SCORE)

        per_frame: list[tuple[list, list]] = [([], []) for _ in frames]
        for (fi, x0), r in zip(owners, results):
            for box, score, label in zip(r["boxes"].tolist(), r["scores"].tolist(), r["labels"].tolist()):
                box = [box[0] + x0, box[1], box[2] + x0, box[3]]
                if label == self.person_id and score >= PERSON_MIN_SCORE:
                    per_frame[fi][0].append((box, score))
                elif label == self.ball_id:
                    per_frame[fi][1].append((((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), score))

        # Tiles overlap, so the same person can be found twice: keep the best box.
        out = []
        for people, balls in per_frame:
            if people:
                boxes = torch.tensor([p[0] for p in people], dtype=torch.float32)
                scores = torch.tensor([p[1] for p in people], dtype=torch.float32)
                keep = nms(boxes, scores, 0.5).tolist()
                people = [people[i] for i in keep]
            out.append((people, balls))
        return out


def detect_match(url: str, device: str = "cuda") -> Detections:
    """Runs the whole match through the detector and ByteTrack."""
    import numpy as np
    import supervision as sv

    width, height, duration = _probe(url)
    detector = Detector(device)
    tracker = sv.ByteTrack(frame_rate=SAMPLE_FPS, lost_track_buffer=SAMPLE_FPS * 2)
    people: list[Person] = []
    balls: dict[float, list[tuple[float, float]]] = {}
    index = 0

    def handle(batch: list) -> None:
        nonlocal index
        fh, fw = batch[0].shape[:2]
        for frame, (found, found_balls) in zip(batch, detector.detect(batch)):
            t = round(index / SAMPLE_FPS, 2)
            index += 1
            if found_balls:
                best = max(found_balls, key=lambda b: b[1])[0]
                balls[t] = [(best[0] / fw, best[1] / fh)]
            if not found:
                tracker.update_with_detections(sv.Detections.empty())
                continue
            dets = sv.Detections(
                xyxy=np.array([b for b, _ in found], dtype=np.float32),
                confidence=np.array([s for _, s in found], dtype=np.float32),
                class_id=np.zeros(len(found), dtype=int),
            )
            tracked = tracker.update_with_detections(dets)
            for box, tid in zip(tracked.xyxy.tolist(), tracked.tracker_id.tolist()):
                people.append(
                    Person(
                        t=t, track=int(tid),
                        x1=box[0] / fw, y1=box[1] / fh, x2=box[2] / fw, y2=box[3] / fh,
                        colour=shirt_colour(frame, box),
                    )
                )

    batch: list = []
    for frame in iter_frames(url, width, height):
        batch.append(frame)
        if len(batch) == BATCH:
            handle(batch)
            batch = []
    if batch:
        handle(batch)
    return Detections(people=people, balls=balls, frames=index, duration=duration or index / SAMPLE_FPS)
