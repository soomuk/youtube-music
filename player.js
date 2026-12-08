import { clock, getFile, trackTitle, trackArtist } from './data.js';

const ytErrors = {
  2:'YouTube 영상 주소를 확인하세요.',
  5:'이 브라우저에서 YouTube 영상을 재생하지 못했습니다.',
  100:'삭제되었거나 비공개인 YouTube 영상입니다.',
  101:'이 영상은 외부 사이트에서 재생할 수 없습니다.',
  150:'이 영상은 외부 사이트에서 재생할 수 없습니다.',
  153:'YouTube가 사이트 정보를 확인하지 못했습니다. HTTPS 주소와 브라우저의 리퍼러 설정을 확인하세요.'
};
let apiPromise;
function youtubeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      const timeout = setTimeout(() => fail(),10000);
      function fail() {
        clearTimeout(timeout);
        script.remove();
        reject(new Error('YouTube 플레이어에 연결할 수 없습니다.'));
      }
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timeout);
        resolve(window.YT);
      };
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = fail;
      document.head.append(script);
    }).catch(error => { apiPromise = null; throw error; });
  }
  return apiPromise;
}
export class Player {
  constructor({audio, videoHost, onTime, onState, onEnd, onMissing, message, canShowVideo}) {
    Object.assign(this,{audio,videoHost,onTime,onState,onEnd,onMissing,message,canShowVideo});
    this.token = 0;
    this.videoToken = 0;
    this.kind = 'none';
    this.status = 'idle';
    this.track = null;
    this.repeat = 'off';
    this.art = '';
    this.audioHandlers = {};
    const update = () => { if (this.kind === 'audio') this.publishTime(); };
    for (const event of ['timeupdate','durationchange','loadedmetadata','seeked']) audio.addEventListener(event,update);
    audio.addEventListener('playing',() => {
      if (this.kind === 'audio' && audio.getAttribute('src') && !audio.paused) this.state('playing');
    });
    audio.addEventListener('pause',() => {
      if (this.kind === 'audio' && audio.getAttribute('src') && audio.paused && !audio.ended) this.state('paused');
    });
    audio.addEventListener('ended',() => {
      if (this.kind === 'audio' && audio.ended) { this.state('paused'); this.onEnd(); }
    });
    audio.addEventListener('error',() => {
      if (this.kind === 'audio' && audio.getAttribute('src') && audio.error && audio.error.code !== 1) {
        this.state('error');
        this.message('오디오를 재생할 수 없습니다. 파일 형식이나 원본 주소를 확인하세요.');
      }
    });
    this.videoObserver = new IntersectionObserver(entries => {
      if (this.kind === 'video' && (this.status === 'playing' || this.status === 'loading') && !this.canShowVideo() && entries.some(e => e.intersectionRatio <= .5)) {
        if (!this.videoReady) this.hideVideo();
        else this.pause();
      }
    },{threshold:[0,.5,1]});
    this.videoObserver.observe(videoHost);
  }
  async load(track, kind, {play=false} = {}) {
    const token = ++this.token;
    this.removeVideo();
    this.kind = 'none';
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.audioURL) { URL.revokeObjectURL(this.audioURL); this.audioURL = ''; }
    this.track = track;
    this.kind = kind;
    this.message('');
    this.state('idle');
    this.publishTime();
    this.session();
    if (kind === 'video') {
      if (play) await this.openVideo();
      return;
    }
    if (kind !== 'audio') return;
    let src;
    if (track.source === 'demo') src = './assets/' + track.asset + '.mp3';
    else if (track.fileSize) {
      let file = this.prepared?.revision === track.fileRev && this.prepared.id === track.id ? this.prepared.file : null;
      if (!file) {
        try { file = await getFile(track.id); } catch {}
      }
      if (token !== this.token) return;
      if (!file?.blob) { this.onMissing(track); return; }
      this.audioURL = URL.createObjectURL(file.blob);
      src = this.audioURL;
    } else src = track.url;
    if (token !== this.token) return;
    this.audio.src = src;
    if (play) await this.play();
  }
  prepareFile(track,blob) {
    if (!track?.fileRev) { this.prepared = null; return; }
    if (blob) { this.prepared = {id:track.id,revision:track.fileRev,file:{blob}}; return; }
    if (this.prepared?.id === track.id && this.prepared.revision === track.fileRev) return;
    const prepared = {id:track.id,revision:track.fileRev,file:null};
    this.prepared = prepared;
    getFile(track.id).then(file => {
      if (this.prepared === prepared) prepared.file = file;
    }).catch(() => {});
  }
  async openVideo() {
    if (this.kind !== 'video' || !this.track || this.video || this.status === 'loading') return;
    if (!navigator.onLine) { this.message('YouTube 영상에는 인터넷 연결이 필요합니다.'); return; }
    const token = ++this.videoToken;
    this.state('loading');
    this.message('');
    try {
      const YT = await youtubeAPI();
      if (token !== this.videoToken || this.kind !== 'video') return;
      if (document.hidden || !this.canShowVideo()) {
        this.hideVideo();
        this.message('플레이어가 화면에 보일 때 재생할 수 있습니다.');
        return;
      }
      const iframe = document.createElement('iframe');
      const query = new URLSearchParams({enablejsapi:'1',playsinline:'1',origin:location.origin});
      iframe.src = 'https://www.youtube.com/embed/' + this.track.videoId + '?' + query;
      iframe.title = 'YouTube 공식 플레이어 · ' + trackTitle(this.track);
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      this.videoHost.replaceChildren(iframe);
      this.videoTimeout = setTimeout(() => fail('YouTube 영상에 연결할 수 없습니다. 원본 페이지에서 열어 보세요.'),12000);
      const active = () => token === this.videoToken && this.kind === 'video';
      const fail = text => {
        if (!active()) return;
        this.removeVideo();
        this.state('error');
        this.message(text);
      };
      this.video = new YT.Player(iframe,{
        events:{
          onReady: event => {
            if (!active()) return;
            clearTimeout(this.videoTimeout);
            this.videoReady = true;
            this.state('paused');
            if (this.canShowVideo() && !document.hidden) event.target.playVideo();
            else this.hideVideo();
          },
          onStateChange: event => {
            if (!active()) return;
            if (event.data === 1) {
              if (!this.canShowVideo() || document.hidden) { event.target.pauseVideo(); return; }
              this.message('');
              this.state('playing');
              if (!this.videoTimer) this.videoTimer = setInterval(() => this.publishTime(),400);
            }
            if ([0,2,5].includes(event.data)) {
              clearInterval(this.videoTimer);
              this.videoTimer = null;
              this.state('paused');
            }
            if (event.data === 0) {
              if (this.repeat === 'one' && this.canShowVideo() && !document.hidden) {
                event.target.seekTo(0,true);
                event.target.playVideo();
              } else if (this.canShowVideo() && !document.hidden) this.onEnd();
            }
            this.publishTime();
          },
          onError: event => fail(ytErrors[event.data] || 'YouTube에서 영상 재생을 허용하지 않습니다. 원본 페이지에서 열어 보세요.'),
          onAutoplayBlocked: () => {
            if (!active()) return;
            this.state('paused');
            this.message('영상 안의 YouTube 재생 버튼을 눌러 주세요.');
          }
        }
      });
      this.onState();
    } catch(error) {
      if (token !== this.videoToken) return;
      this.removeVideo();
      this.state('error');
      this.message(error.message || 'YouTube 플레이어 연결에 실패했습니다.');
    }
  }
  removeVideo() {
    this.videoToken++;
    clearTimeout(this.videoTimeout);
    clearInterval(this.videoTimer);
    this.videoTimer = null;
    this.videoReady = false;
    try { this.video?.destroy(); } catch {}
    this.video = null;
    this.videoHost.replaceChildren();
  }
  hideVideo() {
    if (this.kind !== 'video') return;
    this.removeVideo();
    this.state('idle');
    this.publishTime();
  }
  async play() {
    if (this.kind === 'video') {
      if (!this.canShowVideo()) return;
      if (this.videoReady) this.video.playVideo();
      else await this.openVideo();
      return;
    }
    if (this.kind !== 'audio' || !this.audio.getAttribute('src')) return;
    const token = this.token;
    try {
      this.message('');
      await this.audio.play();
    } catch(error) {
      if (token !== this.token || error.name === 'AbortError') return;
      this.state('paused');
      this.message(error.name === 'NotAllowedError' ? '브라우저가 자동재생을 차단했습니다. 재생 버튼을 눌러 주세요.' : '오디오를 재생할 수 없습니다. 연결과 파일 형식을 확인하세요.');
    }
  }
  pause() {
    if (this.kind === 'audio') this.audio.pause();
    if (this.kind === 'video' && this.videoReady) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
      this.video.pauseVideo();
      this.state('paused');
    }
  }
  get time() {
    let elapsed = 0, duration = 0;
    if (this.kind === 'audio') ({currentTime:elapsed,duration} = this.audio);
    if (this.kind === 'video' && this.videoReady) {
      elapsed = this.video.getCurrentTime();
      duration = this.video.getDuration();
    }
    return {elapsed:Number.isFinite(elapsed) ? elapsed : 0,duration:Number.isFinite(duration) && duration > 0 ? duration : 0};
  }
  seek(seconds) {
    const {duration} = this.time;
    if (!duration || !Number.isFinite(seconds)) return;
    const position = Math.min(duration,Math.max(0,seconds));
    if (this.kind === 'audio') this.audio.currentTime = position;
    if (this.kind === 'video' && this.videoReady) this.video.seekTo(position,true);
    this.publishTime();
  }
  setRepeat(mode) { this.repeat = mode; this.audio.loop = mode === 'one'; }
  state(status) {
    this.status = status;
    this.onState();
    if (navigator.mediaSession && this.kind === 'audio') {
      try { navigator.mediaSession.playbackState = status === 'playing' ? 'playing' : 'paused'; } catch {}
    }
  }
  publishTime() {
    const time = this.time;
    this.onTime(time);
    if (this.kind === 'audio' && time.duration && navigator.mediaSession) {
      try { navigator.mediaSession.setPositionState({duration:time.duration,position:Math.min(time.duration,time.elapsed),playbackRate:this.audio.playbackRate}); } catch {}
    }
  }
  session(step,art) {
    if (step) this.step = step;
    if (art !== undefined) this.art = art;
    const session = navigator.mediaSession;
    if (!session) return;
    const audioActive = this.kind === 'audio' && this.track;
    const handlers = {
      play:() => this.play(),pause:() => this.pause(),stop:() => { this.pause(); this.seek(0); },
      previoustrack:() => this.step?.(-1),nexttrack:() => this.step?.(1),
      seekbackward:evt => this.seek(this.time.elapsed-(evt.seekOffset || 10)),seekforward:evt => this.seek(this.time.elapsed+(evt.seekOffset || 10)),
      seekto:evt => this.seek(evt.seekTime)
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { session.setActionHandler(action,audioActive ? handler : null); } catch {}
    }
    try {
      session.metadata = audioActive ? new MediaMetadata({title:trackTitle(this.track),artist:trackArtist(this.track),album:'Still Music',artwork:this.art ? [{src:this.art}] : []}) : null;
      session.playbackState = audioActive ? (this.status === 'playing' ? 'playing' : 'paused') : 'none';
      if (!audioActive) session.setPositionState();
    } catch {}
  }
}
export { clock };
