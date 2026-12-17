"""Following the tapped player through the match.

Plain Python (no numpy, no video), so it can be tested quickly.

The detector and ByteTrack give us short "tracks": the same person seen over a
few seconds, each with its own track number. A track usually breaks when
players cross, bunch together or the camera pans. This file:

  1. picks the track of the person the player tapped, at the tapped moment;
  2. joins on the next track (forwards and backwards in time) that starts
     close to where the last one ended and wears the same colours.

It stops when nobody close by in the same colours turns up within a few
seconds. The coach always checks the result, and the stats say how much of
the match was followed, so we can tune it.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Person:
    """One detected person in one sampled frame. Box corners are 0-1 of the frame."""

    t: float
    track: int
    x1: float
    y1: float
    x2: float
    y2: float
    colour: tuple[float, ...] = ()

    @property
    def cx(self) -> float:
        return (self.x1 + self.x2) / 2

    @property
    def cy(self) -> float:
        return (self.y1 + self.y2) / 2

    @property
    def height(self) -> float:
        return max(1e-6, self.y2 - self.y1)

    @property
    def feet(self) -> tuple[float, float]:
        return (self.cx, self.y2)


@dataclass(frozen=True)
class FollowSettings:
    # How far from the tapped moment we look for the tapped frame (seconds).
    tap_window: float = 1.0
    # Longest gap between two tracks we will still join (seconds).
    max_gap: float = 6.0
    # Two tracks may overlap a little when the tracker hands over (seconds).
    overlap: float = 0.6
    # Allowed distance (share of frame width) between where one track ends and
    # the next starts: a base amount plus an amount per second of gap
    # (players run, and the camera pans).
    base_reach: float = 0.03
    reach_per_second: float = 0.06
    # How alike the shirt colours must be (0 = nothing alike, 1 = identical).
    min_colour_match: float = 0.55


@dataclass
class FollowResult:
    path: list[Person] = field(default_factory=list)
    start_track: int | None = None
    joins: int = 0

    @property
    def seconds_followed(self) -> float:
        return sum_track_seconds(self.path)


def colour_match(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    """Histogram intersection of two colour signatures (each sums to 1)."""
    if not a or not b or len(a) != len(b):
        return 0.0
    return sum(min(x, y) for x, y in zip(a, b))


def mean_colour(people: list[Person]) -> tuple[float, ...]:
    sigs = [p.colour for p in people if p.colour]
    if not sigs:
        return ()
    n = len(sigs[0])
    sigs = [s for s in sigs if len(s) == n]
    total = [sum(s[i] for s in sigs) for i in range(n)]
    whole = sum(total) or 1.0
    return tuple(v / whole for v in total)


def sum_track_seconds(path: list[Person], max_step: float = 1.0) -> float:
    """Seconds covered by a path: gaps longer than max_step don't count."""
    secs = 0.0
    for a, b in zip(path, path[1:]):
        step = b.t - a.t
        if 0 < step <= max_step:
            secs += step
    return secs


def pick_tapped(people: list[Person], tap_x: float, tap_y: float) -> Person | None:
    """The person the player tapped: a box containing the tap, else the nearest close by."""
    if not people:
        return None

    def dist(p: Person) -> float:
        return ((p.cx - tap_x) ** 2 + (p.cy - tap_y) ** 2) ** 0.5

    containing = [p for p in people if p.x1 <= tap_x <= p.x2 and p.y1 <= tap_y <= p.y2]
    if containing:
        return min(containing, key=dist)
    nearest = min(people, key=dist)
    return nearest if dist(nearest) <= max(0.04, 1.5 * nearest.height) else None


def _tracks(people: list[Person]) -> dict[int, list[Person]]:
    out: dict[int, list[Person]] = {}
    for p in people:
        out.setdefault(p.track, []).append(p)
    for v in out.values():
        v.sort(key=lambda p: p.t)
    return out


def _best_next(
    last: Person,
    candidates: dict[int, list[Person]],
    used: set[int],
    ref_colour: tuple[float, ...],
    s: FollowSettings,
    forwards: bool,
) -> int | None:
    best: tuple[float, int] | None = None
    for tid, track in candidates.items():
        if tid in used:
            continue
        first = track[0] if forwards else track[-1]
        gap = (first.t - last.t) if forwards else (last.t - first.t)
        if gap < -s.overlap or gap > s.max_gap:
            continue
        reach = s.base_reach + s.reach_per_second * max(0.0, gap)
        d = ((first.cx - last.cx) ** 2 + (first.cy - last.cy) ** 2) ** 0.5
        if d > reach:
            continue
        sim = colour_match(ref_colour, mean_colour(track[:10] if forwards else track[-10:]))
        if ref_colour and sim < s.min_colour_match:
            continue
        # Closer and more alike is better; a short gap is better too.
        score = d / reach + (1 - sim) + max(0.0, gap) / s.max_gap
        if best is None or score < best[0]:
            best = (score, tid)
    return best[1] if best else None


def follow_player(
    people: list[Person],
    tap_seconds: float,
    tap_x: float,
    tap_y: float,
    settings: FollowSettings | None = None,
) -> FollowResult:
    """The tapped player's path through the match (one Person per sampled frame)."""
    s = settings or FollowSettings()
    if not people:
        return FollowResult()
    times = sorted({p.t for p in people})
    tap_t = min(times, key=lambda t: abs(t - tap_seconds))
    if abs(tap_t - tap_seconds) > s.tap_window:
        return FollowResult()
    tapped = pick_tapped([p for p in people if p.t == tap_t], tap_x, tap_y)
    if tapped is None:
        return FollowResult()

    tracks = _tracks(people)
    start = tracks[tapped.track]
    ref_colour = mean_colour([p for p in start if abs(p.t - tap_t) <= 3.0]) or mean_colour(start)
    used = {tapped.track}
    joins = 0

    # Forwards from the tapped track.
    forward: list[Person] = list(start)
    while True:
        nxt = _best_next(forward[-1], tracks, used, ref_colour, s, forwards=True)
        if nxt is None:
            break
        used.add(nxt)
        joins += 1
        forward.extend(p for p in tracks[nxt] if p.t > forward[-1].t)

    # Backwards from the tapped track.
    backward: list[Person] = []
    head = start[0]
    while True:
        prv = _best_next(head, tracks, used, ref_colour, s, forwards=False)
        if prv is None:
            break
        used.add(prv)
        joins += 1
        before = [p for p in tracks[prv] if p.t < head.t]
        if not before:
            break
        backward = before + backward
        head = before[0]

    return FollowResult(path=backward + forward, start_track=tapped.track, joins=joins)
