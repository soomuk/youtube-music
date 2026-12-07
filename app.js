import {
  demos, uid, clean, webURL, inputLink, mediaName, sizeText, hasOffline, sourceLabel, errorText,
  watchURL, thumbURL, trackTitle, trackArtist, readMeta, openDatabase, readState, change, setting,
  getFile, getArtwork, saveFile, updateFileTags, removeFile, removeTrack, editTrack, editList, externalChanges, backupData, restoreData
} from './data.js';
import { validateFile, tagsFrom, fetchMP3, fetchYouTubeMP3, download } from './media.js';
import { Player, clock } from './player.js';

const $ = id => document.getElementById(id);
const el = (tag, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use = document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-'+name);
  svg.setAttribute('aria-hidden','true');
  svg.append(use);
  return svg;
}
function action(label,name,{symbol,cls='button',id,value,iconOnly=false} = {}) {
  const button = el('button',cls);
  button.type = 'button';
  button.dataset.action = name;
  if (id) button.dataset.id = id;
  if (value) button.dataset.value = value;
  if (symbol) button.append(icon(symbol));
  if (iconOnly) { button.setAttribute('aria-label',label); button.title = label; }
  else button.append(document.createTextNode(label));
  return button;
}
function external(label,href,cls='button') {
  const a = el('a',cls,label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}
function setIcon(node,name) {
  node.querySelector('use')?.setAttribute('href','#i-'+name);
}
function press(node,on) { node.setAttribute('aria-pressed',String(Boolean(on))); }
function show(node,visible) { node.hidden = !visible; }
const narrow = matchMedia('(max-width:920px)');
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const dialog = $('dialog'), audio = $('audio');
let state = {tracks:[],playlists:[],settings:{}};
let trackMap = new Map();
let current = null, preferred = null, queueBase = [], queueOrder = [], queueListId = null, queueOffline = false;
let view = 'library', filter = 'all', query = '', editingOrder = false, drag = null;
let storageReady = false, revision = 0, expanded = false, dialogType = '', dialogId = '', dialogReturnFocus;
let toastTimer, installEvent, swRegistration, fileTarget, fileIntent, storageFailure = '';
let saveBusy = false, seekDragging = false;
let fileTagQueue = Promise.resolve(), mp3Request, mp3Access;
const mp3KeyId = 'still-music:mp3-key:' + new URL('./',location.href).pathname;
try { mp3Access = JSON.parse(sessionStorage.getItem(mp3KeyId)); } catch {}
const mp3Key = origin => mp3Access?.origin === origin ? mp3Access.key : '';
const artwork = new Map(), metadataPending = new Set();
const connected = () => navigator.onLine;
const repeatMode = () => state.settings.repeat || 'off';
const isShuffle = () => Boolean(state.settings.shuffle);
const canExternal = () => Boolean(state.settings.youtubeConsent);
const getTrack = id => trackMap.get(id);
const getList = (id=view) => state.playlists.find(list => list.id === id);
const currentTrack = () => getTrack(current);
const sorted = () => state.tracks.map(track => track.id);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function toast(message,persistent=false) {
  $('toast').textContent = message;
  show($('toast'),message);
  clearTimeout(toastTimer);
  if (message && !persistent) toastTimer = setTimeout(() => show($('toast'),false),6500);
}
function dialogStatus(message = '') {
  $('dialog-message').textContent = message;
  show($('dialog-message'),message);
}
function playbackMessage(text = '') {
  $('player-message').textContent = text;
  show($('player-message'),text);
}
function report(error) {
  const message = errorText(error);
  if (dialog.open) dialogStatus(message);
  else toast(message);
}

const player = new Player({
  audio,videoHost:$('video-host'),onTime:renderTime,onState:renderPlayback,onEnd:() => step(1,true).catch(report),
  onMissing:track => {
    playbackMessage('이 곡의 저장 파일이 없습니다. 곡 메뉴에서 파일을 다시 연결하세요.');
    if (track.fileSize && storageReady) removeFile(track.id).then(refresh).catch(report);
  },
  message:playbackMessage,
  canShowVideo:() => {
    if (!canExternal() || dialog.open || (narrow.matches && !expanded) || document.hidden) return false;
    const rect = $('video-shell').getBoundingClientRect();
    const intersect = Math.max(0,Math.min(rect.bottom,innerHeight) - Math.max(rect.top,0)) * Math.max(0,Math.min(rect.right,innerWidth) - Math.max(rect.left,0));
    return rect.height >= 200 && rect.width >= 200 && intersect > rect.width*rect.height/2;
  }
});

function resolveMode(track, intent) {
  if (!track) return 'none';
  if (track.source === 'youtube') {
    if (track.fileSize && (!connected() || intent === 'audio' || !canExternal())) return 'audio';
    return connected() ? 'video' : 'unavailable';
  }
  if (hasOffline(track) || (track.source === 'remote' && connected())) return 'audio';
  return 'unavailable';
}
function artURL(track) {
  if (!track) return '';
  const uploaded = artwork.get(track.id);
  if (track.source === 'youtube' && player.kind !== 'audio') {
    return canExternal() && connected() ? readMeta(track).thumbnail || thumbURL(track.videoId) : (uploaded?.url || '');
  }
  return (connected() ? track.art : '') || uploaded?.url || (track.asset ? './assets/'+track.asset+'.webp' : '') ||
    (track.source === 'youtube' && connected() && canExternal() ? readMeta(track).thumbnail || thumbURL(track.videoId) : '');
}
function artForList(track) {
  if (!track) return '';
  if (track.source === 'youtube') {
    return canExternal() && connected() ? readMeta(track).thumbnail || thumbURL(track.videoId) : artwork.get(track.id)?.url || '';
  }
  return artURL(track);
}
function makeArt(track, main = false) {
  const shell = el('span','art');
  shell.append(icon(track?.source === 'youtube' && !track.fileSize ? 'youtube' : 'disc'));
  const url = main ? artURL(track) : artForList(track);
  if (url) {
    const img = el('img');
    img.alt = '';
    if (!main) img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error',() => img.remove(),{once:true});
    img.src = url;
    shell.append(img);
  }
  return shell;
}
function coverTint(track) {
  const cover = $('player-art').querySelector('img');
  const id = track?.id;
  $('player').style.setProperty('--player-tint',track?.tint || '54 68 58');
  if (!cover || track?.asset) return;
  const sample = () => {
    if (id !== current || !cover.naturalWidth) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 8;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(cover,0,0,8,8);
      const data = ctx.getImageData(0,0,8,8).data;
      const rgb = [0,0,0];
      let weightSum = 0;
      for (let i=0;i<data.length;i+=4) {
        const light = (data[i]+data[i+1]+data[i+2])/3;
        const weight = data[i+3]/255 * (light > 225 || light < 22 ? .2 : 1);
        for (let j=0;j<3;j++) rgb[j] += data[i+j]*weight;
        weightSum += weight;
      }
      if (weightSum) $('player').style.setProperty('--player-tint',rgb.map(c => Math.round(31+c/weightSum*.32)).join(' '));
    } catch {
      const hue = Array.from(id).reduce((sum,c) => sum+c.charCodeAt(0),0)%3;
      $('player').style.setProperty('--player-tint',['55 69 73','62 72 56','81 65 60'][hue]);
    }
  };
  if (cover.complete) sample();
  else cover.addEventListener('load',sample,{once:true});
}
function hydrateArtwork() {
  for (const [id, art] of artwork) {
    const t = getTrack(id);
    if (t?.fileRev !== art.revision || !t?.embeddedArt) {
      if (art.url) URL.revokeObjectURL(art.url);
      artwork.delete(id);
    }
  }
  for (const t of state.tracks) {
    if (!t.embeddedArt || artwork.has(t.id)) continue;
    const art = {revision:t.fileRev};
    artwork.set(t.id,art);
    getArtwork(t.id).then(record => {
      if (!record?.blob || artwork.get(t.id) !== art) return;
      art.url = URL.createObjectURL(record.blob);
      renderView();
      if (t.id === current) renderPlayer();
    }).catch(() => {});
  }
}
function statusTag(track, actual = false) {
  const type = actual && player.kind === 'audio' && track.source === 'youtube' ? 'local' : track.source;
  const isOffline = hasOffline(track);
  const cls = 'source-tag' + (type === 'youtube' ? ' youtube-tag' : '');
  const tag = el('span',cls);
  const symbol = type === 'youtube' ? 'youtube' : isOffline ? 'download' : 'link';
  let text = type === 'youtube' ? (isOffline ? 'YouTube · 파일 연결됨' : 'YouTube') : isOffline ? '오프라인 가능' : sourceLabel(track);
  if (track.source === 'local' && !isOffline) text = '파일 다시 연결';
  if (!actual && type === 'youtube' && isOffline) {
    tag.append(icon(symbol),document.createTextNode('YouTube'),icon('download'));
    tag.title = text;
    tag.setAttribute('aria-label',text);
  } else tag.append(icon(symbol),document.createTextNode(text));
  return tag;
}
function renderSidebar() {
  $('sidebar-playlists').replaceChildren(...state.playlists.map(list => {
    const button = el('button');
    button.dataset.nav = list.id;
    if (view === list.id) button.setAttribute('aria-current','page');
    button.append(icon('list'),el('span','',list.name));
    return button;
  }));
  for (const button of document.querySelectorAll('[data-nav]:not(.brand)')) {
    const active = button.dataset.nav === view || button.dataset.nav === 'playlists' && Boolean(getList());
    if (active) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  $('side-connection').textContent = connected() ? (storageReady ? '이 기기에 저장' : '임시 사용 중') : '오프라인';
  document.body.classList.toggle('offline',!connected());
}
function empty(text,name,label) {
  const box = el('div','empty');
  box.append(icon('disc'),el('p','',text));
  if (name) box.append(action(label,name,{symbol:'plus'}));
  return box;
}
function orderedTracks() {
  if (getList()) return getList().trackIds.map(getTrack).filter(Boolean);
  if (view === 'favorites') return state.tracks.filter(track => track.liked);
  if (view === 'offline') return state.tracks.filter(hasOffline);
  return state.tracks;
}
function visibleTracks() {
  const terms = query.normalize('NFKC').toLocaleLowerCase('ko').split(/\s+/).filter(Boolean);
  return orderedTracks().filter(track => {
    if (filter === 'youtube' && track.source !== 'youtube') return false;
    if (filter === 'files' && !hasOffline(track)) return false;
    if (filter === 'favs' && !track.liked) return false;
    const index = (trackTitle(track)+' '+trackArtist(track)+' '+sourceLabel(track)).normalize('NFKC').toLocaleLowerCase('ko');
    return terms.every(term => index.includes(term));
  });
}
function row(track,{reorder=false,queue=false} = {}) {
  const currentRow = track.id === current;
  const item = el('div','track-row'+(currentRow ? ' current' : '')+(reorder ? ' reorder-mode' : ''));
  item.dataset.trackId = track.id;
  const name = trackTitle(track);
  const button = action('',queue ? 'queue-track' : 'select',{cls:'track-main',id:track.id});
  button.setAttribute('aria-label',name + (track.source === 'youtube' ? ' 선택' : ' 재생'));
  const text = el('span','track-text');
  const byline = el('small','track-artist',trackArtist(track));
  const mobileSource = track.source === 'youtube' ? (hasOffline(track) ? ' · YouTube · 저장됨' : ' · YouTube') : hasOffline(track) ? ' · 저장됨' : ' · '+sourceLabel(track);
  byline.append(el('span','mobile-source',mobileSource));
  text.append(el('b','track-title',name),byline);
  button.append(makeArt(track),text);
  item.append(button);
  if (reorder) {
    item.draggable = true;
    const tools = el('span','reorder');
    const ids = getList()?.trackIds || [];
    const up = action(name+' 위로','move-track',{id:track.id,value:'-1',symbol:'up',cls:'icon',iconOnly:true});
    const down = action(name+' 아래로','move-track',{id:track.id,value:'1',symbol:'down',cls:'icon',iconOnly:true});
    up.disabled = ids.indexOf(track.id) === 0;
    down.disabled = ids.indexOf(track.id) === ids.length-1;
    tools.append(icon('grip'),up,down,action(name+' 재생목록에서 제거','remove-from-list',{id:track.id,symbol:'close',cls:'icon',iconOnly:true}));
    item.append(tools);
  } else if (queue) {
    item.append(el('span','track-duration',currentRow ? '현재 곡' : track.duration ? clock(track.duration) : ''));
  } else {
    const fav = action(name+' 즐겨찾기','like',{id:track.id,symbol:'heart',cls:'icon favorite-button',iconOnly:true});
    press(fav,track.liked);
    fav.disabled = !storageReady;
    item.append(statusTag(track),el('span','track-duration',track.duration ? clock(track.duration) : '—'),fav,
      action(name+' 더보기','track-menu',{id:track.id,symbol:'more',cls:'icon',iconOnly:true}));
  }
  return item;
}
function renderView() {
  const list = getList();
  const playlistsIndex = view === 'playlists';
  const titles = {library:'라이브러리',favorites:'즐겨찾기',offline:'저장된 음악',playlists:'재생목록'};
  $('view-title').textContent = list?.name || titles[view] || '라이브러리';
  const tracks = visibleTracks();
  const collectionIds = demos.map(t => t.id).filter(getTrack);
  show($('hero'),view === 'library' && !query.trim() && filter === 'all' && collectionIds.length > 0);
  const collection = $('hero').querySelector('h2');
  collection.textContent = getTrack('demo') ? 'Quiet Hours' : 'Still Sessions';
  $('track-count').textContent = playlistsIndex ? state.playlists.length + '개 재생목록' : tracks.length + '곡';
  const buttons = [];
  if (playlistsIndex) buttons.push(action('새 재생목록','new-playlist',{symbol:'plus'}));
  if (list) {
    if (tracks.length) buttons.push(action(editingOrder ? '완료' : '순서 편집','reorder-toggle'));
    buttons.push(action('재생목록 더보기','playlist-menu',{id:list.id,symbol:'more',cls:'icon',iconOnly:true}));
  }
  $('view-actions').replaceChildren(...buttons);
  const chips = [['all','전체'],['youtube','YouTube'],['files','오프라인'],['favs','즐겨찾기']];
  show($('filters'),view === 'library');
  $('filters').replaceChildren(...chips.map(([key,name]) => {
    const button = action(name,'filter',{value:key,cls:''});
    press(button,filter===key);
    return button;
  }));
  const content = $('track-list');
  content.classList.toggle('playlist-index',playlistsIndex);
  if (playlistsIndex) {
    content.replaceChildren(...state.playlists.map(pl => {
      const b = action(pl.name,'open-playlist',{id:pl.id,symbol:'list'});
      b.append(el('span','row-count',pl.trackIds.length+'곡'));
      return b;
    }));
    if (!state.playlists.length) content.append(empty('재생목록을 만들어 원하는 순서로 곡을 모아 보세요.'));
    return;
  }
  if (!tracks.length) {
    content.replaceChildren(query ? empty('검색 결과가 없습니다.') : view === 'favorites' ? empty('곡 옆의 하트를 눌러 즐겨찾기에 담아 보세요.') :
      list ? empty('곡의 더보기 메뉴에서 이 재생목록에 추가할 수 있습니다.') :
      view === 'offline' ? empty('파일을 가져오거나 MP3 링크를 저장하면 오프라인에서 들을 수 있습니다.','add','음악 추가') : empty('아직 이곳에 담긴 곡이 없습니다.','add','음악 추가'));
    return;
  }
  const header = el('div','list-header');
  for (const label of ['곡','출처','길이','','']) header.append(el('span','',label));
  content.replaceChildren(...(editingOrder ? [] : [header]),...tracks.map(t => row(t,{reorder:editingOrder})));
}
function renderTime({elapsed,duration}) {
  if (!seekDragging) $('seek').value = duration ? Math.round(elapsed/duration*1000) : 0;
  $('seek').style.setProperty('--progress',Number($('seek').value)/10+'%');
  $('seek').disabled = !duration;
  $('seek').setAttribute('aria-valuetext',clock(elapsed)+' / '+clock(duration));
  $('elapsed').textContent = clock(elapsed);
  $('duration').textContent = clock(duration);
}
function renderPlayback() {
  const playing = player.status === 'playing';
  const loading = player.status === 'loading';
  for (const id of ['play','mini-toggle']) {
    const b = $(id);
    setIcon(b,playing ? 'pause' : 'play');
    b.setAttribute('aria-label',(id === 'mini-toggle' ? '미니 플레이어 ' : '')+(playing ? '일시정지' : '재생'));
    b.disabled = !currentTrack() || loading;
  }
  show($('video-placeholder'),player.kind === 'video' && !$('video-host').firstElementChild);
  if (!$('video-placeholder').hidden) $('video-placeholder').textContent = loading ? 'YouTube에 연결 중…' : '재생을 누르면 YouTube 영상이 열립니다.';
}
function renderPlayer() {
  const track = currentTrack();
  const video = player.kind === 'video';
  const name = track ? trackTitle(track) : '선택된 곡 없음';
  const artist = track ? trackArtist(track) : '음악을 추가하거나 라이브러리에서 선택하세요.';
  $('now-title').textContent = $('mini-title').textContent = name;
  $('now-artist').textContent = artist;
  $('mini-artist').textContent = track ? artist : 'Still Music';
  $('player-art').replaceChildren(makeArt(track,true));
  $('mini-art').replaceChildren(makeArt(track,true));
  show($('player-art'),!video);
  show($('video-shell'),video);
  show($('video-actions'),video && track?.source === 'youtube');
  if (track?.source === 'youtube') $('video-link').href = watchURL(track.videoId);
  $('video-download').disabled = !storageReady || !connected();
  show($('timeline'),!video);
  $('now-like').disabled = !track || !storageReady;
  $('now-menu').disabled = !track;
  press($('now-like'),track?.liked);
  coverTint(track);
  $('player-source').replaceChildren(...(track ? [statusTag(track,true)] : []));
  const actions = [];
  if (track?.source === 'youtube' && track.fileSize && connected()) {
    actions.push(action(video ? '저장한 오디오로 듣기' : 'YouTube 영상으로 보기','switch-source',{symbol:video ? 'download' : 'youtube',cls:'text-button'}));
  }
  if (!video && track?.source === 'youtube' && !track.fileSize) actions.push(external('YouTube에서 열기',watchURL(track.videoId),'text-button'));
  if (player.kind === 'unavailable' && track?.source === 'local') actions.push(action('파일 다시 연결','attach',{id:track.id,symbol:'link',cls:'text-button'}));
  $('player-foot').replaceChildren(...actions);
  show($('player-foot'),actions.length);
  const next = getTrack(nextId(1,true,false));
  show($('up-next'),next && next.id !== current);
  if (next && next.id !== current) {
    const button = action('', 'queue-track',{id:next.id,cls:'next-item'});
    button.append(makeArt(next));
    const text = el('span','track-text');
    text.append(el('b','track-title',trackTitle(next)),el('small','track-artist',trackArtist(next)));
    button.append(text);
    $('next-track').replaceChildren(button);
  }
  $('repeat').setAttribute('aria-label',{'off':'반복 끔','all':'대기열 반복','one':'한 곡 반복'}[repeatMode()]);
  $('repeat').title = $('repeat').getAttribute('aria-label');
  press($('repeat'),repeatMode() !== 'off');
  show($('repeat').querySelector('span'),repeatMode() === 'one');
  press($('shuffle'),isShuffle());
  for (const b of document.querySelectorAll('[data-action="previous"],[data-action="next"]')) b.disabled = !track;
  $('mute').disabled = $('volume').disabled = player.kind !== 'audio' || iOS;
  if (track) player.track = track;
  player.prepareFile(track?.source === 'youtube' ? track : null);
  player.session(direction => step(direction).catch(report),artURL(track));
  renderPlayback();
}
function stillPlayable(track) {
  return Boolean(track && (connected() || hasOffline(track)) && !(track.source === 'local' && !track.fileSize));
}
function randomized(items) {
  const copy = [...items];
  for (let i=copy.length-1;i>0;i--) {
    const j = Math.floor(Math.random()*(i+1));
    [copy[i],copy[j]] = [copy[j],copy[i]];
  }
  return copy;
}
function buildQueue(ids,head,listId=null) {
  queueListId = listId;
  queueBase = [...new Set(ids.filter(getTrack))];
  if (head && !queueBase.includes(head)) queueBase.push(head);
  queueOrder = isShuffle() ? [...(head ? [head] : []),...randomized(queueBase.filter(id => id !== head))] : [...queueBase];
}
function reconcileQueue() {
  if (!queueBase.length) { buildQueue(sorted(),current); return; }
  const list = queueListId && getList(queueListId);
  if (queueListId && !list) queueListId = null;
  const next = list ? list.trackIds.filter(getTrack) : queueBase.filter(getTrack);
  if (current && getTrack(current) && !next.includes(current)) next.unshift(current);
  const present = new Set(next);
  queueBase = next;
  if (isShuffle()) {
    queueOrder = queueOrder.filter(id => present.has(id));
    queueOrder.push(...randomized(next.filter(id => !queueOrder.includes(id))));
  } else queueOrder = [...next];
}
function nextId(direction, fromEnd, useRepeat = true) {
  if (!queueOrder.length) return null;
  if (fromEnd && useRepeat && repeatMode() === 'one' && stillPlayable(currentTrack())) return current;
  const from = queueOrder.indexOf(current);
  const wrap = !fromEnd || repeatMode() === 'all';
  for (let skip=1;skip<=queueOrder.length;skip++) {
    let index = from+direction*skip;
    if (!wrap && (index<0 || index>=queueOrder.length)) return null;
    index = (index+queueOrder.length)%queueOrder.length;
    const id = queueOrder[index];
    if (stillPlayable(getTrack(id))) return id;
  }
  return null;
}
async function step(direction,fromEnd=false) {
  if (!currentTrack()) return;
  if (!fromEnd && direction<0 && player.time.elapsed > 3) { player.seek(0); return; }
  const id = nextId(direction,fromEnd);
  if (!id) {
    if (fromEnd) playbackMessage(connected() ? '대기열 재생이 끝났습니다.' : '대기열에 재생할 수 있는 저장 곡이 없습니다.');
    return;
  }
  if (id === current && player.kind === 'audio') { player.seek(0); await player.play(); return; }
  await selectTrack(id,{autoplay:true,queuePick:true,intent:queueOffline ? 'audio' : null});
}
function expandPlayer(open) {
  expanded = open;
  $('player').classList.toggle('expanded',open);
  document.body.classList.toggle('player-open',open);
  const modal = open && narrow.matches;
  for (const item of document.querySelectorAll('.sidebar,.workspace,.mini-player,.mobile-nav')) item.inert = modal;
  if (modal) {
    $('player').setAttribute('role','dialog');
    $('player').setAttribute('aria-modal','true');
    if (!dialog.open) $('collapse-player').focus({preventScroll:true});
  } else {
    $('player').removeAttribute('role');
    $('player').removeAttribute('aria-modal');
  }
  if (open) $('player').scrollTop = 0;
  else if (narrow.matches) player.hideVideo();
}
function showPlayer() {
  if (narrow.matches) expandPlayer(true);
  else if ($('player').scrollTop > 5) $('player').scrollTop = 0;
}
async function selectTrack(id,{autoplay=false,intent=null,ids,queuePick=false,reveal=true} = {}) {
  const track = getTrack(id);
  if (!track) return;
  if (!queuePick) {
    queueOffline = !ids && (view === 'offline' || filter === 'files');
    buildQueue(ids || visibleTracks().map(t => t.id),id,ids ? null : getList()?.id);
  }
  else if (!queueOrder.length) buildQueue(sorted(),id);
  current = id;
  preferred = intent;
  if (storageReady) setting('current',id).catch(report);
  const mode = resolveMode(track,intent);
  if (reveal) showPlayer();
  const loaded = player.load(track,mode,{play:autoplay && mode === 'audio'});
  renderView();
  renderPlayer();
  if (mode === 'unavailable') playbackMessage(track.source === 'local' ? '이 곡에 파일을 다시 연결하세요.' : '인터넷 연결이 필요합니다. 오프라인에서는 저장한 오디오를 들을 수 있습니다.');
  if (mode === 'video' && !canExternal()) playbackMessage('YouTube 재생과 영상 정보 조회에는 외부 서비스 이용 동의가 필요합니다.');
  await loaded;
  if (current !== id) return;
  if (autoplay && mode !== 'unavailable') {
    if (mode === 'video') {
      if (!canExternal() || !player.canShowVideo()) return;
      await player.play();
    }
  }
}
async function refresh({syncModes=true}={}) {
  const iteration = ++revision;
  if (storageReady) {
    const updated = await readState();
    if (iteration !== revision) return;
    state = updated;
  }
  trackMap = new Map(state.tracks.map(t => [t.id,t]));
  if (!['library','favorites','offline','playlists'].includes(view) && !getList()) view = 'library';
  if (current && !getTrack(current)) {
    current = null;
    await player.load(null,'none');
  }
  if (iteration !== revision) return;
  reconcileQueue();
  player.setRepeat(repeatMode());
  renderSidebar();
  renderView();
  hydrateArtwork();
  const t = currentTrack();
  if (syncModes && t) {
    const mode = resolveMode(t,preferred);
    if (mode !== player.kind || (mode === 'audio' && t.fileRev !== player.track?.fileRev)) {
      const playing = player.status === 'playing' && (mode === 'audio' || player.kind === 'audio');
      await selectTrack(t.id,{autoplay:playing,queuePick:true,intent:preferred,reveal:false});
    }
  }
  renderPlayer();
  if (dialog.open && dialogType === 'queue') renderQueue();
}
function openDialog(type,title,id='') {
  dialogType = type;
  dialogId = id;
  if (!dialog.open) {
    dialogReturnFocus = document.activeElement;
    player.hideVideo();
    dialog.showModal();
  }
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren();
  dialogStatus();
  return $('dialog-body');
}
function closeDialog() { if (dialog.open) dialog.close(); }
function field(label,type='text',{name,placeholder='',value='',max=180,required=false,autoFocus=false} = {}) {
  const wrapper = el('label','',label);
  const input = el('input');
  Object.assign(input,{type,name,placeholder,value,maxLength:max,required});
  if (type === 'text' || type === 'url') input.autocomplete = 'off';
  if (autoFocus) input.setAttribute('autofocus','');
  wrapper.append(input);
  return wrapper;
}
function check(label,name,required=false) {
  const wrapper = el('label','checkbox');
  const input = el('input');
  Object.assign(input,{type:'checkbox',name,required});
  wrapper.append(input,document.createTextNode(label));
  return wrapper;
}
function formButton(label) {
  const b = el('button','button primary',label);
  b.type = 'submit';
  return b;
}
function privacyLinks() {
  const links = el('div','permission-links');
  links.append(external('이용 및 개인정보 안내','./privacy.html',''),
    external('YouTube 서비스 약관','https://www.youtube.com/t/terms',''),
    external('Google 개인정보처리방침','https://policies.google.com/privacy',''));
  return links;
}
function openAdd(mode='youtube') {
  const box = openDialog('add','음악 추가');
  const choices = el('div','filters');
  for (const [value,label] of [['youtube','YouTube 링크'],['file','내 파일'],['remote','MP3 링크']]) {
    const tab = action(label,'add-mode',{value,cls:''});
    press(tab,value === mode);
    choices.append(tab);
  }
  box.append(choices);
  if (mode === 'file') {
    box.append(el('p','dialog-note','기기에 있는 오디오를 선택하세요. 여러 곡을 한 번에 가져올 수 있고, 가져온 곡은 인터넷 없이 재생할 수 있습니다. 곡당 50 MB까지 지원합니다.'));
    box.append(action('파일 선택','pick-files',{symbol:'download',cls:'button primary'}));
    return;
  }
  const isVideo = mode === 'youtube';
  const form = el('form');
  form.dataset.form = mode;
  box.append(el('p','dialog-note',isVideo ?
    '영상 주소 하나를 추가합니다. YouTube 영상은 화면에서 온라인으로 재생됩니다. 내 MP3는 곡 메뉴에서 연결할 수 있습니다.' :
    '공개된 직접 MP3 주소를 추가하세요. 다운로드가 허용되고 원본 서버가 CORS를 허용하는 파일은 앱에 저장할 수 있습니다.'));
  form.append(field(isVideo ? 'YouTube 주소' : '직접 MP3 주소','text',{name:'url',required:true,max:2048,placeholder:isVideo ? 'https://youtu.be/…' : 'https://…/track.mp3'}));
  const urlInput = form.elements.url;
  urlInput.inputMode = 'url';
  if (isVideo && !canExternal()) {
    box.append(privacyLinks());
    form.append(check('개인정보 안내와 YouTube 서비스 약관에 동의합니다.','consent',true));
  }
  if (!isVideo) form.append(
    field('곡 제목 (선택)','text',{name:'title',placeholder:'기본값은 파일명'}),
    field('아티스트 (선택)','text',{name:'artist'}),
    check('이 음원을 다운로드할 권한이 있습니다. 지금 오프라인에 저장합니다.','offline')
  );
  form.append(formButton(isVideo ? 'YouTube 곡 추가' : 'MP3 링크 추가'));
  box.append(form);
}
function consentDialog() {
  const box = openDialog('consent','YouTube 연결');
  box.append(el('p','dialog-note','동의하면 영상 제목, 채널과 썸네일을 조회하고 화면에 YouTube 플레이어를 표시합니다. YouTube에 접속 정보가 전달될 수 있습니다.'),privacyLinks());
  const form = el('form');
  form.dataset.form = 'consent';
  form.append(check('개인정보 안내와 YouTube 서비스 약관에 동의합니다.','consent',true),formButton('동의하고 계속'));
  box.append(form);
}
function trackMenu(track) {
  const box = openDialog('track-menu',trackTitle(track),track.id);
  box.append(el('p','',trackArtist(track)+' · '+sourceLabel(track)));
  const menu = el('div','dialog-menu');
  const tools = (label,name,symbol,danger=false) => action(label,name,{id:track.id,symbol,cls:'button'+(danger ? ' danger' : '')});
  menu.append(tools('곡 정보 수정','edit-track','disc'), tools('재생목록에 추가','add-to-list','list'));
  if (track.source !== 'demo') menu.append(tools(track.fileSize ? '저장 파일 교체' : '내 오디오 파일 연결','attach','link'));
  if (track.source === 'remote') {
    if (!track.fileSize) menu.append(tools('MP3 오프라인에 저장','save-remote','download'));
    menu.append(external('원본 주소 열기',track.url));
  }
  if (track.source === 'youtube') {
    menu.append(external('YouTube에서 열기',watchURL(track.videoId)));
    if (canExternal() && connected()) menu.append(tools('YouTube 정보 다시 불러오기','refresh-meta','link'));
  }
  if (hasOffline(track)) menu.append(tools('파일로 내보내기','export-track','download'));
  if (track.fileSize) menu.append(tools('저장한 오디오만 삭제','confirm-file-delete','close',true));
  if (getList()?.trackIds.includes(track.id)) menu.append(tools('이 재생목록에서 제거','remove-from-list','close'));
  menu.append(tools('라이브러리에서 곡 삭제','confirm-track-delete','close',true));
  box.append(menu);
}
function editTrackDialog(track) {
  const box = openDialog('edit-track','곡 정보 수정',track.id);
  const form = el('form');
  form.dataset.form = 'edit-track';
  form.append(field('곡 제목','text',{name:'title',value:track.title || '',placeholder:trackTitle(track),required:track.source!=='youtube',max:180}),
    field('아티스트','text',{name:'artist',value:track.artist || '',placeholder:trackArtist(track)}));
  if (track.source !== 'youtube') form.append(field('커버 이미지 주소 (선택)','url',{name:'art',value:track.art || '',placeholder:'https://…',max:2048}));
  else box.append(el('p','dialog-note','비워 두면 제공되는 YouTube 제목과 채널명이 표시됩니다.'));
  form.append(formButton('저장'));
  box.append(form);
}
function listNameDialog(list = null, withTrack = null) {
  const box = openDialog('list-form',list ? '재생목록 이름 수정' : '새 재생목록',list?.id || '');
  const form = el('form');
  form.dataset.form = list ? 'rename-list' : 'new-list';
  if (withTrack) form.dataset.trackId = withTrack;
  form.append(field('재생목록 이름','text',{name:'name',value:list?.name || '',max:70,required:true,placeholder:'예: 밤에 듣는 음악'}),formButton(list ? '저장' : '만들기'));
  box.append(form);
}
function playlistMenu(list) {
  const box = openDialog('playlist-menu',list.name,list.id);
  const menu = el('div','dialog-menu');
  menu.append(action('이름 수정','rename-list',{id:list.id,symbol:'disc'}),action('라이브러리 곡 추가','list-add-tracks',{id:list.id,symbol:'plus'}),action('재생목록 삭제','confirm-list-delete',{id:list.id,symbol:'close',cls:'button danger'}));
  box.append(menu);
}
function addToList(track) {
  const box = openDialog('add-to-list','재생목록에 추가',track.id);
  box.append(el('p','',trackTitle(track)));
  const menu = el('div','dialog-menu');
  for (const pl of state.playlists) {
    const present = pl.trackIds.includes(track.id);
    const b = action(pl.name+(present ? ' · 추가됨' : ''),'put-in-list',{id:pl.id,value:track.id,symbol:present ? 'check' : 'list'});
    b.disabled = present;
    menu.append(b);
  }
  menu.append(action('새 재생목록 만들기','new-list-with-track',{id:track.id,symbol:'plus'}));
  box.append(menu);
}
function listAddTracks(list) {
  const box = openDialog('list-add-tracks','라이브러리 곡 추가',list.id);
  const available = state.tracks.filter(t => !list.trackIds.includes(t.id));
  if (!available.length) { box.append(el('p','','추가할 곡이 없습니다.')); return; }
  const form = el('form');
  form.dataset.form = 'list-add-tracks';
  for (const t of available) {
    const label = check(trackTitle(t),'track');
    label.querySelector('input').value = t.id;
    form.append(label);
  }
  form.append(formButton('선택한 곡 추가'));
  box.append(form);
}
function renderQueue() {
  const box = $('dialog-body');
  const list = el('div','dialog-queue');
  const start = Math.max(0,queueOrder.indexOf(current));
  const shown = queueOrder.slice(start);
  if (repeatMode() === 'all') shown.push(...queueOrder.slice(0,start));
  for (const id of shown) {
    const t = getTrack(id);
    if (t) list.append(row(t,{queue:true}));
  }
  box.replaceChildren(list.childElementCount ? list : el('p','','곡을 선택하면 여기에 재생 대기열이 표시됩니다.'));
}
function confirmDialog(title,detail,submit,id='') {
  const box = openDialog('confirm',title,id);
  const group = el('div','dialog-actions');
  group.append(action('취소','close-dialog'),action('삭제',submit,{id,cls:'button primary'}));
  box.append(el('p','',detail),group);
}
function remoteDialog(track) {
  const box = openDialog('save-remote','MP3 오프라인에 저장',track.id);
  const form = el('form');
  form.dataset.form = 'save-remote';
  box.append(el('p','dialog-note','다운로드한 파일은 이 앱 안에 저장됩니다. 기기로 사본을 받으려면 곡 메뉴에서 파일로 내보내기를 선택하세요.'));
  form.append(check('이 음원을 다운로드할 권한이 있습니다.','permission',true),formButton('저장'));
  box.append(form,external('원본 주소 열기',track.url,'text-button'));
}
function mp3Settings(track) {
  const box = openDialog('mp3-settings','MP3 변환 서버 연결',track?.id);
  box.append(el('p','dialog-note','운영자가 제공한 변환 서버 주소와 접속 키를 입력하세요. 접속 키는 이 탭에서만 기억합니다.'));
  const form = el('form');
  form.dataset.form = 'mp3-settings';
  form.append(
    field('서버 주소','url',{name:'server',value:state.settings.mp3Server || '',placeholder:'https://…',max:2048}),
    field('접속 키','password',{name:'key',value:mp3Key(state.settings.mp3Server || location.origin),max:256}),
    formButton('연결 정보 저장')
  );
  box.append(form);
}
function youtubeDownloadDialog(track) {
  const box = openDialog('youtube-download','음원 다운로드',track.id);
  box.append(el('p','',trackTitle(track)));
  if (!state.settings.mp3Server && location.hostname.endsWith('.github.io')) {
    box.append(el('p','dialog-note','MP3를 만들려면 변환 서버를 먼저 연결하세요.'),
      action('변환 서버 연결','mp3-settings',{id:track.id,cls:'button primary'}));
    return;
  }
  const form = el('form');
  form.dataset.form = 'youtube-download';
  const quality = el('fieldset','mp3-quality');
  quality.append(el('legend','','MP3 음질'));
  for (const value of ['128','192']) {
    const input = el('input');
    Object.assign(input,{type:'radio',name:'quality',value,checked:value === '192',required:true});
    const label = el('label');
    label.append(input,document.createTextNode(value+' kbps'));
    quality.append(label);
  }
  form.append(quality,el('p','dialog-note',track.fileSize ?
    '다운로드가 끝나면 이 곡의 저장 음원을 교체합니다.' :
    '다운로드가 끝나면 이 곡이 저장된 음악에 추가됩니다.'));
  const buttons = el('div','dialog-actions');
  buttons.append(formButton('다운로드하고 추가'),action('서버 설정','mp3-settings',{id:track.id}));
  form.append(buttons);
  box.append(form);
}
const mp3Stages = {
  analyzing:['영상 확인 중','search'],
  downloading:['음원 받는 중','download'],
  converting:['MP3 변환 중','disc'],
  receiving:['파일 받는 중','download'],
  saving:['앱에 저장 중','library']
};
function mp3Progress(form,quality) {
  const view = el('div','mp3-progress');
  const heading = el('div','mp3-progress-heading');
  const emblem = el('span','mp3-progress-icon');
  const label = el('p','mp3-progress-label');
  label.setAttribute('role','status');
  const details = el('div','mp3-progress-details');
  details.append(label,el('small','','MP3 · '+quality+' kbps'));
  heading.append(emblem,details);
  const meter = el('div','mp3-meter');
  meter.setAttribute('role','progressbar');
  const fill = el('div','mp3-meter-fill');
  meter.append(fill);
  const stats = el('p','mp3-progress-stats');
  stats.setAttribute('aria-hidden','true');
  const cancel = action('취소','close-dialog');
  const footer = el('div','mp3-progress-footer');
  footer.append(stats,cancel);
  view.append(heading,meter,footer);
  form.after(view);
  show(form,false);
  cancel.focus();
  return {
    update({stage,percent,bytes,total,speed}) {
      if (!Object.hasOwn(mp3Stages,stage)) return;
      if (view.dataset.stage !== stage) {
        view.dataset.stage = stage;
        const [message,symbol] = mp3Stages[stage];
        emblem.replaceChildren(icon(symbol));
        label.textContent = message;
        meter.setAttribute('aria-label',message);
      }
      const measured = Number.isFinite(percent) ? percent : total > 0 && Number.isFinite(bytes) ? bytes*100/total : null;
      const value = measured === null ? null : Math.min(100,Math.max(0,Math.floor(measured)));
      meter.toggleAttribute('data-determinate',value !== null);
      if (value === null) {
        meter.removeAttribute('aria-valuenow');
        fill.style.removeProperty('width');
      } else {
        meter.setAttribute('aria-valuenow',value);
        fill.style.width = value+'%';
      }
      const amount = value !== null ? value+'%' : bytes > 0 ? sizeText(bytes) : '';
      stats.textContent = [amount,speed > 0 ? sizeText(speed)+'/s' : ''].filter(Boolean).join(' · ');
      cancel.disabled = stage === 'saving';
    },
    remove() { view.remove(); show(form,true); }
  };
}
async function settingsDialog() {
  const box = openDialog('settings','설정 및 설치');
  const intro = el('p','',storageReady ? '라이브러리와 오디오 파일은 이 브라우저에 저장됩니다.' : storageFailure || '현재 임시로 사용할 수 있습니다.');
  box.append(intro);
  function group(title,desc,...buttons) {
    const group = el('section','setting-group');
    group.append(el('h3','',title),el('p','',desc));
    if (buttons.length) {
      const actions = el('div','dialog-actions');
      actions.append(...buttons);
      group.append(actions);
    }
    box.append(group);
    return group;
  }
  group('홈 화면 설치',standalone() ? '독립 실행 모드로 사용 중입니다.' : '홈 화면에서 Still Music을 바로 열 수 있습니다.',
    ...(standalone() ? [] : [action('설치 방법','install',{symbol:'download'})]));
  const storageGroup = group('오프라인 및 저장 공간',
    '앱에 저장된 오디오 '+sizeText(state.tracks.reduce((sum,t) => sum+(t.fileSize || 0),0))+
    '. 브라우저 데이터 삭제 또는 공간 부족으로 파일이 지워질 수 있습니다.',
    ...(navigator.storage?.persist ? [action('저장소 보호 요청','persist')] : []));
  const summary = el('p','',swRegistration?.active ? '오프라인 앱 파일 준비됨' : '오프라인 앱 파일 준비 중 또는 설치할 수 없는 환경입니다.');
  storageGroup.append(summary);
  if (navigator.storage?.estimate) navigator.storage.estimate().then(est => {
    if (Number.isFinite(est.usage) && Number.isFinite(est.quota)) summary.textContent += ' · 사이트 사용량 약 '+sizeText(est.usage)+' / '+sizeText(est.quota);
  }).catch(() => {});
  if (navigator.storage?.persisted) navigator.storage.persisted().then(value => {
    if (value) summary.textContent += ' · 저장소 보호 사용 중';
  }).catch(() => {});
  if (swRegistration?.waiting) storageGroup.append(action('앱 업데이트 적용','update-app',{symbol:'download'}));
  group('라이브러리 백업','곡 정보와 재생목록을 JSON으로 옮깁니다. 오디오 파일은 곡 메뉴에서 별도로 내보낼 수 있습니다.',
    action('목록 내보내기','backup'),action('목록 가져오기','restore'));
  group('YouTube 및 개인정보',canExternal() ? '동의됨. 온라인에서 공식 영상 플레이어와 영상 정보를 사용할 수 있습니다.' : 'YouTube 연결이 꺼져 있습니다. 일반 오디오는 계속 사용할 수 있습니다.',
    action(canExternal() ? 'YouTube 연결 해제' : 'YouTube 연결',canExternal() ? 'revoke-youtube' : 'connect-youtube'));
  group('MP3 변환 서버',state.settings.mp3Server || 'YouTube 음원 다운로드에 사용할 서버를 설정합니다.',
    action('서버 설정','mp3-settings'));
  group('기기 데이터 관리','곡, 저장한 파일과 재생목록을 이 기기에서 삭제할 수 있습니다.',action('이 기기의 음악 데이터 삭제','confirm-reset'));
  box.append(privacyLinks());
}
function installDialog() {
  const box = openDialog('install','Still Music 설치');
  const list = el('div','setting-group');
  for (const [title,desc] of [
    ['iPhone · iPad','Safari에서 공유 → 홈 화면에 추가를 선택합니다. “웹 앱으로 열기” 옵션이 나오면 켠 뒤 추가합니다.'],
    ['Android','Chrome 메뉴에서 앱 설치 또는 홈 화면에 추가를 선택합니다.'],
    ['PC','Chrome이나 Edge 주소창의 설치 아이콘 또는 브라우저 메뉴의 앱 설치를 사용합니다.']
  ]) {
    list.append(el('h3','',title),el('p','',desc));
    list.lastChild.style.marginBottom = '14px';
  }
  box.append(el('p','','첫 실행은 HTTPS 주소에서 온라인으로 열어 주세요.'),list);
}

async function updateMeta(track,force=false) {
  if (!track?.videoId || !connected() || !canExternal() || metadataPending.has(track.id)) return;
  if (!force && track.meta && Date.now()-track.meta.fetched < 7*86400000) return;
  metadataPending.add(track.id);
  try {
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.search = new URLSearchParams({url:watchURL(track.videoId),format:'json'});
    const response = await fetch(endpoint,{credentials:'omit',referrerPolicy:'strict-origin-when-cross-origin',signal:AbortSignal.timeout(6500)});
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (!canExternal()) return;
    const art = webURL(result.thumbnail_url);
    const meta = {title:clean(result.title),author:clean(result.author_name),thumbnail:art?.hostname === 'i.ytimg.com' ? art.href : undefined,fetched:Date.now()};
    await change(['tracks','settings'],async store => {
      const [live,consent] = await Promise.all([store.get('tracks',track.id),store.get('settings','youtubeConsent')]);
      if (live?.videoId === track.videoId && consent?.value) store.put('tracks',{...live,meta});
    });
    await refresh();
    if (force) toast('YouTube 영상 정보를 업데이트했습니다.');
  } catch {
    if (force) toast('YouTube 정보를 가져오지 못했습니다. 곡 메뉴에서 제목과 아티스트를 수정할 수 있습니다.');
  } finally { metadataPending.delete(track.id); }
}
async function refreshYouTubeData() {
  if (!storageReady || !canExternal()) return;
  const expired = state.tracks.filter(t => t.meta && !readMeta(t).fetched);
  if (expired.length) {
    await change(['tracks'],async store => {
      for (const t of expired) {
        const live = await store.get('tracks',t.id);
        if (live?.meta && !readMeta(live).fetched) {
          const {meta,...rest} = live;
          store.put('tracks',rest);
        }
      }
    });
    await refresh();
  }
  const videos = state.tracks.filter(t => t.videoId && (!t.meta || Date.now()-t.meta.fetched >= 7*86400000));
  if (connected()) {
    for (let index=0;index<videos.length;index+=3) {
      await Promise.all(videos.slice(index,index+3).map(t => updateMeta(t)));
    }
  }
}
async function importFiles(files,target='') {
  if (!files.length) return;
  if (saveBusy) throw new Error('다른 파일을 처리하고 있습니다.');
  saveBusy = true;
  const errors = [];
  let added = 0;
  try {
    closeDialog();
    if (!target) navigate('library');
    for (const [index,file] of files.entries()) {
      toast('오디오 파일 저장 중 · '+(index+1)+' / '+files.length,true);
      let saved;
      try {
        validateFile(file);
        const id = target || uid();
        const newTrack = target ? null : {
          id,source:'local',title:clean(file.name.replace(/\.[^.]+$/,'')) || '내 오디오',
          artist:'내 파일',liked:false,addedAt:Date.now()
        };
        saved = await saveFile(id,file,{},newTrack);
      } catch(error) {
        errors.push(clean(file.name,70)+' · '+errorText(error));
        continue;
      }
      added++;
      await refresh();
      fileTagQueue = fileTagQueue.then(async () => {
        const record = await getFile(saved.id);
        if (record?.blob && await updateFileTags(saved,await tagsFrom(record.blob),!target)) await refresh();
      }).catch(() => {});
    }
    if (added && target) toast('오디오 파일을 연결했습니다.');
    else if (added) toast(added+'곡을 가져왔습니다.'+(errors.length ? ' '+errors.length+'개 실패. '+errors[0] : ''));
    else toast((errors.length > 1 ? errors.length+'개 실패. ' : '')+errors[0]);
  } finally { saveBusy = false; }
}
async function saveYouTubeAudio(track,quality,form) {
  if (!track || track.source !== 'youtube') throw new Error('라이브러리에서 YouTube 곡을 찾을 수 없습니다.');
  if (!connected()) throw new Error('음원을 다운로드하려면 인터넷에 연결하세요.');
  if (saveBusy) throw new Error('다른 파일을 처리하고 있습니다.');
  const endpoint = state.settings.mp3Server ? new URL('/api/youtube-mp3',state.settings.mp3Server) : new URL('./api/youtube-mp3',location.href);
  const controller = new AbortController();
  mp3Request = controller;
  const active = () => dialog.open && form.isConnected;
  const timer = setTimeout(() => controller.abort('timeout'),205000);
  const progress = mp3Progress(form,quality);
  saveBusy = true;
  try {
    progress.update({stage:'analyzing'});
    const file = await fetchYouTubeMP3(endpoint,mp3Key(endpoint.origin),track,quality,trackTitle(track),controller.signal,event => {
      if (active()) progress.update(event);
    });
    clearTimeout(timer);
    if (controller.signal.aborted) return;
    if (active()) progress.update({stage:'saving'});
    await saveFile(track.id,file,{},null);
    await refresh();
    if (!active()) { toast('저장된 음악에 추가했습니다.'); return; }
    const box = openDialog('youtube-download','다운로드 완료',track.id);
    const actions = el('div','dialog-actions');
    const save = el('button','button primary','기기에 파일 저장');
    save.type = 'button';
    save.prepend(icon('download'));
    save.addEventListener('click',() => download(file,file.name));
    actions.append(save,action('저장한 오디오로 듣기','play-downloaded',{id:track.id,symbol:'play'}));
    const complete = el('div','mp3-complete');
    const emblem = el('span','mp3-progress-icon');
    emblem.append(icon('check'));
    const details = el('div','mp3-progress-details');
    details.append(el('p','mp3-progress-label',trackTitle(track)),
      el('small','','MP3 · '+quality+' kbps · '+sizeText(file.size)));
    complete.append(emblem,details);
    box.append(complete,el('p','','저장된 음악에 추가했습니다.'),actions);
    save.focus();
  } catch(error) {
    if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
    const message = controller.signal.aborted ? '다운로드 시간이 초과되었습니다. 다시 시도하세요.' : errorText(error);
    if (active()) dialogStatus(message);
    else toast(message);
  } finally {
    clearTimeout(timer);
    progress.remove();
    mp3Request = null;
    saveBusy = false;
  }
}
async function saveRemote(track, newTrack=null) {
  if (!connected()) throw new Error('MP3 파일을 받으려면 인터넷에 연결하세요.');
  if (saveBusy) throw new Error('다른 파일을 처리하고 있습니다.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),45000);
  saveBusy = true;
  try {
    dialogStatus('MP3 파일 다운로드 중…');
    const file = await fetchMP3(track.url,controller.signal);
    const tags = await tagsFrom(file).catch(() => ({}));
    await saveFile(track.id,file,tags,newTrack && {...newTrack,title:newTrack.title || tags.title || mediaName(track.url),artist:newTrack.artist || tags.artist || ''});
  } finally {
    clearTimeout(timer);
    saveBusy = false;
  }
}
function navigate(next) {
  view = next;
  filter = 'all';
  editingOrder = false;
  query = '';
  $('search').value = '';
  renderSidebar();
  renderView();
  window.scrollTo(0,0);
}
async function updateSetting(key,value) {
  if (storageReady) await setting(key,value);
  state.settings[key] = value;
}
async function updateVolume(save = false) {
  const input = $('volume');
  const volume = Number(input.value)/100;
  audio.volume = volume;
  input.style.setProperty('--progress',input.value+'%');
  press($('mute'),audio.muted || volume === 0);
  setIcon($('mute'),audio.muted || volume === 0 ? 'muted' : 'volume');
  if (save) await updateSetting('volume',volume);
}
async function toggleAudio() {
  const t = currentTrack();
  if (!t) return;
  if (player.status === 'playing') { player.pause(); return; }
  if (t.source === 'youtube' && player.kind === 'video') {
    if (!canExternal()) { consentDialog(); return; }
    showPlayer();
    if (!player.canShowVideo()) { playbackMessage('공식 플레이어가 화면에서 보일 때 재생할 수 있습니다.'); return; }
  }
  if (player.kind === 'unavailable') {
    if (t.source === 'local') { fileTarget = t.id; $('attach-file').click(); }
    else toast('재생하려면 인터넷에 연결하거나 저장된 곡을 선택하세요.');
    return;
  }
  await player.play();
}
async function putInList(listId,ids) {
  await editList(listId,async (pl,store) => {
    const existing = await Promise.all(ids.map(id => store.get('tracks',id)));
    return {...pl,trackIds:[...new Set([...pl.trackIds,...ids.filter((id,i) => existing[i])])]};
  });
}
async function moveTrack(listId,id,offset,target) {
  await editList(listId,list => {
    const ids = [...list.trackIds];
    const before = ids.indexOf(id);
    const after = target ? ids.indexOf(target) : before+offset;
    if (before < 0 || after < 0 || after >= ids.length || before === after) return null;
    ids.splice(before,1);
    ids.splice(after,0,id);
    return {...list,trackIds:ids};
  });
  await refresh();
}
async function exportTrack(track) {
  if (track.source === 'demo') {
    const a = external('파일 받기','./assets/'+track.asset+'.mp3');
    a.download = trackTitle(track)+'.mp3';
    a.removeAttribute('target');
    document.body.append(a);
    a.click();
    a.remove();
    return;
  }
  const file = await getFile(track.id);
  if (!file) throw new Error('내보낼 저장 파일이 없습니다.');
  download(file.blob,file.name || trackTitle(track)+'.mp3');
}
async function perform(name, button) {
  const {id,value} = button.dataset;
  const track = getTrack(id), list = getList(id);
  if (['add','new-playlist','backup','restore','connect-youtube','confirm-reset','mp3-settings','youtube-download'].includes(name) && !storageReady) {
    toast(storageFailure || '저장 공간을 준비하고 있습니다.');
    return;
  }
  switch (name) {
    case 'add': openAdd(); return;
    case 'add-mode': openAdd(value); return;
    case 'pick-files':
      if (saveBusy) throw new Error('다른 파일을 처리하고 있습니다.');
      $('files').click();
      return;
    case 'close-dialog': closeDialog(); return;
    case 'youtube-download':
      if (currentTrack()?.source === 'youtube') youtubeDownloadDialog(currentTrack());
      return;
    case 'mp3-settings': mp3Settings(track); return;
    case 'play-downloaded':
      if (track?.fileSize) {
        closeDialog();
        await selectTrack(id,{queuePick:true,intent:'audio',autoplay:true});
      }
      return;
    case 'settings': await settingsDialog(); return;
    case 'install':
      if (!installEvent) { installDialog(); return; }
      {
        const request = installEvent;
        installEvent = null;
        await request.prompt();
        const choice = await request.userChoice;
        if (choice.outcome !== 'accepted') installDialog();
      }
      return;
    case 'update-app': swRegistration?.waiting?.postMessage('activate-update'); return;
    case 'persist': {
      const result = await navigator.storage.persist();
      dialogStatus(result ? '브라우저가 저장소 보호를 허용했습니다.' : '이 브라우저는 이 사이트의 저장소 보호를 허용하지 않았습니다.');
      return;
    }
    case 'connect-youtube': fileIntent = null; consentDialog(); return;
    case 'revoke-youtube':
      player.hideVideo();
      await change(['tracks','settings'],async store => {
        for (const item of await store.all('tracks')) {
          if (item.meta) {
            const {meta,...rest} = item;
            store.put('tracks',rest);
          }
        }
        store.put('settings',{id:'youtubeConsent',value:false});
      });
      await refresh();
      await settingsDialog();
      toast('YouTube 연결을 해제했습니다.');
      return;
    case 'confirm-reset':
      confirmDialog('이 기기의 음악 데이터 삭제','가져온 오디오 파일, 곡 정보, 즐겨찾기와 재생목록이 삭제됩니다. 필요하면 먼저 내보내세요. YouTube 계정에는 영향을 주지 않습니다.','reset');
      return;
    case 'reset':
      await change(['tracks','files','art','playlists','settings'],store => {
        for (const table of ['tracks','files','art','playlists','settings']) store.clear(table);
        store.put('settings',{id:'initialized',value:true});
      });
      try { localStorage.removeItem('still-v1'); } catch {}
      mp3Access = null;
      try { sessionStorage.removeItem(mp3KeyId); } catch {}
      await player.load(null,'none');
      current = null;
      queueBase = queueOrder = [];
      queueListId = null;
      closeDialog();
      navigate('library');
      await refresh();
      toast('이 기기의 음악 데이터를 삭제했습니다.');
      return;
    case 'backup':
      download(new Blob([JSON.stringify(backupData(state),null,2)],{type:'application/json'}),'Still-Music-backup.json');
      return;
    case 'restore': $('restore-file').click(); return;
    case 'open-player': showPlayer(); return;
    case 'close-player': expandPlayer(false); document.querySelector('.mini-track').focus({preventScroll:true}); return;
    case 'queue': openDialog('queue','재생 대기열'); renderQueue(); return;
    case 'play-collection': {
      const ids = demos.map(t => t.id).filter(getTrack);
      await selectTrack(ids[0],{ids,autoplay:true});
      return;
    }
    case 'select': {
      const local = track?.fileSize && (view === 'offline' || filter === 'files' || !connected() || !canExternal());
      await selectTrack(id,{autoplay:track?.source !== 'youtube' || Boolean(local),intent:local ? 'audio' : null});
      return;
    }
    case 'queue-track': {
      closeDialog();
      const local = track?.fileSize && (queueOffline || !connected() || !canExternal());
      await selectTrack(id,{queuePick:true,autoplay:track?.source !== 'youtube' || Boolean(local),intent:local ? 'audio' : null});
      return;
    }
    case 'toggle-mini':
      if (player.kind === 'video' && player.status !== 'playing') showPlayer();
      fileIntent = 'play';
      await toggleAudio();
      return;
    case 'toggle':
      fileIntent = 'play';
      await toggleAudio();
      return;
    case 'previous': await step(-1); return;
    case 'next': await step(1); return;
    case 'switch-source':
      if (currentTrack()?.fileSize) {
        const kind = player.kind === 'audio' ? 'video' : 'audio';
        if (kind === 'video' && !canExternal()) { fileIntent = 'video'; consentDialog(); return; }
        await selectTrack(current,{autoplay:true,intent:kind,queuePick:true});
      }
      return;
    case 'repeat': {
      const mode = {off:'all',all:'one',one:'off'}[repeatMode()];
      await updateSetting('repeat',mode);
      player.setRepeat(mode);
      renderPlayer();
      toast({off:'반복을 껐습니다.',all:'대기열을 반복합니다.',one:'현재 곡을 반복합니다.'}[mode]);
      return;
    }
    case 'shuffle':
      await updateSetting('shuffle',!isShuffle());
      buildQueue(queueBase,current,queueListId);
      renderPlayer();
      toast(isShuffle() ? '셔플을 켰습니다.' : '셔플을 껐습니다.');
      return;
    case 'mute':
      audio.muted = !audio.muted;
      await updateVolume();
      await updateSetting('muted',audio.muted);
      return;
    case 'filter':
      filter = value;
      renderView();
      $('filters').querySelector('[data-value="'+value+'"]')?.focus({preventScroll:true});
      return;
    case 'like':
    case 'like-current': {
      const target = name === 'like' ? track : currentTrack();
      if (target && storageReady) {
        await editTrack(target.id,t => ({...t,liked:!t.liked}));
        await refresh();
        if (name === 'like') [...$('track-list').querySelectorAll('[data-action="like"]')].find(b => b.dataset.id === id)?.focus({preventScroll:true});
      }
      return;
    }
    case 'track-menu': if (track) trackMenu(track); return;
    case 'current-menu': if (currentTrack()) trackMenu(currentTrack()); return;
    case 'edit-track': if (track) editTrackDialog(track); return;
    case 'refresh-meta': closeDialog(); await updateMeta(track,true); return;
    case 'attach':
      if (saveBusy) throw new Error('다른 파일을 처리하고 있습니다.');
      if (track) { fileTarget = track.id; $('attach-file').click(); }
      return;
    case 'save-remote': if (track) remoteDialog(track); return;
    case 'export-track': if (track) await exportTrack(track); return;
    case 'confirm-file-delete':
      if (track) confirmDialog('저장한 오디오 삭제','이 기기에 저장한 오디오 사본을 삭제합니다. 곡 정보는 라이브러리에 남습니다.','delete-file',id);
      return;
    case 'confirm-track-delete':
      if (track) confirmDialog('라이브러리에서 곡 삭제','이 곡을 라이브러리와 모든 재생목록에서 제거합니다. 앱에 저장한 오디오 사본도 삭제됩니다.','delete-track',id);
      return;
    case 'delete-file': await removeFile(id); closeDialog(); await refresh(); toast('저장한 오디오를 삭제했습니다.'); return;
    case 'delete-track': await removeTrack(id); closeDialog(); await refresh(); toast('곡을 삭제했습니다.'); return;
    case 'new-playlist': listNameDialog(); return;
    case 'new-list-with-track': listNameDialog(null,id); return;
    case 'open-playlist': navigate(id); return;
    case 'playlist-menu': if (list) playlistMenu(list); return;
    case 'rename-list': if (list) listNameDialog(list); return;
    case 'list-add-tracks': if (list) listAddTracks(list); return;
    case 'add-to-list': if (track) addToList(track); return;
    case 'put-in-list': await putInList(id,[value]); closeDialog(); await refresh(); toast('재생목록에 추가했습니다.'); return;
    case 'confirm-list-delete':
      if (list) confirmDialog('재생목록 삭제','이 재생목록을 삭제합니다. 라이브러리의 곡은 계속 들을 수 있습니다.','delete-list',id);
      return;
    case 'delete-list':
      await change(['playlists'],store => store.delete('playlists',id));
      closeDialog();
      if (view === id) navigate(narrow.matches ? 'playlists' : 'library');
      await refresh();
      toast('재생목록을 삭제했습니다.');
      return;
    case 'reorder-toggle':
      editingOrder = !editingOrder;
      if (editingOrder) { query = ''; $('search').value = ''; }
      renderView();
      $('view-actions').querySelector('[data-action="reorder-toggle"]')?.focus({preventScroll:true});
      return;
    case 'move-track': {
      await moveTrack(view,id,Number(value));
      const moveButtons = [...$('track-list').querySelectorAll('[data-action="move-track"]')].filter(b => b.dataset.id === id && !b.disabled);
      (moveButtons.find(b => b.dataset.value === value) || moveButtons[0])?.focus({preventScroll:true});
      return;
    }
    case 'remove-from-list':
      if (getList()) {
        await editList(view,pl => ({...pl,trackIds:pl.trackIds.filter(t => t !== id)}));
        closeDialog();
        await refresh();
        toast('재생목록에서 제거했습니다.');
      }
      return;
  }
}
async function submit(form,id) {
  const data = new FormData(form);
  const type = form.dataset.form;
  if (!storageReady) throw new Error(storageFailure || '저장 공간을 준비하고 있습니다.');
  switch (type) {
    case 'mp3-settings': {
      const raw = String(data.get('server')).trim();
      const server = webURL(raw);
      if ((raw && (!server || server.pathname !== '/' || server.search || server.hash)) ||
          (!raw && location.hostname.endsWith('.github.io'))) {
        throw new Error('경로 없이 변환 서버의 HTTPS 주소를 입력하세요.');
      }
      const key = String(data.get('key')).trim();
      await setting('mp3Server',server?.origin || '');
      mp3Access = {origin:server?.origin || location.origin,key};
      try { sessionStorage.setItem(mp3KeyId,JSON.stringify(mp3Access)); } catch {}
      await refresh();
      if (!form.isConnected || !dialog.open) return;
      const track = getTrack(id);
      if (track?.source === 'youtube') youtubeDownloadDialog(track);
      else {
        await settingsDialog();
        dialogStatus('변환 서버 설정을 저장했습니다.');
      }
      return;
    }
    case 'youtube-download':
      await saveYouTubeAudio(getTrack(id),String(data.get('quality')),form);
      return;
    case 'youtube': {
      const {videoId} = inputLink(String(data.get('url')));
      if (!videoId) throw new Error('재생목록 대신 YouTube 동영상 주소 하나를 입력하세요.');
      const consent = canExternal() || data.has('consent');
      if (!consent) throw new Error('YouTube 연결에 동의해 주세요.');
      const track = {id:uid(),source:'youtube',videoId,title:'',artist:'',liked:false,addedAt:Date.now()};
      const result = await change(['tracks','settings'],async store => {
        const duplicate = (await store.all('tracks')).find(t => t.videoId === videoId);
        if (duplicate) return duplicate;
        store.put('tracks',track);
        store.put('settings',{id:'youtubeConsent',value:true});
        return null;
      });
      if (result) {
        dialogStatus('이미 라이브러리에 있는 영상입니다.');
        return;
      }
      closeDialog();
      navigate('library');
      await refresh();
      toast('YouTube 곡을 추가했습니다.');
      await updateMeta(track);
      return;
    }
    case 'remote': {
      const parsed = inputLink(String(data.get('url')));
      if (!parsed.url || parsed.youtube) throw new Error('HTTPS 직접 MP3 주소를 입력하세요.');
      parsed.url.hash = '';
      const url = parsed.url.href;
      const offline = data.has('offline');
      const track = {id:uid(),source:'remote',url,title:clean(data.get('title')),artist:clean(data.get('artist')),liked:false,addedAt:Date.now()};
      let duplicate = state.tracks.find(t => t.url === url);
      if (offline) {
        if (duplicate?.fileSize) throw new Error('라이브러리에 이미 오프라인으로 저장된 곡입니다.');
        try {
          await saveRemote(duplicate || track,duplicate ? null : track);
        } catch(error) {
          form.querySelector('.download-source')?.remove();
          form.append(external('원본 주소 열기',url,'text-button download-source'));
          throw error;
        }
      } else {
        track.title ||= mediaName(url);
        duplicate = await change(['tracks'],async store => {
          const existing = (await store.all('tracks')).find(t => t.url === url);
          if (!existing) store.put('tracks',track);
          return existing;
        });
        if (duplicate) throw new Error('이미 라이브러리에 있는 MP3 주소입니다.');
      }
      closeDialog();
      navigate('library');
      await refresh();
      toast(offline ? 'MP3를 오프라인에 저장했습니다.' : 'MP3 링크를 추가했습니다.');
      return;
    }
    case 'save-remote': {
      const track = getTrack(id);
      if (!track || !data.has('permission')) throw new Error('다운로드 권한을 확인해 주세요.');
      await saveRemote(track);
      closeDialog();
      await refresh();
      toast('MP3를 오프라인에 저장했습니다.');
      return;
    }
    case 'edit-track': {
      const title = clean(data.get('title')),artist = clean(data.get('artist')),raw = String(data.get('art') || '').trim();
      const art = webURL(raw);
      if (getTrack(id)?.source !== 'youtube' && !title) throw new Error('곡 제목을 입력하세요.');
      if (raw && !art) throw new Error('HTTPS 이미지 주소를 입력하세요.');
      await editTrack(id,track => ({...track,title,artist,art:art?.href}));
      closeDialog();
      await refresh();
      toast('곡 정보를 저장했습니다.');
      return;
    }
    case 'new-list': {
      const name = clean(data.get('name'),70);
      if (!name) throw new Error('재생목록 이름을 입력해 주세요.');
      const listId = uid();
      await change(['playlists','tracks'],async store => {
        const track = form.dataset.trackId && await store.get('tracks',form.dataset.trackId);
        store.put('playlists',{id:listId,name,trackIds:track ? [track.id] : [],addedAt:Date.now()});
      });
      closeDialog();
      await refresh();
      navigate(listId);
      toast('재생목록을 만들었습니다.');
      return;
    }
    case 'rename-list': {
      const name = clean(data.get('name'),70);
      if (!name) throw new Error('재생목록 이름을 입력해 주세요.');
      await editList(id,pl => ({...pl,name}));
      closeDialog();
      await refresh();
      toast('재생목록 이름을 저장했습니다.');
      return;
    }
    case 'list-add-tracks': {
      const ids = data.getAll('track');
      if (!ids.length) throw new Error('추가할 곡을 선택하세요.');
      await putInList(id,ids);
      closeDialog();
      await refresh();
      toast('선택한 곡을 추가했습니다.');
      return;
    }
    case 'consent':
      if (!data.has('consent')) return;
      await change(['settings'],store => store.put('settings',{id:'youtubeConsent',value:true}));
      closeDialog();
      await refresh();
      if (fileIntent === 'video' && current) await selectTrack(current,{queuePick:true,intent:'video',autoplay:true});
      else if (fileIntent === 'play' && currentTrack()?.source === 'youtube') await toggleAudio();
      fileIntent = null;
      refreshYouTubeData().catch(report);
      return;
  }
}

document.addEventListener('click',event => {
  const btn = event.target.closest('button[data-action],button[data-nav]');
  if (!btn || btn.disabled) return;
  if (btn.dataset.nav) { navigate(btn.dataset.nav); return; }
  perform(btn.dataset.action,btn).catch(report);
});
dialog.addEventListener('submit',event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  button.disabled = true;
  dialogStatus();
  submit(form,dialogId).catch(report).finally(() => { button.disabled = false; });
});
dialog.addEventListener('close',() => {
  if (dialog.open) return;
  mp3Request?.abort();
  dialogType = '';
  dialogId = '';
  if (!dialogReturnFocus?.isConnected) $('search').focus({preventScroll:true});
});
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && expanded && narrow.matches && !dialog.open) {
    expandPlayer(false);
    document.querySelector('.mini-track').focus({preventScroll:true});
  }
});
$('search').addEventListener('input',event => {
  if (view === 'playlists') { view = 'library'; renderSidebar(); }
  query = event.target.value.trim();
  if (query && editingOrder) editingOrder = false;
  renderView();
});
$('files').addEventListener('change',event => {
  const input = event.target;
  importFiles([...input.files]).catch(report).finally(() => { input.value = ''; });
});
$('attach-file').addEventListener('change',event => {
  const input = event.target, target = fileTarget;
  fileTarget = null;
  if (target) importFiles([...input.files],target).catch(report).finally(() => { input.value = ''; });
});
$('restore-file').addEventListener('change',async event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 4*1024*1024) throw new Error('JSON 백업은 4 MB까지 읽을 수 있습니다.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('올바른 JSON 백업을 선택하세요.'); }
    const result = await restoreData(data);
    await refresh();
    closeDialog();
    toast('곡 '+result.added+'개와 재생목록 '+result.created+'개를 가져왔습니다.');
    refreshYouTubeData().catch(report);
  } catch(error) { report(error); }
});
$('seek').addEventListener('pointerdown',() => { seekDragging = true; });
for (const event of ['pointerup','pointercancel','change','blur']) $('seek').addEventListener(event,() => { seekDragging = false; });
$('seek').addEventListener('input',event => player.seek(player.time.duration*Number(event.target.value)/1000));
$('volume').addEventListener('input',() => updateVolume().catch(report));
$('volume').addEventListener('change',() => updateVolume(true).catch(report));
$('track-list').addEventListener('dragstart',event => {
  const row = event.target.closest('.reorder-mode');
  if (!row) return;
  drag = row.dataset.trackId;
  event.dataTransfer.setData('text/plain',drag);
  event.dataTransfer.effectAllowed = 'move';
});
$('track-list').addEventListener('dragover',event => {
  const row = event.target.closest('.reorder-mode');
  if (drag && row && row.dataset.trackId !== drag) {
    event.preventDefault();
    $('track-list').querySelector('.drag-target')?.classList.remove('drag-target');
    row.classList.add('drag-target');
  }
});
$('track-list').addEventListener('drop',event => {
  const row = event.target.closest('.reorder-mode');
  if (!drag || !row) return;
  event.preventDefault();
  const id = drag;
  drag = null;
  row.classList.remove('drag-target');
  moveTrack(view,id,0,row.dataset.trackId).catch(report);
});
$('track-list').addEventListener('dragend',() => {
  drag = null;
  $('track-list').querySelector('.drag-target')?.classList.remove('drag-target');
});
narrow.addEventListener('change',() => {
  expandPlayer(expanded && narrow.matches);
  if (narrow.matches && !expanded) player.hideVideo();
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) player.hideVideo();
  else refreshYouTubeData().catch(report);
});
window.addEventListener('pagehide',() => player.hideVideo());
for (const event of ['online','offline']) window.addEventListener(event,async () => {
  try {
    const previousKind = player.kind, previousStatus = player.status;
    const t = currentTrack();
    if (t && !connected() && previousKind === 'video') {
      await selectTrack(t.id,{queuePick:true,reveal:false,intent:'audio',autoplay:previousStatus==='playing' && hasOffline(t)});
    } else await refresh();
    if (connected()) refreshYouTubeData().catch(report);
  } catch(error) { report(error); }
});
externalChanges(() => refresh().catch(report));
window.addEventListener('beforeinstallprompt',event => { event.preventDefault(); installEvent = event; });
window.addEventListener('appinstalled',() => {
  installEvent = null;
  if (dialogType === 'install' || dialogType === 'settings') closeDialog();
  toast('Still Music을 설치했습니다.');
});
async function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  let controlled = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange',() => {
    if (controlled) location.reload();
    controlled = true;
  });
  try {
    swRegistration = await navigator.serviceWorker.register('./sw.js',{scope:'./'});
    const announce = () => { if (controlled && swRegistration.waiting) toast('새 버전이 있습니다. 설정에서 앱 업데이트를 적용할 수 있습니다.'); };
    announce();
    swRegistration.addEventListener('updatefound',() => swRegistration.installing?.addEventListener('statechange',announce));
  } catch {
    toast('오프라인 앱 파일을 준비하지 못했습니다. 온라인에서 새로고침하세요.');
  }
}
async function initialize() {
  try {
    await openDatabase(() => toast('다른 창에서 저장소를 사용 중입니다. Still Music 창을 닫고 이 페이지를 다시 열어 주세요.'));
    storageReady = true;
  } catch(error) {
    storageFailure = errorText(error);
    state = {tracks:demos,playlists:[],settings:{}};
    toast(storageFailure+' 기본 곡은 계속 들을 수 있습니다.');
  }
  await refresh();
  const selection = getTrack(state.settings.current) || state.tracks[0];
  $('volume').value = Math.round(100*(state.settings.volume ?? 1));
  audio.muted = Boolean(state.settings.muted);
  await updateVolume();
  if (selection) await selectTrack(selection.id,{queuePick:true,reveal:false});
  $('library-content').setAttribute('aria-busy','false');
  refreshYouTubeData().catch(report);
}
registerWorker();
initialize().catch(report);
