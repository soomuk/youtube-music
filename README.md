# Youtube-Music 설치 및 배포

Youtube-Music은 YouTube에 등록된 영상과 내가 가진 오디오를 함께 관리하는 음악 웹앱입니다. Android, iPhone·iPad, PC의 최신 브라우저를 대상으로 합니다. [음원 다운로드가 포함된 앱 배포](#음원-다운로드가-포함된-앱-배포)로 화면과 변환 기능을 하나의 주소에서 제공합니다. YouTube 재생과 개인 음악 보관함은 GitHub Pages에서도 사용할 수 있습니다.

## 바로 설치하기 (먼저 읽어 주세요)

| 쓰는 곳 | 할 수 있는 일 | 설치 방법 |
| --- | --- | --- |
| 웹 (모든 기기) | YouTube 재생, 내 파일 재생·재생목록. **YouTube 음원 다운로드는 안 됨** | https://soomuk.github.io/youtube-music/ 접속 → 홈 화면에 추가 ([아래 표](#홈-화면-설치와-오프라인-실행)) |
| Windows PC | YouTube 링크 → MP3 저장, 로컬 재생 | [Releases](https://github.com/soomuk/youtube-music/releases/latest)에서 `Still-Music-Setup.exe` 받아 실행 |
| Android 폰·태블릿 | YouTube 링크 → MP3 저장, 백그라운드 재생 | 폰의 Chrome으로 [Releases](https://github.com/soomuk/youtube-music/releases/latest)를 열어 `Still-Music-Android.apk` 받기 → 열기 → "출처를 알 수 없는 앱 설치" 허용 |
| iPhone·iPad | 직접 오디오 주소·내 파일 저장, 재생. **YouTube 다운로드 기능 없음** | Mac + Xcode에서 직접 서명해 설치 ([README-KO.md](README-KO.md#iphoneipad에서-설치)). 그 외에는 위의 웹 방식 사용 |

**Releases가 비어 있으면** 설치 파일이 아직 만들어지지 않은 것입니다. 저장소의 **Actions → Build Still Music native apps → Run workflow → Run workflow**를 누르고 20~30분 기다리면 Releases에 Windows·Android 설치 파일이 올라옵니다. 코드를 고친 뒤에도 같은 방법으로 다시 만듭니다.

- Windows에서 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누릅니다(코드 서명 인증서가 없는 앱이라 나오는 경고).
- Android 테스트 APK는 빌드마다 서명 키가 달라서, 새 빌드로 업데이트할 때 "기존 앱과 충돌" 오류가 나면 기존 앱의 곡을 내보낸 뒤 삭제하고 다시 설치합니다.
- GitHub Actions 결과의 iOS 시뮬레이터 ZIP은 Mac 시뮬레이터 확인용이며 실제 iPhone에는 설치되지 않습니다.
- 웹 주소에서 음원 다운로드까지 쓰려면 별도 서버가 필요합니다([Cloud Run 배포](#음원-다운로드가-포함된-앱-배포)).

## GitHub Pages에 올리기

1. 배포 ZIP을 풉니다. 압축을 푼 최상위에 `index.html`, `style.css`, JavaScript 파일, `manifest.webmanifest`, `sw.js`, `privacy.html`, `assets/`가 있는지 확인합니다.
2. GitHub에서 새 저장소를 만들고, 압축 안의 파일과 폴더를 저장소의 `main` 브랜치 루트에 올립니다. GitHub Free에서 일반적인 Pages 배포는 공개 저장소를 사용합니다. 개인 음악은 배포 파일에 넣지 말고 앱 안에서 가져오세요.
3. 저장소에서 **Settings → Pages → Source → Deploy from a branch**를 선택합니다.
4. 브랜치를 **main**, 폴더를 **/(root)**로 선택한 뒤 **Save**를 누릅니다. 가능하면 **Enforce HTTPS**가 활성화되어 있는지 확인합니다.
5. 배포가 끝나면 Pages 설정에 표시된 주소로 접속합니다. 저장소 이름이 `youtube-music`이라면 주소 형식은 `https://soomuk.github.io/youtube-music/`입니다.

숨김 파일 `.nojekyll`은 정적 파일이 별도 Jekyll 변환 없이 제공되도록 합니다. 업로드에서 빠졌다면 저장소 루트에 빈 `.nojekyll` 파일을 만들어도 됩니다. 배포용 파일은 모두 상대 경로를 사용합니다. 저장소명을 바꾸거나 다른 도메인에 올리면 저장 주소도 달라지므로, 이사 전에 라이브러리 목록과 개인 파일을 내보내세요.

PC에서 배포 전에 확인하려면 압축을 푼 폴더에서 `python -m http.server 8000`을 실행하고 `http://localhost:8000/`을 엽니다. `index.html`을 더블 클릭하는 `file://` 방식에서는 브라우저가 모듈 및 Service Worker 로드를 제한할 수 있습니다. 스마트폰에서는 GitHub Pages의 HTTPS 주소를 사용하세요.

[GitHub Pages 배포 소스 공식 안내](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## 홈 화면 설치와 오프라인 실행

| 기기 | 설치 방법 |
| --- | --- |
| Android | Chrome에서 주소를 열고 앱의 **설정 및 설치 → 설치 방법** 또는 Chrome 메뉴의 **앱 설치 / 홈 화면에 추가**를 누릅니다. |
| iPhone·iPad | Safari에서 공유 메뉴를 열고 **홈 화면에 추가**를 선택합니다. **웹 앱으로 열기**가 표시되면 켠 다음 추가합니다. |
| PC | Chrome 또는 Edge의 주소창 설치 아이콘이나 브라우저 메뉴에서 앱 설치를 선택합니다. 메뉴의 이름과 제공 여부는 브라우저에 따라 다릅니다. |

처음에는 인터넷에 연결한 상태로 열어 **설정 및 설치 → 오프라인 및 저장 공간**에서 앱 파일 준비 상태를 확인합니다. 이후 홈 화면 또는 같은 브라우저 주소에서 열고 **저장된 음악**을 선택하면 기기에서 가져온 파일, 앱에 저장한 MP3, 기본 수록곡을 재생할 수 있습니다. 설치 전에 가져온 파일이 설치 앱에서 보이지 않으면 설치한 앱을 열어 같은 파일을 다시 가져오세요. 특히 iOS에서 시작 위치나 브라우저에 따라 저장 공간이 분리될 수 있습니다.

[Apple의 홈 화면 추가 안내](https://support.apple.com/guide/iphone/bookmark-a-website-iph42ab2f3a7/ios) · [MDN의 PWA 설치 안내](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)

## 음악 추가와 저장

| 하고 싶은 일 | 앱에서 하는 방법 |
| --- | --- |
| YouTube 등록 | **음악 추가 → YouTube 링크**에서 일반 영상, 단축 링크, YouTube Music, Shorts, Live 주소 중 하나를 입력합니다. YouTube 목록 주소만으로 여러 곡을 일괄 가져오는 방식은 제공하지 않습니다. |
| YouTube 영상 재생 | 곡을 선택하고 **재생**을 누릅니다. 자동 재생이 차단되면 영상 안의 재생 버튼을 누릅니다. 임베드를 허용하지 않는 영상은 **YouTube에서 열기**를 사용하세요. |
| 기기의 MP3 가져오기 | **음악 추가 → 내 파일 → 파일 선택**에서 하나 또는 여러 개를 선택합니다. 저장이 끝난 곡부터 파일명으로 표시하고, 지원되는 ID3 제목·아티스트·커버는 이후에 반영합니다. 다른 오디오 형식의 디코딩 지원은 브라우저에 따라 다릅니다. |
| YouTube 음원 다운로드 | 통합 배포한 앱에서 영상 아래 **음원 다운로드**를 누릅니다. 기본 음질은 **192 kbps**이고, 버튼 옆에서 **128 kbps**로 바꿀 수 있습니다. 변환한 MP3는 이 영상에 연결되며 **저장된 음악**에서 들을 수 있습니다. 완료 화면에서 **기기에 파일 저장**을 누르면 사본을 받습니다. |
| 보유한 MP3와 YouTube 곡 연결 | 해당 곡의 **더보기 → 내 오디오 파일 연결**에서 직접 소유한 파일을 선택합니다. 플레이어에서 **저장한 오디오로 듣기**와 **YouTube 영상으로 보기**를 전환할 수 있습니다. **저장된 음악** 탭이나 오프라인 상태에서는 연결된 오디오를 선택합니다. |
| 권한 있는 MP3 링크 저장 | **음악 추가 → MP3 링크**에 HTTPS 직접 파일 주소를 입력합니다. 다운로드 권한이 있고 지금 저장하려면 체크박스를 선택합니다. 링크를 먼저 등록했다면 이후 곡 메뉴의 **MP3 오프라인에 저장**을 사용할 수 있습니다. 파일은 곡당 최대 50 MB입니다. |
| 기기로 실제 사본 받기 | 저장한 음악의 **더보기 → 파일로 내보내기**를 누릅니다. iPhone·iPad에서는 브라우저 다운로드나 파일 앱에서 결과를 확인합니다. |
| 라이브러리 옮기기 | **설정 및 설치 → 목록 내보내기**로 JSON을 저장한 뒤 새 기기나 브라우저에서 **목록 가져오기**를 선택합니다. 백업에는 오디오 본문과 YouTube에서 조회한 메타데이터가 포함되지 않습니다. 가져오기는 기존 라이브러리에 합치는 방식입니다. 보관한 파일은 별도로 내보내고 새 환경에서 다시 연결하세요. |

YouTube가 공개 영상 정보를 제공하면 제목과 **업로드 채널명**을 표시합니다. 채널명이 실제 가수명과 다르면 **곡 정보 수정**에서 바꿀 수 있습니다. 자동 정보를 받지 못해도 영상 링크는 저장되며 제목과 아티스트를 직접 지정할 수 있습니다.

MP3 원본은 인증 없이 접근 가능한 직접 주소여야 합니다. 다운로드 응답을 앱이 읽을 수 있도록 원본 서버가 CORS를 허용해야 합니다. 리디렉션 주소 또는 HTML 다운로드 페이지라면 실제 파일 주소를 사용하거나, 원본 페이지에서 정식 다운로드한 뒤 파일을 가져오세요. 앱 내부 저장과 기기 파일 내보내기는 각각 다른 동작입니다.

## 음원 다운로드가 포함된 앱 배포

앱 화면과 변환 기능을 같은 HTTPS 주소에서 제공합니다. 운영자가 한 번 배포한 뒤, 사용자는 발급된 앱 주소를 열어 **음원 다운로드**를 누릅니다. `yt-dlp`는 선택한 영상 하나의 오디오를 받고 FFmpeg는 지정한 비트레이트의 MP3를 만듭니다. 다운로드할 권한이 있는 영상에 사용할 수 있고 파일당 최대 50 MB를 지원합니다.

### Google Cloud Run 배포 예시

Google Cloud에서 결제가 연결된 프로젝트를 선택합니다. Cloud Shell에 배포 ZIP을 올려 압축을 푼 뒤, `Dockerfile`이 있는 폴더에서 실행합니다.

```sh
gcloud run deploy still-music --source . --port 8000 --timeout 240 \
  --memory 1Gi --concurrency 8 --max 1 \
  --set-env-vars MP3_HOSTED_APP=1 --allow-unauthenticated
```

배포 중 리전을 선택하고 Google Cloud가 필요한 API 또는 저장소 생성 여부를 묻는 경우 설정을 확인합니다. 배포가 끝나면 출력된 `https://….run.app` 주소가 새 앱 주소입니다. 해당 주소에서 YouTube 영상 하나를 추가하고 **음원 다운로드**를 눌러 확인합니다.

위 명령은 공개 배포 예시입니다. 주소를 아는 사람이 앱과 변환 기능을 이용할 수 있으며 클라우드 사용량에 따라 비용이 발생할 수 있습니다. 개인용으로만 운영한다면 앱 전체를 IAP 같은 호스팅 인증으로 보호할 수 있습니다. 진행 표시가 같은 프로세스에서 조회되도록 최대 인스턴스 수는 1로 지정했습니다.

브라우저 보관함은 앱 주소별로 저장됩니다. 기존 GitHub Pages 주소에서 음악을 옮기려면 **설정 및 설치 → 목록 내보내기**를 사용한 뒤 새 앱에서 목록을 가져옵니다. 오디오 파일은 각각 내보낸 뒤 새 앱에서 다시 연결합니다.

[Cloud Run 소스 배포 안내](https://docs.cloud.google.com/run/docs/deploying-source-code) · [Cloud Run 인증 안내](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run) · [Cloud Run 요금](https://cloud.google.com/run/pricing)

### 배포 전 로컬 테스트

Python 3.11 이상, Node.js 22 이상, FFmpeg와 FFprobe가 설치된 환경에서 다음을 실행한 뒤 `http://127.0.0.1:8000/`을 엽니다.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
MP3_LOCAL_DEV=1 python -m uvicorn server:app --host 127.0.0.1 --port 8000
```

## 재생목록과 컨트롤

- 곡 옆의 하트로 즐겨찾기를 설정합니다. 상단 검색창에서 제목과 아티스트를 검색할 수 있습니다.
- **내 재생목록**의 추가 버튼 또는 모바일 **재생목록 → 새 재생목록**에서 목록을 만듭니다. 곡의 더보기 메뉴와 재생목록의 **라이브러리 곡 추가**에서 기존 곡을 넣을 수 있습니다.
- **순서 편집**에서 드래그하거나 위·아래 버튼을 사용합니다. 제거 버튼은 해당 재생목록에서 곡을 빼며, 라이브러리에서는 계속 사용할 수 있습니다.
- 곡을 선택한 화면의 목록을 재생 대기열로 사용합니다. 플레이어의 대기열 버튼을 누르면 다음 곡을 볼 수 있습니다. 반복 버튼은 **끔 → 대기열 반복 → 한 곡 반복** 순서로 전환하며 셔플은 대기열 순서를 섞습니다.

## YouTube와 일반 오디오의 재생 범위

| 동작 | YouTube | 내가 가진 파일 또는 직접 오디오 |
| --- | --- | --- |
| 화면에서 재생 | 인터넷이 연결되고 임베드가 허용된 영상은 공식 플레이어로 재생 | 지원 형식과 접근 가능한 파일 또는 주소에서 재생 |
| 오프라인 | 변환하거나 연결한 오디오가 있으면 그 파일을 재생 | 기기에서 가져왔거나 오프라인에 저장한 파일을 재생 |
| 화면 잠금·앱 전환 | 공식 플레이어가 화면에서 사라지면 일시정지하거나 해제 | 브라우저와 OS에서 허용하는 경우 일반 오디오 재생을 유지하고 Media Session으로 제어 |
| MP3 저장 | 통합 배포한 앱에서 다운로드 권한이 있는 영상의 오디오를 128 또는 192 kbps로 변환 | 다운로드 권한이 있는 직접 MP3 또는 가져온 파일을 저장하고 내보낼 수 있음 |

공식 YouTube 플레이어는 YouTube 개발자 정책에 따라 사용합니다. 연령·지역 제한, 삭제·비공개, 게시자의 임베드 정책, 브라우저 자동재생 제한이 있을 수 있습니다. 일반 오디오의 잠금 화면 버튼과 다음 곡 재생은 OS·브라우저 지원에 따라 다릅니다. 전화, 절전, 탭 종료, 메모리 회수로 재생이 중단될 수 있습니다.

[YouTube 개발자 정책](https://developers.google.com/youtube/terms/developer-policies) · [YouTube 임베드 요구사항](https://developers.google.com/youtube/terms/required-minimum-functionality) · [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) · [MDN Media Session](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API)

## 저장소와 업데이트

라이브러리와 파일은 앱 주소가 속한 출처의 IndexedDB에 저장됩니다. **설정 및 설치 → 저장소 보호 요청**을 사용하면 지원 브라우저에 보존을 요청합니다. 브라우저가 요청을 거부하거나, 사용자가 데이터를 지우거나, 비공개 창을 닫는 경우 데이터가 사라질 수 있습니다. 오디오 원본과 JSON 목록은 필요할 때 따로 보관하세요.

기존 프로토타입에서 같은 출처에 남아 있는 `still-v1` 데이터는 최초 실행에 한 번 읽습니다. URL 곡과 즐겨찾기, 현재 곡, 반복 및 셔플 설정을 승계합니다. 기존 프로토타입이 보존하지 않은 임시 로컬 파일은 기기 원본에서 다시 가져와야 합니다.

앱을 업데이트할 때는 같은 Pages 주소에 새 패키지를 올립니다. **설정 및 설치 → 앱 업데이트 적용**이 나타나면 적용하세요. 개인 라이브러리와 파일은 앱 버전별 캐시와 독립적으로 유지됩니다. 소스를 직접 수정해서 배포할 때는 `sw.js`의 캐시 버전도 바꾸세요.

[MDN 저장소 한도와 회수 기준](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

## 패키지 자원

- `index.html`, `style.css`와 JavaScript 모듈은 추가 빌드 없이 정적으로 제공됩니다.
- `manifest.webmanifest`, `sw.js`, `assets/`의 아이콘이 설치와 오프라인 실행에 사용됩니다.
- `privacy.html`은 앱에서 열 수 있는 이용 및 개인정보 안내입니다.
- Quiet Hours 오디오는 인수인계 HTML의 데모를 파일로 분리했습니다. 함께 제공되는 나머지 기본곡은 새로 만든 짧은 앰비언트 샘플입니다. 커버와 앱 아이콘도 새로 제작했습니다.
- 검증 범위와 실기기 확인 절차는 `TEST_REPORT.md`에 있습니다.
