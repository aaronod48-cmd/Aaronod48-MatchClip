"""The whole job: read video, follow the tapped player, pick moments."""

from __future__ import annotations

from .follow import follow_player
from .moments import group_moments, near_ball_times
from .request import TrackRequest
from .video import SAMPLE_FPS, detect_match


def run(req: TrackRequest) -> dict:
    found = detect_match(req.video_url)
    followed = follow_player(found.people, req.tap_seconds, req.tap_x, req.tap_y)
    times = near_ball_times(followed.path, found.balls)
    moments = group_moments(times, step=1 / SAMPLE_FPS, duration=found.duration, max_moments=req.max_moments)
    return {
        "moments": moments,
        # Numbers only, for the admin's "AI details" page, to tune the tracker.
        "stats": {
            "video_seconds": round(found.duration),
            "frames_checked": found.frames,
            "people_found": len(found.people),
            "ball_seen_in_frames": len(found.balls),
            "tapped_player_found": followed.start_track is not None,
            "seconds_followed": round(followed.seconds_followed),
            "tracks_joined": followed.joins,
            "seconds_near_ball": round(len(times) / SAMPLE_FPS),
        },
    }
