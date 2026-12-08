export const MAX_AUDIO = 50 * 1024 * 1024;
export const MAX_ART = 3 * 1024 * 1024;
const demoNames = [
  ['demo', 'Quiet Hours', 'quiet', 16, '53 85 70'],
  ['demo-blue', 'Blue Window', 'blue', 38, '51 67 87'],
  ['demo-pines', 'Between the Pines', 'pines', 34, '57 72 53'],
  ['demo-drift', 'Slow Drift', 'drift', 42, '89 64 59'],
  ['demo-light', 'First Light', 'light', 36, '85 76 53']
];
export const demos = demoNames.map(([id,title,asset,duration,tint], index) => ({
  id, title, asset, duration, tint, source:'demo', artist:'Still Sessions',
  liked:index === 0 || index === 2, addedAt:5 - index
}));
const demoMap = new Map(demos.map(track => [track.id, track]));
const localHosts = new Set(['localhost','127.0.0.1','[::1]']);
const youtubeHosts = new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be','www.youtu.be','youtube-nocookie.com','www.youtube-nocookie.com']);
export const videoIdValid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
export const watchURL = id => 'https://www.youtube.com/watch?v=' + id;
export const thumbURL = id => 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
export const uid = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
export const clean = (s, limit = 180) => typeof s === 'string' ? s.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0,limit) : '';
export function webURL(raw, legacy = false) {
  try {
    const url = new URL(raw);
    const httpAllowed = url.protocol === 'http:' && (legacy || localHosts.has(url.hostname));
    return (url.protocol === 'https:' || httpAllowed) && !url.username && !url.password ? url : null;
  } catch { return null; }
}
export function inputLink(raw) {
  const input = raw.trim();
  const url = webURL(/^(?:www\.|m\.|music\.)?youtube\.com\/|^(?:www\.)?youtu\.be\//i.test(input) ? 'https://' + input : input, true);
  if (!url) return {};
  if (!youtubeHosts.has(url.hostname)) return {url:webURL(input)};
  const path = url.pathname.split('/');
  const candidate = /(?:^|\.)youtu\.be$/.test(url.hostname) ? path[1] : path[1] === 'watch' ? url.searchParams.get('v') : ['shorts','live','embed','v'].includes(path[1]) ? path[2] : null;
  return {youtube:true, videoId:videoIdValid(candidate) ? candidate : null};
}
export function mediaName(url) {
  try { return clean(decodeURIComponent(new URL(url).pathname.split('/').pop())) || '오디오 파일'; }
  catch { return '오디오 파일'; }
}
export function sizeText(value) {
  if (!Number.isFinite(value)) return '확인 불가';
  if (value < 1024 * 1024) return Math.round(value / 1024).toLocaleString('ko') + ' KB';
  return (value / (1024*1024)).toLocaleString('ko',{maximumFractionDigits:1}) + ' MB';
}
export function clock(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const total = Math.floor(value), hours = Math.floor(total/3600), minutes = Math.floor(total/60)%60;
  const sec = String(total%60).padStart(2,'0');
  return hours ? hours + ':' + String(minutes).padStart(2,'0') + ':' + sec : minutes + ':' + sec;
}
export const hasOffline = track => Boolean(track && (track.source === 'demo' || track.fileSize));
export const sourceLabel = track => ({demo:'Still 오리지널',youtube:'YouTube',remote:'오디오 링크',local:'내 파일'})[track.source];
export function errorText(error) {
  if (error.name === 'QuotaExceededError') return '브라우저 저장 공간이 부족합니다. 설정에서 사용량을 확인하고 저장한 음악을 정리한 뒤 다시 시도하세요.';
  if (error.name === 'NotReadableError') return '파일을 읽을 수 없습니다. 파일 앱에서 기기로 내려받은 뒤 다시 선택하세요.';
  if (['InvalidStateError','UnknownError','AbortError','SecurityError','DatabaseUnavailable'].includes(error.name)) return '브라우저에서 저장소에 접근할 수 없습니다. 창을 다시 열거나 브라우저의 사이트 데이터 설정을 확인하세요.';
  return error.message || '처리 중 오류가 발생했습니다. 다시 시도하세요.';
}
function legacyTracks() {
  let legacy;
  try { legacy=JSON.parse(localStorage.getItem('still-v1') || 'null'); } catch {}
  if (!Array.isArray(legacy?.tracks)) return null;
  const seen = new Set(), ids = new Set();
  const tracks = [];
  for (const [index, old] of legacy.tracks.entries()) {
    if (!old || typeof old.id !== 'string' || ids.has(old.id)) continue;
    const base = {id:old.id.slice(0,120), title:clean(old.title), artist:clean(old.artist), liked:Boolean(old.liked), addedAt:legacy.tracks.length - index};
    const art = webURL(old.art || '', true)?.href;
    const video = typeof old.url === 'string' ? inputLink(old.url) : {};
    let track;
    if (old.id === 'demo') track = {...demos[0],...base,title:base.title || demos[0].title,asset:'quiet',art};
    else if (old.type === 'youtube' && video.videoId && !seen.has(video.videoId)) {
      seen.add(video.videoId);
      track = {...base,title:base.title || 'YouTube · ' + video.videoId,source:'youtube',videoId:video.videoId,art};
    } else if (old.type === 'audio' && !video.youtube && webURL(old.url,true)) {
      track = {...base,source:'remote',url:webURL(old.url,true).href,title:base.title || mediaName(old.url),art};
    }
    if (track) {
      tracks.push(track);
      ids.add(track.id);
    }
  }
  if (!tracks.length) tracks.push({...demos[0]});
  return {tracks, settings:{current:ids.has(legacy.current) ? legacy.current : tracks[0].id, repeat:legacy.repeat ? 'one' : 'off', shuffle:Boolean(legacy.shuffle)}};
}

const databaseName = 'still-music:' + new URL('./', location.href).pathname;
let db;
let channel;
try { channel = new BroadcastChannel(databaseName); } catch {}
export function externalChanges(fn) { if (channel) channel.onmessage = fn; }
const request = operation => new Promise((resolve,reject) => {
  operation.onsuccess = () => resolve(operation.result);
  operation.onerror = () => reject(operation.error);
});
export async function transaction(names, mode, fn) {
  if (!db) throw Object.assign(new Error(), {name:'DatabaseUnavailable'});
  const tx = db.transaction(names, mode);
  const completed = new Promise((resolve,reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new DOMException('Transaction aborted','AbortError'));
  });
  // Observe abort even while the request promise is still being resolved.
  completed.catch(() => {});
  const table = name => tx.objectStore(name);
  try {
    const result = await fn({
      get:(name,key) => request(table(name).get(key)),
      all:name => request(table(name).getAll()),
      put:(name,value) => table(name).put(value),
      delete:(name,key) => table(name).delete(key),
      clear:name => table(name).clear()
    });
    await completed;
    return result;
  } catch(error) {
    try { tx.abort(); } catch {}
    await completed.catch(() => {});
    throw error;
  }
}
export async function openDatabase(onVersionChange) {
  const open = indexedDB.open(databaseName, 1);
  open.onupgradeneeded = () => {
    for (const name of ['tracks','files','art','playlists','settings']) open.result.createObjectStore(name,{keyPath:'id'});
  };
  const opened = request(open);
  open.onblocked = () => onVersionChange();
  db = await opened;
  db.onversionchange = () => {
    db.close();
    db = null;
    onVersionChange();
  };
  const legacy = legacyTracks();
  await transaction(['tracks','playlists','settings'],'readwrite',async store => {
    if (await store.get('settings','initialized')) return;
    const tracks = legacy?.tracks || demos;
    for (const t of tracks) store.put('tracks',t);
    if (!legacy) store.put('playlists',{id:'still-sessions',name:'Still Sessions',trackIds:demos.map(t => t.id),addedAt:Date.now()});
    const settings = legacy?.settings || {current:demos[0].id};
    for (const [id,value] of Object.entries(settings)) store.put('settings',{id,value});
    store.put('settings',{id:'initialized',value:true});
  });
}
export async function readState() {
  return transaction(['tracks','playlists','settings'],'readonly',async store => {
    const [tracks,playlists,settings] = await Promise.all(['tracks','playlists','settings'].map(store.all));
    return {
      tracks:tracks.sort((a,b) => b.addedAt - a.addedAt || a.id.localeCompare(b.id)),
      playlists:playlists.sort((a,b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id)),
      settings:Object.fromEntries(settings.map(s => [s.id,s.value]))
    };
  });
}
export async function change(names, fn, broadcast = true) {
  const result = await transaction(names,'readwrite',fn);
  if (broadcast) channel?.postMessage('changed');
  return result;
}
export const setting = (id,value) => change(['settings'],store => store.put('settings',{id,value}),false);
export const getFile = id => transaction(['files'],'readonly',store => store.get('files',id));
export const getArtwork = id => transaction(['art'],'readonly',store => store.get('art',id));
export async function editTrack(id, fn) {
  await change(['tracks'],async store => {
    const track = await store.get('tracks',id);
    if (!track) throw new Error('보관함에서 곡을 찾을 수 없습니다.');
    store.put('tracks',fn(track));
  });
}
export async function saveFile(id, file, tags, newTrack, {youtubeConsent=false}={}) {
  const mime = !file.type.startsWith('audio/') && /\.mp3$/i.test(file.name) ? 'audio/mpeg' : file.type;
  const blob = file.slice(0,file.size,mime);
  const fileRev = uid();
  const tables = ['tracks','files','art'];
  if (youtubeConsent) tables.push('settings');
  return change(tables,async store => {
    let track = newTrack || await store.get('tracks',id);
    if (!track) throw new Error('보관함에서 곡을 찾을 수 없습니다.');
    if (newTrack?.source === 'youtube') {
      const existing = (await store.all('tracks')).find(item => item.videoId === newTrack.videoId);
      if (existing) track = existing;
    } else if (newTrack?.source === 'remote' && (await store.all('tracks')).some(item => item.url === newTrack.url)) {
      throw new Error('이미 라이브러리에 있는 MP3 주소입니다.');
    }
    store.put('files',{id:track.id,blob,name:file.name,mime});
    if (tags.art) store.put('art',{id:track.id,blob:tags.art});
    else store.delete('art',track.id);
    const saved = {...track,fileSize:file.size,embeddedArt:Boolean(tags.art),fileRev};
    if (track.source === 'youtube' && tags.title && !track.title) saved.title = readMeta(track).title || tags.title;
    store.put('tracks',saved);
    if (youtubeConsent) store.put('settings',{id:'youtubeConsent',value:true});
    return saved;
  });
}
export async function updateFileTags(saved, tags, useText) {
  if (!tags.art && !(useText && (tags.title || tags.artist))) return false;
  const updated = await transaction(['tracks','art'],'readwrite',async store => {
    const track = await store.get('tracks',saved.id);
    if (track?.fileRev !== saved.fileRev) return false;
    if (tags.art) store.put('art',{id:track.id,blob:tags.art});
    store.put('tracks',{
      ...track,
      title:useText && tags.title && track.title === saved.title ? tags.title : track.title,
      artist:useText && tags.artist && track.artist === saved.artist ? tags.artist : track.artist,
      embeddedArt:Boolean(tags.art)
    });
    return true;
  });
  if (updated) channel?.postMessage('changed');
  return updated;
}
export async function removeFile(id) {
  await change(['tracks','files','art'],async store => {
    const track = await store.get('tracks',id);
    if (!track) return;
    store.delete('files',id);
    store.delete('art',id);
    const {fileSize,embeddedArt,fileRev,...remaining} = track;
    store.put('tracks',remaining);
  });
}
export async function removeTrack(id) {
  await change(['tracks','files','art','playlists'],async store => {
    const lists = await store.all('playlists');
    store.delete('tracks',id);
    store.delete('files',id);
    store.delete('art',id);
    for (const list of lists) {
      if (list.trackIds.includes(id)) store.put('playlists',{...list,trackIds:list.trackIds.filter(t => t !== id)});
    }
  });
}
export async function editList(id, fn) {
  await change(['playlists','tracks'],async store => {
    const list = await store.get('playlists',id);
    if (!list) throw new Error('재생목록을 찾을 수 없습니다.');
    const result = await fn(list,store);
    if (result) store.put('playlists',result);
  });
}
export function readMeta(track) {
  return track?.meta && Date.now() - track.meta.fetched < 29 * 86400000 ? track.meta : {};
}
export const trackTitle = t => t?.title || readMeta(t).title || (t?.videoId ? 'YouTube · ' + t.videoId : '제목 없음');
export const trackArtist = t => t?.artist || readMeta(t).author || (t?.source === 'youtube' ? 'YouTube' : '아티스트 미상');

export function backupData(state) {
  return {
    format:'still-music-1',
    tracks:state.tracks.map(({meta,fileSize,fileRev,embeddedArt,...track}) => track),
    playlists:state.playlists,
    settings:{repeat:state.settings.repeat || 'off',shuffle:Boolean(state.settings.shuffle)}
  };
}
export async function restoreData(data) {
  if (data?.format !== 'still-music-1' || !Array.isArray(data.tracks) || !Array.isArray(data.playlists) || data.tracks.length > 10000 || data.playlists.length > 1000) throw new Error('Still Music 백업 파일 형식을 확인하세요.');
  return change(['tracks','playlists','settings'],async store => {
    const [existing, lists] = await Promise.all([store.all('tracks'),store.all('playlists')]);
    const live = new Map(existing.map(t => [t.id,t]));
    const videos = new Map(existing.filter(t => t.videoId).map(t => [t.videoId,t.id]));
    const mapping = new Map();
    let added = 0;
    for (const [index, raw] of data.tracks.entries()) {
      const oldId = clean(raw?.id,120);
      if (!oldId || mapping.has(oldId)) continue;
      const demo = raw.source === 'demo' && demoMap.get(oldId);
      const url = raw.source === 'remote' && webURL(raw.url,true)?.href;
      const videoId = raw.source === 'youtube' && videoIdValid(raw.videoId) ? raw.videoId : null;
      if (!demo && !url && !videoId && raw.source !== 'local') continue;
      if (videoId && videos.has(videoId)) { mapping.set(oldId,videos.get(videoId)); continue; }
      if (live.has(oldId)) {
        const t = live.get(oldId);
        if (t.source === raw.source && (demo || t.source === 'local' || t.url === url)) { mapping.set(oldId,oldId); continue; }
      }
      const id = live.has(oldId) ? uid() : oldId;
      const track = {...(demo || {}),id,source:raw.source,title:clean(raw.title) || (videoId ? '' : demo?.title || '제목 없음'),artist:clean(raw.artist),
        art:webURL(raw.art || '')?.href,liked:raw.liked === true,addedAt:Date.now()-index};
      if (url) track.url = url;
      if (videoId) { track.videoId = videoId; videos.set(videoId,id); }
      store.put('tracks',track);
      live.set(id,track);
      mapping.set(oldId,id);
      added++;
    }
    let created = 0;
    const listIds = new Set(lists.map(l => l.id));
    for (const raw of data.playlists) {
      const name = clean(raw?.name,70);
      if (!name || !Array.isArray(raw.trackIds)) continue;
      const trackIds = [...new Set(raw.trackIds.slice(0,10000).map(id => mapping.get(id)).filter(Boolean))];
      if (lists.some(list => list.name === name && JSON.stringify(list.trackIds) === JSON.stringify(trackIds))) continue;
      const id = uid();
      if (listIds.has(id)) continue;
      listIds.add(id);
      const list = {id,name,trackIds,addedAt:Date.now()+created};
      store.put('playlists',list);
      lists.push(list);
      created++;
    }
    if (['off','all','one'].includes(data.settings?.repeat)) store.put('settings',{id:'repeat',value:data.settings.repeat});
    if (typeof data.settings?.shuffle === 'boolean') store.put('settings',{id:'shuffle',value:data.settings.shuffle});
    return {added,created};
  });
}
