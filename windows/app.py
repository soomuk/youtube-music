import ctypes
import json
import os
import shutil
import sys
import tempfile
import threading
import tkinter as tk
from importlib.util import find_spec
from pathlib import Path
from tkinter import filedialog, ttk
from uuid import uuid4

from engine import INPUTS, MAX_INPUT, Jobs, find_ffmpeg, youtube_url


def bundled_deno():
    packaged = Path(getattr(sys, '_MEIPASS', Path(__file__).parent)) / 'bin' / 'deno.exe'
    supplied = os.environ.get('STILL_DENO')
    if packaged.is_file():
        return str(packaged)
    if supplied and Path(supplied).is_file():
        return supplied
    return shutil.which('deno')


def save_library_file(source, folder, filename):
    destination = folder / filename
    while destination.exists():
        destination = folder / f'{Path(filename).stem} ({uuid4().hex[:6]}){Path(filename).suffix}'
    staging = folder / f'.{uuid4().hex}.part'
    try:
        shutil.copyfile(source, staging)
        staging.replace(destination)
        return destination
    finally:
        staging.unlink(missing_ok=True)


class Player:
    def __init__(self):
        self.mci = ctypes.windll.winmm.mciSendStringW if sys.platform == 'win32' else None
        self.opened = False

    def request(self, command):
        if self.mci is None:
            raise OSError('Windows 미디어 플레이어를 사용할 수 없습니다.')
        result = ctypes.create_unicode_buffer(256)
        code = self.mci(command, result, len(result), None)
        if code:
            raise OSError(f'재생 명령에 실패했습니다. 오류 코드 {code}')
        return result.value

    def close(self):
        if self.opened:
            self.request('close still_audio')
            self.opened = False

    def play(self, track):
        self.close()
        self.request(f'open "{track}" type mpegvideo alias still_audio')
        self.opened = True
        self.request('play still_audio')


class App:
    def __init__(self, window, jobs, folder):
        self.window, self.jobs, self.folder = window, jobs, folder
        self.player = Player()
        self.tracks = []
        self.playlist_only = False
        self.playlist_file = folder / '.playlist.json'
        try:
            values = json.loads(self.playlist_file.read_text(encoding='utf-8'))
            self.saved = [name for name in values if isinstance(name, str)] if isinstance(values, list) else []
        except (OSError, ValueError):
            self.saved = []
        self.queue = []
        self.active = -1
        self.pending = None
        self.closing = False
        self.status = tk.StringVar(value='보관함에서 곡을 선택하세요.')
        self.playback = tk.StringVar()
        self.url = tk.StringVar()
        window.title('Still Music')
        window.minsize(480, 420)
        content = ttk.Frame(window, padding=18)
        content.pack(fill='both', expand=True)
        ttk.Label(content, text='Still Music', font=('Segoe UI', 22, 'bold')).pack(anchor='w')
        ttk.Label(content, text='다운로드가 허용된 YouTube 영상 주소').pack(anchor='w', pady=(14, 4))
        ttk.Entry(content, textvariable=self.url).pack(fill='x')
        actions = ttk.Frame(content)
        actions.pack(fill='x', pady=(8, 4))
        self.link_button = ttk.Button(actions, text='링크에서 MP3 받기', command=self.from_link)
        self.link_button.pack(side='left')
        self.file_button = ttk.Button(actions, text='내 파일을 MP3로 변환', command=self.from_file)
        self.file_button.pack(side='left', padx=6)
        ttk.Label(content, textvariable=self.status, wraplength=460).pack(fill='x', pady=(4, 14))
        ttk.Label(content, text='오프라인 보관함', font=('Segoe UI', 12, 'bold')).pack(anchor='w')
        library = ttk.Frame(content)
        library.pack(fill='both', expand=True, pady=6)
        self.listbox = tk.Listbox(library, exportselection=False, selectmode=tk.EXTENDED, height=8)
        scroll = ttk.Scrollbar(library, command=self.listbox.yview)
        self.listbox.configure(yscrollcommand=scroll.set)
        self.listbox.pack(side='left', fill='both', expand=True)
        scroll.pack(side='right', fill='y')
        self.listbox.bind('<Double-1>', lambda _: self.start_playback())
        playlist = ttk.Frame(content)
        playlist.pack(fill='x', pady=(0, 6))
        self.playlist_toggle = ttk.Button(playlist, text='내 재생목록 보기', command=self.toggle_playlist)
        self.playlist_toggle.pack(side='left')
        ttk.Button(playlist, text='선택한 곡으로 재생목록 저장', command=self.save_playlist).pack(side='left', padx=6)
        controls = ttk.Frame(content)
        controls.pack(fill='x')
        ttk.Button(controls, text='선택한 곡 재생', command=self.start_playback).pack(side='left')
        ttk.Button(controls, text='일시정지 / 계속', command=self.toggle_playback).pack(side='left', padx=6)
        ttk.Button(controls, text='다음 곡', command=self.next_track).pack(side='left')
        ttk.Button(controls, text='파일 위치', command=lambda: os.startfile(str(folder))).pack(side='right')
        ttk.Label(content, textvariable=self.playback, wraplength=460).pack(fill='x', pady=(6, 0))
        self.refresh()
        self.controls()
        window.protocol('WM_DELETE_WINDOW', self.close)
        window.after(500, self.poll)

    def refresh(self):
        all_tracks = sorted(self.folder.glob('*.mp3'), key=lambda path: path.name.casefold())
        by_name = {track.name: track for track in all_tracks}
        self.tracks = [by_name[name] for name in self.saved if name in by_name] if self.playlist_only else all_tracks
        self.listbox.delete(0, tk.END)
        for track in self.tracks:
            self.listbox.insert(tk.END, track.stem)

    def toggle_playlist(self):
        self.playlist_only = not self.playlist_only
        self.playlist_toggle.configure(text='전체 보관함 보기' if self.playlist_only else '내 재생목록 보기')
        self.refresh()

    def save_playlist(self):
        selected = self.listbox.curselection()
        if not selected:
            self.status.set('재생목록에 담을 곡을 선택하세요.')
            return
        saved = [self.tracks[index].name for index in selected]
        stage = self.playlist_file.with_suffix('.tmp')
        try:
            stage.write_text(json.dumps(saved, ensure_ascii=False), encoding='utf-8')
            stage.replace(self.playlist_file)
            self.saved = saved
            self.status.set(f'내 재생목록에 {len(saved)}곡을 저장했습니다.')
        except OSError as error:
            self.status.set(f'재생목록 저장 실패 · {error}')
        finally:
            stage.unlink(missing_ok=True)

    def controls(self):
        self.link_button.configure(state='normal' if self.jobs.ffmpeg and self.jobs.deno and self.jobs.ytdlp and not self.pending else 'disabled')
        self.file_button.configure(state='normal' if self.jobs.ffmpeg and not self.pending else 'disabled')

    def from_link(self):
        try:
            self.begin(youtube_url(self.url.get()))
        except (ValueError, OSError) as error:
            self.status.set(str(error))

    def from_file(self):
        filename = filedialog.askopenfilename(filetypes=[('오디오와 영상', ' '.join(f'*{ext}' for ext in INPUTS))])
        if filename:
            try:
                self.begin(Path(filename))
            except (ValueError, OSError) as error:
                self.status.set(str(error))

    def begin(self, source):
        if self.pending:
            return
        if isinstance(source, Path) and (source.suffix.lower() not in INPUTS or not 0 < source.stat().st_size <= MAX_INPUT):
            raise ValueError('200MB 이하의 지원 오디오 또는 영상 파일을 선택하세요.')
        job_id, state = self.jobs.reserve()
        if not job_id:
            self.status.set('진행 중인 작업을 기다려 주세요.')
            return
        self.pending = job_id
        self.controls()

        def convert():
            if isinstance(source, Path):
                try:
                    temporary = self.jobs.folder / job_id / f'input{source.suffix.lower()}'
                    shutil.copyfile(source, temporary)
                except OSError:
                    self.jobs.fail(job_id, state, '파일을 읽을 수 없습니다.')
                    self.jobs.worker.release()
                    return
                self.jobs.finish(job_id, state, temporary, source.stem)
            else:
                self.jobs.finish(job_id, state, source)

        threading.Thread(target=convert, daemon=True).start()

    def start_playback(self):
        selected = self.listbox.curselection()
        if selected:
            self.queue = [self.tracks[index] for index in selected] if len(selected) > 1 else self.tracks[selected[0]:]
            self.active = -1
            self.next_track()

    def next_track(self):
        if self.active + 1 < len(self.queue):
            self.active += 1
            try:
                self.player.play(self.queue[self.active])
                self.playback.set(self.queue[self.active].stem)
            except OSError as error:
                self.playback.set(str(error))

    def toggle_playback(self):
        if self.player.opened:
            try:
                mode = self.player.request('status still_audio mode')
                self.player.request('pause still_audio' if mode == 'playing' else 'resume still_audio')
            except OSError as error:
                self.playback.set(str(error))

    def poll(self):
        if self.pending:
            job = self.jobs.lookup(self.pending)
            if job:
                self.status.set(job['message'])
                if job['state'] == 'ready':
                    try:
                        track = save_library_file(job['path'], self.folder, job['filename'])
                        self.status.set(f'저장 완료 · {track.name}')
                        self.refresh()
                    except OSError as error:
                        self.status.set(f'보관함 저장 실패 · {error}')
                if job['state'] != 'working':
                    self.pending = None
                    self.controls()
        if self.player.opened:
            try:
                if self.player.request('status still_audio mode') == 'stopped':
                    self.player.close()
                    self.next_track()
            except OSError as error:
                self.playback.set(str(error))
        if not self.closing:
            self.window.after(500, self.poll)

    def close(self):
        if self.pending:
            self.status.set('변환이 끝나면 창을 닫을 수 있습니다.')
            return
        self.closing = True
        try:
            self.player.close()
        finally:
            self.window.destroy()


def main():
    folder = Path.home() / 'Music' / 'Still Music'
    folder.mkdir(parents=True, exist_ok=True)
    worker = Path(sys.executable).with_name('StillMusicWorker.exe')
    frozen_command = [str(worker)] if getattr(sys, 'frozen', False) and worker.is_file() else None
    with tempfile.TemporaryDirectory(prefix='still-music-', ignore_cleanup_errors=True) as work:
        ytdlp_ready = bool(frozen_command) if getattr(sys, 'frozen', False) else find_spec('yt_dlp') is not None
        jobs = Jobs(work, find_ffmpeg(), bundled_deno(), ytdlp_ready, frozen_command)
        window = tk.Tk()
        app = App(window, jobs, folder)
        if not jobs.ffmpeg:
            app.status.set('FFmpeg가 필요합니다. Windows 설치 패키지의 구성 파일을 확인하세요.')
        elif not jobs.deno or not jobs.ytdlp:
            app.status.set('내 파일 변환 가능 · 링크 변환 도구를 찾지 못했습니다.')
        window.mainloop()


if __name__ == '__main__':
    main()
