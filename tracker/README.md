# Player tracker

Follows **one** player through a match video, starting from where they tapped
themselves, and suggests moments when they're near the ball. Suggestions go to
the coach only (same as every AI suggestion), and the coach decides everything.

**Adults only.** The app's database lock (`start_ai_analysis`) only lets a
match through when AI is switched on, the player is on the admin's AI testing
list, and they are definitely 18 or over. Nothing here can change that.

## What's in here

| File | What it does |
|---|---|
| `modal_app.py` | The Modal app: a GPU job plus two private web addresses (start a job, check a job). |
| `player_tracker/request.py` | Checks what the app sent. Only accepts private `stream.mux.com` links. |
| `player_tracker/video.py` | Reads the video a few frames a second, finds people and the ball (RT-DETR, Apache 2.0), gives each person a track number (ByteTrack, MIT). |
| `player_tracker/follow.py` | Picks the tapped player and joins their broken tracks together (close by, same shirt colours). |
| `player_tracker/moments.py` | Turns "near the ball" times into 4–30 second moments, 25 at most. |
| `tests/` | Quick tests of the logic, no video needed. |

## Run the tests

From this folder: `python3 -m unittest discover -s tests -t .`

## Deploy

Done automatically by `.github/workflows/tracker.yml` when changes reach `main`,
once the Modal keys are added as GitHub secrets. Setup steps for the owner are in
`docs/tracker-setup.md`.

## What it can't do yet

- It can follow the wrong teammate after players bunch together (same shirts).
  The admin's "AI details" page shows how many seconds it followed, so we can
  see how often this happens on real footage.
- A Veo camera is far away, so the ball is small and sometimes missed.
- Re-finding a player who was lost for longer than a few seconds (planned:
  Meta's SAM tracker as a fallback, after the first test).
