"""Turning the followed player's path into moments for the coach.

Plain Python, so it can be tested quickly.

A moment is a stretch of time when the ball is close to the player (at their
feet or within a stride or two). Short gaps are joined, a little time is
added before and after, and each moment is kept between 4 and 30 seconds.
The longest ones come first if there are too many.

The output has the same shape as the old Mux moments (start_time, end_time,
overall_score, title, visual_narrative), so the app treats it the same way:
suggestions only the coach sees.
"""

from __future__ import annotations

from .follow import Person

MIN_CLIP = 4.0
MAX_CLIP = 30.0


def near_ball_times(
    path: list[Person],
    balls: dict[float, list[tuple[float, float]]],
    reach_heights: float = 1.2,
) -> list[float]:
    """Times when a detected ball is within reach of the player's feet.

    Reach is measured in the player's own height on screen, so it works for
    players near and far from the camera.
    """
    out: list[float] = []
    for p in path:
        fx, fy = p.feet
        reach = reach_heights * p.height
        for bx, by in balls.get(p.t, []):
            if ((bx - fx) ** 2 + (by - fy) ** 2) ** 0.5 <= reach:
                out.append(p.t)
                break
    return out


def group_moments(
    times: list[float],
    step: float,
    duration: float | None = None,
    join_gap: float = 2.0,
    before: float = 3.0,
    after: float = 2.0,
    max_moments: int = 25,
) -> list[dict]:
    """Groups near-ball times into moments the coach can look at."""
    if not times:
        return []
    times = sorted(times)
    groups: list[list[float]] = [[times[0]]]
    for t in times[1:]:
        if t - groups[-1][-1] <= join_gap:
            groups[-1].append(t)
        else:
            groups.append([t])

    limit = duration if duration and duration > 0 else float("inf")
    moments: list[dict] = []
    for g in groups:
        near = len(g) * step
        start = max(0.0, g[0] - before)
        end = min(limit, g[-1] + step + after)
        if end - start > MAX_CLIP:
            mid = (g[0] + g[-1]) / 2
            start = max(0.0, mid - MAX_CLIP / 2)
            end = min(limit, start + MAX_CLIP)
        if end - start < MIN_CLIP:
            end = min(limit, start + MIN_CLIP)
            start = max(0.0, end - MIN_CLIP)
        if end <= start:
            continue
        secs = max(1, round(near))
        moments.append(
            {
                "start_time": round(start, 2),
                "end_time": round(end, 2),
                "overall_score": round(min(1.0, near / 10.0), 3),
                "title": "Near the ball",
                "visual_narrative": f"The player is on the ball or close to it for about {secs} s.",
            }
        )

    best = sorted(moments, key=lambda m: m["overall_score"], reverse=True)[:max_moments]
    return sorted(best, key=lambda m: m["start_time"])
