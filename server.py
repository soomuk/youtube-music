"""Serve the optional YouTube-to-MP3 API and the Still Music web app."""

import asyncio
from importlib.util import find_spec
import json
import logging
import os
from pathlib import Path
import re
import secrets
from shutil import which
import signal
import sys
import tempfile
from urllib.parse import quote

from starlette.applications import Starlette
from starlette.background import BackgroundTask
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Route
from starlette.staticfiles import StaticFiles


ROOT = Path(__file__).resolve().parent
MAX_REQUEST = 256
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
PROGRESS_ID = re.compile(r"[a-f0-9]{32}")
PAGE_FILES = {
    "index.html", "privacy.html", "style.css", "app.js", "data.js",
    "media.js", "player.js", "sw.js", "manifest.webmanifest",
}
SOURCE_FAILURES = {
    "audio_too_large": (413, "Audio exceeds 50 MB"),
    "youtube_access_blocked": (502, "YouTube requires verification or sign-in"),
    "youtube_video_restricted": (422, "YouTube restricts access to this video"),
    "youtube_rate_limited": (503, "YouTube is rate limiting the converter"),
    "youtube_format_unavailable": (422, "YouTube audio format unavailable"),
    "youtube_player_response": (502, "YouTube player response unavailable"),
    "youtube_duration_unavailable": (422, "Unable to determine the audio duration"),
    "youtube_live": (422, "Live streams cannot be converted"),
    "youtube_audio_missing": (422, "YouTube audio file missing or incomplete"),
    "youtube_download_failed": (422, "Video audio unavailable"),
}
ALLOWED_ORIGIN = os.environ.get("MP3_ALLOWED_ORIGIN", "").rstrip("/")
ACCESS_TOKEN = os.environ.get("MP3_ACCESS_TOKEN", "")
HOSTED_APP = os.environ.get("MP3_HOSTED_APP") == "1"
LOCAL_DEV = os.environ.get("MP3_LOCAL_DEV") == "1"
logger = logging.getLogger("uvicorn.error")
slots = asyncio.Semaphore(2)
progress = {}


class ConversionError(Exception):
    def __init__(self, status, message, code=None, detail=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.detail = detail


def missing_dependencies():
    missing = [name for name in ("node", "ffmpeg", "ffprobe") if which(name) is None]
    if find_spec("yt_dlp") is None:
        missing.append("yt-dlp")
    return missing


async def convert(video_id, quality, folder, progress_id):
    if missing := missing_dependencies():
        logger.error("MP3 conversion is missing: %s", ", ".join(missing))
        raise ConversionError(503, "Conversion dependencies unavailable", "converter_unavailable")
    process = await asyncio.create_subprocess_exec(
        sys.executable, str(ROOT / "convert_audio.py"), video_id, quality,
        cwd=folder, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, start_new_session=(os.name == "posix"),
    )
    title = None
    source_failure = None
    try:
        async with asyncio.timeout(175):
            async for line in process.stdout:
                event = json.loads(line)
                if event["stage"] == "ready":
                    title = event["title"]
                elif event["stage"] == "failed":
                    source_failure = event
                elif progress_id:
                    progress[progress_id] = event
            status = await process.wait()
    finally:
        if process.returncode is None:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
            await process.communicate()
    if status == 2 and source_failure:
        code = source_failure["code"]
        error_status, message = SOURCE_FAILURES[code]
        raise ConversionError(error_status, message, code, source_failure.get("detail"))
    if status or title is None:
        raise ConversionError(502, "Audio conversion failed")
    filename = re.sub(r'[\x00-\x1f\x7f\\/:*?"<>|]', "_", title).strip(" .")[:120]
    return folder / "audio.mp3", (filename or video_id) + ".mp3"


async def wait_for_disconnect(request):
    while (await request.receive())["type"] != "http.disconnect":
        pass


def failure(status, message, code=None):
    payload = {"error": message}
    if code:
        payload["code"] = code
    return JSONResponse(payload, status_code=status, headers={"Cache-Control": "no-store"})


def health(request):
    missing = missing_dependencies()
    if missing:
        return JSONResponse({"status": "unavailable", "missing": missing}, status_code=503,
                            headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok"}, headers={"Cache-Control": "no-store"})


def connection_error(request):
    origin = request.headers.get("origin")
    local = LOCAL_DEV and request.url.hostname in {"127.0.0.1", "localhost", "::1"}
    if HOSTED_APP and not ACCESS_TOKEN:
        # The TLS proxy can forward HTTP to the container while preserving Host.
        allowed = {f"https://{request.url.netloc}"}
        if local:
            allowed.update({f"http://{request.url.netloc}", None})
        if request.method != "POST":
            allowed.add(None)
        return None if origin in allowed else failure(403, "Origin not allowed")

    own_origin = f"{request.url.scheme}://{request.url.netloc}"
    if origin and origin not in {own_origin, ALLOWED_ORIGIN}:
        return failure(403, "Origin not allowed")
    if ACCESS_TOKEN:
        supplied = request.headers.get("authorization", "").encode()
        if not secrets.compare_digest(supplied, ("Bearer " + ACCESS_TOKEN).encode()):
            return failure(401, "Invalid access key")
    elif not local:
        return failure(503, "Conversion service is not configured")


def mp3_chunks(path):
    with path.open("rb") as audio:
        while block := audio.read(128 * 1024):
            yield block


async def youtube_mp3(request):
    if (error := connection_error(request)) is not None:
        return error
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        return failure(415, "Expected application/json")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_REQUEST:
            return failure(400, "Invalid request size")
        body.extend(chunk)
    try:
        data = json.loads(body)
        video_id, quality = data["videoId"], data["quality"]
        progress_id = data.get("progressId")
    except (KeyError, TypeError, ValueError):
        return failure(400, "Expected a YouTube video ID and MP3 quality")
    if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id) or quality not in ("128", "192"):
        return failure(400, "Invalid video ID or MP3 quality")
    if progress_id is not None and (not isinstance(progress_id, str) or not PROGRESS_ID.fullmatch(progress_id)):
        return failure(400, "Invalid progress ID")
    if progress_id in progress:
        return failure(409, "Progress ID already in use")
    if slots.locked():
        return failure(429, "Conversion service is busy")

    async with slots:
        temp = tempfile.TemporaryDirectory(prefix="still-mp3-")
        if progress_id:
            progress[progress_id] = {"stage": "analyzing"}
        conversion = asyncio.create_task(convert(video_id, quality, Path(temp.name), progress_id))
        disconnect = asyncio.create_task(wait_for_disconnect(request))
        keep_file = False
        try:
            finished, _ = await asyncio.wait({conversion, disconnect}, return_when=asyncio.FIRST_COMPLETED)
            if disconnect in finished:
                return Response(status_code=499)
            path, filename = conversion.result()
            keep_file = True
        except ConversionError as error:
            logger.warning("MP3 conversion failed [%s]: %s", error.code or error.status, error.detail or error)
            return failure(error.status, str(error), error.code)
        except TimeoutError:
            return failure(504, "Conversion timed out")
        except FileNotFoundError:
            return failure(503, "Conversion dependencies unavailable", "converter_unavailable")
        except (OSError, ValueError, TypeError, KeyError):
            return failure(502, "Audio conversion failed")
        finally:
            disconnect.cancel()
            conversion.cancel()
            await asyncio.gather(conversion, disconnect, return_exceptions=True)
            progress.pop(progress_id, None)
            if not keep_file:
                temp.cleanup()
    return StreamingResponse(
        mp3_chunks(path), media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(filename, safe=""),
            "X-Audio-Length": str(path.stat().st_size),
        },
        background=BackgroundTask(temp.cleanup),
    )


def youtube_progress(request):
    if (error := connection_error(request)) is not None:
        return error
    event = progress.get(request.path_params["progress_id"])
    if event is None:
        return failure(404, "Conversion progress unavailable")
    return JSONResponse(event, headers={"Cache-Control": "no-store"})


def web_page(request):
    name = request.path_params.get("name", "index.html")
    if name not in PAGE_FILES:
        return Response(status_code=404)
    return FileResponse(ROOT / name)


app = Starlette(routes=[
    Route("/api/health", health),
    Route("/api/youtube-mp3", youtube_mp3, methods=["POST"]),
    Route("/api/youtube-mp3/progress/{progress_id}", youtube_progress),
    Route("/", web_page),
    Route("/{name}", web_page),
])
app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")
app.add_middleware(
    CORSMiddleware, allow_origins=[ALLOWED_ORIGIN] if ALLOWED_ORIGIN else [],
    allow_methods=["GET", "POST"], allow_headers=["Content-Type", "Authorization"],
    expose_headers=["Content-Disposition", "X-Audio-Length"],
)
