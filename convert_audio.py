"""Convert one YouTube video and emit progress events for the web server."""

from collections import deque
from contextlib import redirect_stdout
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import time

import yt_dlp
from yt_dlp.utils import DownloadError
from yt_dlp.version import __version__ as yt_dlp_version


MAX_AUDIO = 50 * 1024 * 1024
EVENTS = sys.stdout


class AudioUnavailable(Exception):
    def __init__(self, code):
        self.code = code


class DownloaderLog:
    def __init__(self):
        self.warnings = deque(maxlen=4)

    def debug(self, message):
        pass

    def warning(self, message):
        if message not in self.warnings:
            self.warnings.append(message)

    def error(self, message):
        # DownloadError carries the final message.
        pass


def publish(stage, **details):
    print(json.dumps({"stage": stage, **details}), file=EVENTS, flush=True)


def max_duration(quality):
    return (MAX_AUDIO - 65536) * 8 // (int(quality) * 1000)


def redact(message, video_id):
    message = re.sub(r"https?://\S+", "[URL]", message).replace(video_id, "[video]")
    message = re.sub(r"[\x00-\x1f\x7f]", " ", message)
    return " ".join(message.split())[:320]


def download_error(error, video_id, warnings):
    error_text = str(error)
    message = " ".join([error_text, *warnings]).lower().replace("’", "'")
    code = "youtube_download_failed"
    if "not a bot" in message or "sign in to confirm" in message:
        code = "youtube_access_blocked"
    elif any(text in message for text in ("sign in to view", "login required", "this video is private")):
        code = "youtube_video_restricted"
    elif "http error 429" in message or "too many requests" in message:
        code = "youtube_rate_limited"
    elif "requested format is not available" in message or "no video formats found" in message:
        code = "youtube_format_unavailable"
    elif "failed to extract any player response" in message:
        code = "youtube_player_response"
    details = [f"yt-dlp {yt_dlp_version}", redact(error_text, video_id)]
    details.extend(redact(warning, video_id) for warning in warnings)
    publish("failed", code=code, detail=" | ".join(details))


def download_audio(video_id, quality, log):
    max_seconds = max_duration(quality)
    last_update = 0
    rejected = None

    def single_video(info, *, incomplete):
        nonlocal rejected
        duration = info.get("duration")
        if info.get("is_live"):
            rejected = "youtube_live"
        elif duration is not None and duration > max_seconds:
            rejected = "audio_too_large"
        return rejected

    def progress_hook(data):
        status = data.get("status")
        if status not in ("downloading", "finished"):
            return
        downloaded = int(data.get("downloaded_bytes") or 0)
        if downloaded > MAX_AUDIO:
            raise AudioUnavailable("audio_too_large")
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
        "logger": log,
        "noprogress": True,
        "socket_timeout": 15,
        "retries": 2,
        "fragment_retries": 2,
        "max_filesize": MAX_AUDIO,
        "match_filter": single_video,
        "progress_hooks": [progress_hook],
    }
    with redirect_stdout(sys.stderr), yt_dlp.YoutubeDL(options) as downloader:
        try:
            info = downloader.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=True)
        except DownloadError:
            if rejected:
                raise AudioUnavailable(rejected) from None
            raise
    if rejected:
        raise AudioUnavailable(rejected)
    return info


def source_duration(source):
    result = subprocess.run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries",
        "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(source),
    ], capture_output=True, text=True)
    try:
        duration = float(result.stdout)
    except ValueError:
        duration = 0
    if result.returncode or not math.isfinite(duration) or duration <= 0:
        raise AudioUnavailable("youtube_duration_unavailable")
    return duration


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
    log = DownloaderLog()
    try:
        info = download_audio(video_id, quality, log)
        sources = [path for path in Path(".").glob("source.*")
                   if path.is_file() and path.suffix not in {".part", ".ytdl"}]
        if not info or len(sources) != 1:
            raise AudioUnavailable("youtube_audio_missing")
        source = sources[0]
        if source.stat().st_size > MAX_AUDIO:
            raise AudioUnavailable("audio_too_large")
        duration = info.get("duration") or source_duration(source)
        if duration > max_duration(quality):
            raise AudioUnavailable("audio_too_large")
        encode_mp3(source, quality, duration)
        size = Path("audio.mp3").stat().st_size
        if size > MAX_AUDIO:
            raise AudioUnavailable("audio_too_large")
        if not size:
            raise AudioUnavailable("youtube_audio_missing")
    except DownloadError as error:
        download_error(error, video_id, log.warnings)
        return 2
    except AudioUnavailable as error:
        publish("failed", code=error.code)
        return 2
    publish("ready", title=str(info.get("title") or video_id)[:250])
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
