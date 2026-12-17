"""Player tracker on Modal (rented GPU computers).

Deploy (from this folder, done by the GitHub Action in .github/workflows/tracker.yml):
    modal deploy modal_app.py

Two web addresses, both behind Modal's proxy password (the app sends
Modal-Key / Modal-Secret headers; nobody else can call them):
    POST /jobs         start following the tapped player; returns {"id": ...}
    GET  /jobs/{id}    {"status": "processing" | "completed" | "errored", ...}

Child safety: the app's database lock only lets adults on the admin's AI
testing list reach this. Footage is streamed from a private Mux link that
stops working after a few hours; nothing is saved here and the link is never
written to logs. Modal's terms (s5.5.4) say it doesn't train AI on customer
data, and data is deleted promptly after processing (s5.4).

Where it runs: TRACKER_REGION at deploy time (default "au",
Australia). Modal keeps logs and job requests in the US; those hold only the
tap position, the expiring link and numbers, never video.
"""

from __future__ import annotations

import os

import modal

REGION = os.environ.get("TRACKER_REGION", "au").strip() or None
GPU = os.environ.get("TRACKER_GPU", "L4")

app = modal.App("player-tracker")


def _download_weights() -> None:
    from transformers import RTDetrForObjectDetection, RTDetrImageProcessor

    from player_tracker.video import MODEL_ID

    RTDetrImageProcessor.from_pretrained(MODEL_ID)
    RTDetrForObjectDetection.from_pretrained(MODEL_ID)


gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install(
        "torch==2.5.1",
        "torchvision==0.20.1",
        "transformers==4.46.3",
        "timm==1.0.12",
        "supervision==0.25.1",
        "opencv-python-headless==4.10.0.84",
        "numpy==1.26.4",
    )
    .add_local_python_source("player_tracker", copy=True)
    .run_function(_download_weights)
)

web_image = modal.Image.debian_slim(python_version="3.12").pip_install("fastapi[standard]==0.115.6")


@app.function(image=gpu_image, gpu=GPU, region=REGION, timeout=3 * 60 * 60, retries=0)
def track_player(body: dict) -> dict:
    from player_tracker.pipeline import run
    from player_tracker.request import parse_request

    return run(parse_request(body))


@app.function(image=web_image.add_local_python_source("player_tracker"), region=REGION)
@modal.asgi_app(requires_proxy_auth=True)
def api():
    from fastapi import FastAPI, HTTPException, Request

    from player_tracker.request import BadRequest, parse_request

    web = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @web.post("/jobs")
    async def start(request: Request):
        body = await request.json()
        try:
            parse_request(body)  # check before anything starts
        except BadRequest as e:
            raise HTTPException(status_code=400, detail=str(e))
        call = track_player.spawn(body)
        return {"id": call.object_id}

    @web.get("/jobs/{job_id}")
    async def status(job_id: str):
        if not job_id.startswith("fc-") or len(job_id) > 64:
            raise HTTPException(status_code=404, detail="Unknown job")
        call = modal.FunctionCall.from_id(job_id)
        try:
            result = call.get(timeout=0)
        except TimeoutError:
            return {"id": job_id, "status": "processing"}
        except Exception as e:  # the job failed: say why, without any private link
            return {"id": job_id, "status": "errored", "errors": [{"message": type(e).__name__ + ": " + str(e)[:300]}]}
        return {"id": job_id, "status": "completed", "outputs": {"moments": result["moments"]}, "stats": result["stats"]}

    return web
