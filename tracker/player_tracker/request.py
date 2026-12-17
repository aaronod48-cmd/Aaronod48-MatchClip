"""Checking what the app sends, before any video is read.

Plain Python, so it can be tested quickly.
"""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urlparse

# Only private, short-lived Mux links are accepted: the tracker can't be used
# to fetch anything else from the internet.
ALLOWED_VIDEO_HOST = "stream.mux.com"


class BadRequest(ValueError):
    pass


@dataclass(frozen=True)
class TrackRequest:
    video_url: str
    tap_seconds: float
    tap_x: float
    tap_y: float
    max_moments: int

    def __repr__(self) -> str:  # never print the private link (logs are kept in the US)
        return f"TrackRequest(tap_seconds={self.tap_seconds}, max_moments={self.max_moments})"


def parse_request(body: object) -> TrackRequest:
    if not isinstance(body, dict):
        raise BadRequest("Expected a JSON object")
    url = body.get("video_url")
    if not isinstance(url, str):
        raise BadRequest("video_url missing")
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != ALLOWED_VIDEO_HOST or "token=" not in (parsed.query or ""):
        raise BadRequest("video_url must be a signed https://stream.mux.com link")

    def number(name: str, lo: float, hi: float) -> float:
        v = body.get(name)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= float(v) <= hi:
            raise BadRequest(f"{name} must be a number from {lo} to {hi}")
        return float(v)

    max_moments = body.get("max_moments", 25)
    if isinstance(max_moments, bool) or not isinstance(max_moments, int) or not 1 <= max_moments <= 25:
        raise BadRequest("max_moments must be a whole number from 1 to 25")
    return TrackRequest(
        video_url=url,
        tap_seconds=number("tap_seconds", 0, 4 * 60 * 60),
        tap_x=number("tap_x", 0, 1),
        tap_y=number("tap_y", 0, 1),
        max_moments=max_moments,
    )
