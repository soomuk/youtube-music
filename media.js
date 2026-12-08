import { MAX_ART, MAX_AUDIO, clean, webURL, mediaName, inputLink, uid } from './data.js';

const audioExtension = /\.(?:mp3|m4a|aac|wav|oga|ogg|opus|flac|webm|aif|aiff|mp4)$/i;
const conversionErrors = {
  converter_unavailable:'변환 서버에 필요한 프로그램이 설치되지 않았습니다. Render에서 Docker로 배포했는지 확인하세요.',
  youtube_access_blocked:'YouTube가 변환 서버에 로그인이나 본인 확인을 요구해 이 영상의 음원을 가져오지 못했습니다.',
  youtube_video_restricted:'YouTube에서 이 영상의 접근을 제한하고 있습니다. 로그인이나 영상 공개 상태를 확인하세요.',
  youtube_rate_limited:'YouTube가 서버의 요청을 일시적으로 제한했습니다. 잠시 뒤 다시 시도하세요.',
  youtube_format_unavailable:'변환 서버가 이 영상에서 사용할 수 있는 오디오 형식을 찾지 못했습니다.',
  youtube_player_response:'변환 서버가 YouTube에서 재생 정보를 받지 못했습니다. Render의 Logs에서 MP3 conversion failed 줄을 확인하세요.',
  youtube_duration_unavailable:'받은 파일의 재생 시간을 확인할 수 없어 변환을 완료하지 못했습니다.',
  youtube_live:'방송이 끝난 뒤 다시보기 영상으로 변환을 시도하세요.',
  youtube_audio_missing:'YouTube에서 완전한 음원 파일을 받지 못했습니다. 잠시 뒤 다시 시도하세요.',
  youtube_download_failed:'변환 서버가 YouTube에서 음원을 가져오지 못했습니다. Render의 Logs에서 MP3 conversion failed 줄을 확인하세요.'
};
export function validateFile(file) {
  if (!file?.size) throw new Error('비어 있는 파일은 추가할 수 없습니다.');
  if (!file.type.startsWith('audio/') && !audioExtension.test(file.name)) throw new Error('MP3 또는 브라우저가 지원하는 오디오 파일을 선택하세요.');
}
const syncInt = (bytes,at) => (bytes[at]<<21) | (bytes[at+1]<<14) | (bytes[at+2]<<7) | bytes[at+3];
function id3Text(bytes, encoding) {
  if (!bytes.length) return '';
  const codecs=['windows-1252','utf-16','utf-16be','utf-8'];
  try { return clean(new TextDecoder(codecs[encoding] || 'utf-8').decode(bytes).split('\0')[0]); }
  catch { return ''; }
}
function imageType(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return 'image/png';
  if (String.fromCharCode(...bytes.subarray(0,4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8,12)) === 'WEBP') return 'image/webp';
  return '';
}
function picture(frame, short) {
  let pos = 1;
  if (short) pos += 3;
  else {
    const mimeEnd = frame.indexOf(0,pos);
    if (mimeEnd < 0) return null;
    pos = mimeEnd + 1;
  }
  pos++;
  const stride = frame[0] === 1 || frame[0] === 2 ? 2 : 1;
  while (pos+stride <= frame.length && (frame[pos] !== 0 || (stride === 2 && frame[pos+1] !== 0))) pos += stride;
  const bytes = frame.subarray(pos+stride);
  const type = imageType(bytes);
  return type && bytes.length <= MAX_ART ? new Blob([bytes],{type}) : null;
}
export async function tagsFrom(file) {
  const tags = {};
  const head = new Uint8Array(await file.slice(0,10).arrayBuffer());
  if (head.length === 10 && String.fromCharCode(...head.subarray(0,3)) === 'ID3' && [2,3,4].includes(head[3])) {
    const version = head[3], short = version === 2;
    const bytes = new Uint8Array(await file.slice(10,10+Math.min(5*1024*1024,syncInt(head,6))).arrayBuffer());
    const view = new DataView(bytes.buffer), header = short ? 6 : 10;
    let offset = 0;
    if (!short && (head[5] & 64) && bytes.length >= 4) offset = version === 4 ? syncInt(bytes,0) : 4+view.getUint32(0);
    const unsupportedTag = (head[5] & 128) || (short && (head[5] & 64));
    while (!unsupportedTag && offset+header <= bytes.length) {
      const key = String.fromCharCode(...bytes.subarray(offset,offset+(short ? 3 : 4)));
      if (!/^[A-Z0-9]{3,4}$/.test(key)) break;
      const length = short ? (bytes[offset+3]<<16)|(bytes[offset+4]<<8)|bytes[offset+5] : version === 4 ? syncInt(bytes,offset+4) : view.getUint32(offset+4);
      const start = offset + header;
      if (length <= 0 || start+length > bytes.length) break;
      const flag = !short && bytes[offset+9];
      if (!flag) {
        const frame = bytes.subarray(start,start+length);
        if (key === 'TIT2' || key === 'TT2') tags.title = id3Text(frame.subarray(1),frame[0]);
        if (key === 'TPE1' || key === 'TP1') tags.artist = id3Text(frame.subarray(1),frame[0]);
        if ((key === 'APIC' || key === 'PIC') && !tags.art) tags.art = picture(frame,short);
      }
      offset = start + length;
    }
  }
  if (!tags.title && file.size >= 128) {
    const end = new Uint8Array(await file.slice(-128).arrayBuffer());
    if (String.fromCharCode(...end.subarray(0,3)) === 'TAG') {
      tags.title = id3Text(end.subarray(3,33),0);
      tags.artist ||= id3Text(end.subarray(33,63),0);
    }
  }
  return tags;
}

export async function fetchMP3(raw, signal) {
  const url = webURL(raw);
  if (!url || inputLink(url.href).youtube) throw new Error('다운로드가 허용된 직접 MP3 주소를 사용하세요.');
  let response;
  try {
    response = await fetch(url,{credentials:'omit',mode:'cors',referrerPolicy:'no-referrer',signal,cache:'no-store',redirect:'error'});
  } catch(error) {
    if (error.name === 'AbortError') throw new Error('MP3 다운로드 시간이 초과되었습니다.');
    throw new Error('MP3 주소에 접속할 수 없습니다. CORS 권한과 리디렉션 여부를 확인하거나 원본에서 파일을 받아 가져오세요.');
  }
  if (!response.ok) throw new Error('원본 서버에서 MP3를 받지 못했습니다. HTTP ' + response.status);
  let name = mediaName(url);
  if (!/\.mp3$/i.test(name)) name += '.mp3';
  return readMP3(response,name);
}

export async function fetchYouTubeMP3(endpoint, track, quality, title, signal, onProgress) {
  const missingServer = () => Object.assign(
    new Error('이 주소에 음원 변환 서버가 없습니다. Render의 앱 주소에서 다시 시도하세요.'),
    {code:'missing_converter'}
  );
  if (endpoint.hostname.endsWith('.github.io')) throw missingServer();
  const options = {mode:'same-origin',credentials:'same-origin',redirect:'error',referrerPolicy:'same-origin',cache:'no-store'};
  const progressId = onProgress ? uid().replaceAll('-','') : undefined;
  const watcher = new AbortController();
  let timer;
  if (progressId) {
    const progressURL = new URL(endpoint);
    progressURL.pathname += '/progress/'+progressId;
    const poll = async () => {
      try {
        const response = await fetch(progressURL,{...options,signal:watcher.signal});
        if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
          const progress = await response.json();
          if (!watcher.signal.aborted) onProgress(progress);
        }
      } catch {}
      if (!watcher.signal.aborted) timer = setTimeout(poll,450);
    };
    timer = setTimeout(poll,180);
  }
  let response;
  try {
    response = await fetch(endpoint,{
      ...options,method:'POST',signal,
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({videoId:track.videoId,quality,progressId})
    });
  } catch(error) {
    if (signal.aborted) throw error;
    throw new Error('변환 서비스에 연결하지 못했습니다. 앱을 다시 열어 주세요.');
  } finally {
    clearTimeout(timer);
    watcher.abort();
  }
  if (!response.ok) {
    if ([404,405,501].includes(response.status)) throw missingServer();
    if (response.headers.get('content-type')?.includes('application/json')) {
      const error = await response.json().catch(() => null);
      if (Object.hasOwn(conversionErrors,error?.code)) throw new Error(conversionErrors[error.code]);
    }
    const messages = {
      401:'앱을 다시 열어 접근 권한을 확인하세요.',
      403:'앱을 다시 열어 접근 권한을 확인하세요.',
      413:'한 곡은 50 MB까지 저장할 수 있습니다.',
      422:'이 영상의 음원을 가져올 수 없습니다. 영상 공개 상태와 재생 시간을 확인하세요.',
      429:'변환 서버가 사용 중입니다. 잠시 뒤 다시 시도하세요.',
      502:'변환 서버 또는 YouTube에서 오류가 발생했습니다. Render의 Logs에서 같은 시간의 오류를 확인하세요.',
      503:'변환 서비스를 사용할 수 없습니다. 잠시 뒤 다시 시도하세요.',
      504:'변환 시간이 초과되었습니다. 다시 시도하세요.'
    };
    throw new Error(messages[response.status] || 'MP3 변환에 실패했습니다. 다시 시도하세요.');
  }
  if (response.headers.get('content-type')?.includes('text/html')) {
    response.body?.cancel().catch(() => {});
    throw missingServer();
  }
  const header = response.headers.get('content-disposition') || '';
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  let name = header.match(/filename="([^"]+)"/i)?.[1] || title+'.mp3';
  if (encoded) {
    try { name = decodeURIComponent(encoded); } catch {}
  }
  onProgress?.({stage:'receiving'});
  const conversionSize = Number(response.headers.get('x-audio-length'));
  return readMP3(response,name,onProgress,conversionSize);
}

async function readMP3(response,name,onProgress,conversionSize=0) {
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const allowed = ['audio/mpeg','audio/mp3','audio/x-mpeg','audio/x-mp3','application/octet-stream','binary/octet-stream',''];
  if (!allowed.includes(type)) { response.body?.cancel().catch(() => {}); throw new Error('직접 MP3 응답이 아닙니다. 서버에서 보낸 파일 형식을 확인하세요.'); }
  const length = conversionSize || response.headers.get('content-length');
  const advertisedSize = Number(length);
  if (advertisedSize > MAX_AUDIO) { response.body?.cancel().catch(() => {}); throw new Error('한 곡은 50 MB까지 저장할 수 있습니다.'); }
  if (!response.body) throw new Error('브라우저에서 MP3 응답을 읽을 수 없습니다.');
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  let lastUpdate = -Infinity;
  const first = new Uint8Array(3);
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (bytes < 3) first.set(value.subarray(0,3-bytes),bytes);
      bytes += value.byteLength;
      if (bytes > MAX_AUDIO) throw new Error('한 곡은 50 MB까지 저장할 수 있습니다.');
      if (bytes >= 3 && !((first[0] === 73 && first[1] === 68 && first[2] === 51) || (first[0] === 255 && (first[1] & 224) === 224))) throw new Error('응답에서 MP3 형식을 확인할 수 없습니다.');
      chunks.push(value);
      if (onProgress && performance.now() - lastUpdate >= 100) {
        lastUpdate = performance.now();
        onProgress({stage:'receiving',bytes,total:advertisedSize});
      }
    }
  } catch(error) {
    reader.cancel().catch(() => {});
    if (error.name === 'AbortError') throw new Error('MP3 다운로드 시간이 초과되었습니다.');
    throw error;
  } finally { reader.releaseLock(); }
  if (bytes < 3) throw new Error('빈 파일을 받았습니다.');
  if (conversionSize && bytes !== conversionSize) throw new Error('MP3 파일을 끝까지 받지 못했습니다. 다시 시도하세요.');
  return new File(chunks,name,{type:'audio/mpeg'});
}
export function download(blob,name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[\\/:*?"<>|]/g,'_');
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),60000);
}
