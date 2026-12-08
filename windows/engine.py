"""Still Music companion. Run this on the PC that performs the conversion."""

import argparse
import hmac
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
MAX_INPUT = 200 * 1024 * 1024
JOB_TTL = 60 * 60
MAX_JOBS = 12
VIDEO_ID = re.compile(r'[A-Za-z0-9_-]{11}\Z')
JOB_PATH = re.compile(r'/api/jobs/([a-f0-9]{32})(/file)?\Z')
INPUTS = {
    '.mp3': 'mp3', '.wav': 'wav', '.flac': 'flac', '.aac': 'aac',
    '.m4a': 'mov', '.mp4': 'mov', '.mov': 'mov', '.ogg': 'ogg',
    '.opus': 'ogg', '.webm': 'matroska', '.mkv': 'matroska',
}
ASSETS = {
    '/': ('index.html', 'text/html'),
    '/app.js': ('app.js', 'text/javascript'),
    '/style.css': ('style.css', 'text/css'),
}


def youtube_url(raw):
    url = urllib.parse.urlsplit(raw.strip())
    if url.scheme != 'https' or url.username or url.password or url.port is not None:
        raise ValueError('https://로 시작하는 YouTube 영상 링크를 입력해 주세요.')
    path = url.path.strip('/').split('/')
    video_id = ''
    if url.hostname == 'youtu.be' and len(path) == 1:
        video_id = path[0]
    elif url.hostname in {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'}:
        if path == ['watch']:
            video_id = urllib.parse.parse_qs(url.query).get('v', [''])[0]
        elif len(path) == 2 and path[0] in {'shorts', 'live', 'embed'}:
            video_id = path[1]
    if not VIDEO_ID.fullmatch(video_id):
        raise ValueError('재생목록 주소 대신 개별 YouTube 영상 링크를 입력해 주세요.')
    return f'https://www.youtube.com/watch?v={video_id}'


def name_for_download(value):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', '_', value).strip(' .')
    return (name[:105] or 'Still-Music') + '.mp3'


def find_ffmpeg():
    if path := shutil.which('ffmpeg'):
        return path
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        return None


def run_command(command, timeout):
    return subprocess.run(command, shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, encoding='utf-8', errors='replace', timeout=timeout,
                          creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


class Jobs:
    def __init__(self, folder, ffmpeg, deno=None, ytdlp=False, yt_command=None):
        self.folder = Path(folder)
        self.ffmpeg = ffmpeg
        self.deno = deno
        self.ytdlp = ytdlp
        self.yt_command = yt_command or [sys.executable, '-m', 'yt_dlp']
        self.rows = {}
        self.lock = threading.Lock()
        self.worker = threading.BoundedSemaphore(1)

    def update(self, job, **changes):
        with self.lock:
            job.update(changes)

    def reserve(self):
        with self.lock:
            now = time.monotonic()
            expired = [job_id for job_id, job in self.rows.items() if job.get('expires', now + 1) < now]
            for job_id in expired:
                shutil.rmtree(self.folder / job_id, ignore_errors=True)
                del self.rows[job_id]
            if not self.worker.acquire(blocking=False):
                return None, None
            if len(self.rows) >= MAX_JOBS:
                oldest = min(self.rows, key=lambda job_id: self.rows[job_id].get('expires', float('inf')))
                shutil.rmtree(self.folder / oldest, ignore_errors=True)
                del self.rows[oldest]
            job_id = secrets.token_hex(16)
            job = {'state': 'working', 'message': 'PC에서 변환을 준비하고 있습니다.'}
            folder = self.folder / job_id
            try:
                folder.mkdir()
            except OSError:
                self.worker.release()
                raise
            self.rows[job_id] = job
            return job_id, job

    def lookup(self, job_id):
        with self.lock:
            row = self.rows.get(job_id)
            if row and row.get('expires', float('inf')) >= time.monotonic():
                return row.copy()
        return None

    def finish(self, job_id, job, source, file_title=None):
        folder = self.folder / job_id
        try:
            if file_title is not None:
                self.update(job, message='오디오를 MP3로 변환하고 있습니다.')
                output = folder / 'result.mp3'
                media_format = INPUTS[source.suffix]
                command = [self.ffmpeg, '-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
                           '-f', media_format, '-i', str(source), '-map', '0:a:0', '-vn',
                           '-c:a', 'libmp3lame', '-b:a', '192k', str(output)]
                result = run_command(command, 480)
                download_name = name_for_download(file_title)
                source.unlink(missing_ok=True)
            else:
                self.update(job, message='YouTube 링크를 처리하고 있습니다.')
                command = [*self.yt_command, '--ignore-config', '--no-playlist',
                           '--quiet', '--no-progress', '--no-color', '--socket-timeout', '15',
                           '--retries', '1', '--max-filesize', '200M', '--ffmpeg-location', self.ffmpeg, '--js-runtimes',
                           f'deno:{self.deno}', '--format', 'bestaudio/best', '--extract-audio',
                           '--audio-format', 'mp3', '--audio-quality', '192K', '--paths', str(folder),
                           '--output', '%(title).100B [%(id)s].%(ext)s', '--', source]
                result = run_command(command, 480)
                outputs = [path for path in folder.glob('*.mp3') if path.is_file() and not path.is_symlink()]
                output = outputs[0] if len(outputs) == 1 else None
                download_name = name_for_download(output.stem if output else '')
            if result.returncode or not output or not output.is_file() or not output.stat().st_size:
                detail = (result.stderr.strip().splitlines() or [''])[0][:420]
                raise ValueError('변환을 완료하지 못했습니다.' + (f' {detail}' if detail else ' 생성된 MP3가 없습니다.'))
            self.update(job, state='ready', message='MP3를 받을 수 있습니다.', path=output,
                        filename=download_name, expires=time.monotonic() + JOB_TTL)
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            self.fail(job_id, job, '작업 시간이 초과되었습니다.' if isinstance(error, subprocess.TimeoutExpired) else str(error))
        finally:
            self.worker.release()

    def fail(self, job_id, job, message):
        shutil.rmtree(self.folder / job_id, ignore_errors=True)
        self.update(job, state='error', message=message, expires=time.monotonic() + 60)


class Handler(BaseHTTPRequestHandler):
    timeout = 25

    def log_message(self, *_):
        return

    def send_body(self, status, content, content_type):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'")
        self.end_headers()
        self.wfile.write(content)

    def reply(self, status, **body):
        self.send_body(status, json.dumps(body, ensure_ascii=False).encode(), 'application/json; charset=utf-8')

    def trusted_host(self):
        host = self.headers.get('Host', '')
        return host in self.server.allowed_hosts and ipaddress.ip_address(self.client_address[0]).is_private

    def paired(self):
        key = self.headers.get('X-Still-Key')
        return bool(key and key.isascii() and hmac.compare_digest(key, self.server.key))

    def do_GET(self):
        if not self.trusted_host():
            return self.reply(403, message='PC 콘솔에 표시된 주소로 접속하세요.')
        path = urllib.parse.urlsplit(self.path).path
        if path in ASSETS:
            asset, content_type = ASSETS[path]
            return self.send_body(200, (ROOT / 'ui' / asset).read_bytes(), f'{content_type}; charset=utf-8')
        if path == '/api/status':
            if not self.paired():
                return self.reply(401, message='PC 콘솔에 표시된 연결 코드를 입력하세요.')
            jobs = self.server.jobs
            return self.reply(200, files=bool(jobs.ffmpeg), youtube=bool(jobs.ffmpeg and jobs.ytdlp and jobs.deno))
        match = JOB_PATH.fullmatch(path)
        if not match:
            return self.reply(404, message='주소를 찾을 수 없습니다.')
        if match[2]:
            return self.download(match[1])
        if not self.paired():
            return self.reply(401, message='PC 연결 코드를 다시 입력하세요.')
        job = self.server.jobs.lookup(match[1])
        if not job:
            return self.reply(404, message='변환 결과가 만료되었습니다.')
        return self.reply(200, state=job['state'], message=job['message'], filename=job.get('filename'))

    def download(self, job_id):
        # The unguessable job ID is also the download capability. It allows the
        # browser to save the response directly without buffering it in JS.
        job = self.server.jobs.lookup(job_id)
        if not job or job['state'] != 'ready':
            return self.reply(404, message='다운로드할 MP3가 없습니다.')
        try:
            source = job['path'].open('rb')
        except OSError:
            return self.reply(404, message='다운로드할 MP3가 없습니다.')
        with source:
            self.send_response(200)
            self.send_header('Content-Type', 'audio/mpeg')
            self.send_header('Content-Length', str(os.fstat(source.fileno()).st_size))
            self.send_header('Content-Disposition', f"attachment; filename=Still-Music.mp3; filename*=UTF-8''{urllib.parse.quote(job['filename'], safe='')}")
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.end_headers()
            try:
                shutil.copyfileobj(source, self.wfile, 256 * 1024)
            except (BrokenPipeError, ConnectionResetError):
                return

    def do_POST(self):
        host = self.headers.get('Host')
        if not self.trusted_host() or self.headers.get('Origin') not in {None, f'http://{host}'} or not self.paired():
            return self.reply(403, message='연결 코드나 PC 주소를 확인하세요.')
        if self.path not in {'/api/youtube', '/api/upload'}:
            return self.reply(404, message='주소를 찾을 수 없습니다.')
        jobs = self.server.jobs
        if not jobs.ffmpeg:
            return self.reply(503, message='PC에서 FFmpeg 준비가 필요합니다.')
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            length = 0
        if self.path == '/api/youtube':
            return self.begin_youtube(jobs, length)
        return self.begin_upload(jobs, length)

    def begin_youtube(self, jobs, length):
        if not jobs.ytdlp or not jobs.deno:
            return self.reply(503, message='Windows에서 Start-Still-Music.cmd를 다시 실행해 yt-dlp와 Deno를 준비하세요.')
        if not 0 < length <= 4096:
            return self.reply(400, message='YouTube 영상 링크를 입력하세요.')
        try:
            payload = json.loads(self.rfile.read(length))
            source = youtube_url(payload['url'])
        except (ValueError, KeyError, TypeError, AttributeError, OSError):
            return self.reply(400, message='YouTube의 개별 영상 링크를 입력하세요.')
        job_id, job = jobs.reserve()
        if not job_id:
            return self.reply(429, message='PC에 진행 중인 작업이 있거나, 대기 중인 결과가 가득 찼습니다.')
        threading.Thread(target=jobs.finish, args=(job_id, job, source), daemon=True).start()
        return self.reply(202, id=job_id)

    def begin_upload(self, jobs, length):
        title = Path(urllib.parse.unquote(self.headers.get('X-File-Name', ''))).name
        ext = Path(title).suffix.lower()
        if not 0 < length <= MAX_INPUT or ext not in INPUTS:
            return self.reply(400, message='200MB 이하의 지원 오디오 또는 영상 파일을 선택하세요.')
        job_id, job = jobs.reserve()
        if not job_id:
            return self.reply(429, message='PC에 진행 중인 작업이 있거나, 대기 중인 결과가 가득 찼습니다.')
        source = jobs.folder / job_id / f'input{ext}'
        try:
            with source.open('wb') as output:
                remaining = length
                while remaining:
                    data = self.rfile.read(min(remaining, 256 * 1024))
                    if not data:
                        raise OSError('파일 전송이 중단되었습니다.')
                    output.write(data)
                    remaining -= len(data)
        except OSError:
            jobs.fail(job_id, job, '파일을 PC에 전송하지 못했습니다.')
            jobs.worker.release()
            return self.reply(400, message='파일을 PC에 전송하지 못했습니다.')
        threading.Thread(target=jobs.finish, args=(job_id, job, source, Path(title).stem), daemon=True).start()
        return self.reply(202, id=job_id)


def lan_addresses():
    addresses = set()
    try:
        addresses.update(item[4][0] for item in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET))
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(('192.0.2.1', 9))  # Select a local interface without sending data.
            addresses.add(sock.getsockname()[0])
    except OSError:
        pass
    return sorted(address for address in addresses if ipaddress.ip_address(address).is_private and not address.startswith('127.'))


def main():
    from importlib.util import find_spec

    parser = argparse.ArgumentParser(description='Still Music local converter')
    parser.add_argument('--lan', action='store_true', help='Also listen on your local network')
    parser.add_argument('--lan-ip', action='append', type=ipaddress.IPv4Address, default=[], help='Extra private PC IPv4 address')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--deno', help='Full path to the Deno executable')
    parser.add_argument('--no-browser', action='store_true')
    args = parser.parse_args()
    if any(not address.is_private for address in args.lan_ip):
        parser.error('--lan-ip must be a private IPv4 address')
    addresses = sorted(set(lan_addresses() + list(map(str, args.lan_ip)))) if args.lan else []
    with tempfile.TemporaryDirectory(prefix='still-music-pc-', ignore_cleanup_errors=True) as folder:
        with ThreadingHTTPServer(('0.0.0.0' if args.lan else '127.0.0.1', args.port), Handler) as server:
            port = server.server_port
            server.allowed_hosts = {f'{address}:{port}' for address in ['localhost', '127.0.0.1', *addresses]}
            server.key = secrets.token_urlsafe(18)
            deno = args.deno or shutil.which('deno')
            server.jobs = Jobs(folder, find_ffmpeg(), deno, find_spec('yt_dlp') is not None)
            address = f'http://127.0.0.1:{port}/'
            print(f'PC: {address}\nConnection code: {server.key}', flush=True)
            for host in addresses:
                print(f'Phone / tablet on the same network: http://{host}:{port}/', flush=True)
            if args.lan and not addresses:
                print('No private IPv4 address found. Check ipconfig and run with --lan --lan-ip ADDRESS.', flush=True)
            if not args.no_browser:
                webbrowser.open(address + '#key=' + server.key)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == '__main__':
    main()
