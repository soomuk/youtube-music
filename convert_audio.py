"""Convert one YouTube video and emit progress events for the web server."""

from contextlib import redirect_stdout
import json
from pathlib import Path
import subprocess
import sys
import time

import yt_dlp
from yt_dlp.utils import DownloadError


MAX_AUDIO = 50 * 1024 * 1024
EVENTS = sys.stdout


def publish(stage, **details):
    print(json.dumps({"stage": stage, **details}), file=EVENTS, flush=True)


def download_audio(video_id, quality):
    max_seconds = (MAX_AUDIO - 65536) * 8 // (int(quality) * 1000)
    last_update = 0

    def single_video(info, *, incomplete):
        duration = info.get("duration")
        if info.get("is_live") or (duration is not None and duration > max_seconds):
            return "Live video or audio above the size limit"
        if duration is None and not incomplete:
            return "Missing video duration"

    def progress_hook(data):
        status = data.get("status")
        if status not in ("downloading", "finished"):
            return
        downloaded = int(data.get("downloaded_bytes") or 0)
        if downloaded > MAX_AUDIO:
            raise DownloadError("Audio exceeds 50 MB")
        nonlocal last_update
        now = time.monotonic()
        if status == "downloading" and now - last_update < 0.2:
            return
        last_update = now
        total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
        if status == "finished" and downloaded:
            total = downloaded
        publish("downloading", bytes=downloaded, total=int(total), speed=int(data.get("speed") or 0))

    options = {
        "format": "bestaudio/best",
        "outtmpl": "source.%(ext)s",
        "noplaylist": True,
        "js_runtimes": {"node": {}},
        "no_color": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "socket_timeout": 15,
        "retries": 2,
        "fragment_retries": 2,
        "max_filesize": MAX_AUDIO,
        "match_filter": single_video,
        "progress_hooks": [progress_hook],
    }
    with redirect_stdout(sys.stderr), yt_dlp.YoutubeDL(options) as downloader:
        return downloader.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=True)


def encode_mp3(source, quality, duration):
    publish("converting")
    # MPEG-1's sample rates support 192 kbps even when the source rate is lower.
    with subprocess.Popen([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1",
        "-c:a", "libmp3lame", "-ar", "44100", "-b:a", quality + "k", "-fs", str(MAX_AUDIO + 1),
        "-progress", "pipe:1", "-nostats", "audio.mp3",
    ], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as process:
        for line in process.stdout:
            key, _, value = line.strip().partition("=")
            if duration and key == "out_time_us" and value.isdigit():
                percent = min(99, int(int(value) / 10000 / duration))
                publish("converting", percent=percent)
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, "ffmpeg")


def main(video_id, quality):
    try:
        info = download_audio(video_id, quality)
    except DownloadError:
        return 2
    sources = list(Path(".").glob("source.*"))
    if not info or len(sources) != 1 or sources[0].suffix in {".part", ".ytdl"}:
        return 2
    source = sources[0]
    if source.stat().st_size > MAX_AUDIO:
        return 3
    encode_mp3(source, quality, info.get("duration"))
    size = Path("audio.mp3").stat().st_size
    if size > MAX_AUDIO:
        return 3
    if not size:
        return 2
    publish("ready", title=str(info.get("title") or video_id)[:250])
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
