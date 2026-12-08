# Still Music 설치형 앱

Windows, Android, iPhone·iPad가 각자 자기 기기에서 음원을 저장하고 재생하도록 구성했습니다. Android와 iPhone·iPad는 Windows PC에 연결할 필요 없이 사용합니다. 이 ZIP에는 소스와 빌드 설정이 있으며, 빌드가 끝난 설치 파일은 별도로 생성됩니다.

| 기기 | 이 기기에서 처리하는 기능 | 설치 준비 |
| --- | --- | --- |
| Windows x64 | 허용된 YouTube 링크와 보유 파일을 MP3로 변환, 로컬 재생과 저장 재생목록 | Windows용 시작 파일 또는 Windows에서 빌드한 설치 프로그램 |
| Android 폰·태블릿 | 기기에 포함된 변환 도구로 허용된 YouTube 링크에서 MP3 저장, 보유 음원 가져오기와 재생목록, 백그라운드 플레이어 | 빌드한 APK를 Android에서 설치 |
| iPhone·iPad | 직접 다운로드가 허용된 HTTPS 오디오 파일 저장, 보유 오디오 가져오기, 보유 영상에서 M4A 변환, 재생목록과 잠금 화면 재생 | Mac의 Xcode에서 기기용 서명 후 설치 |

iPhone·iPad용 앱의 링크 입력은 직접 오디오 파일 주소를 받습니다. YouTube 페이지 주소를 변환하는 기능과 MP3 인코더는 iOS 소스에 들어 있지 않습니다. iOS에서 보유 영상의 음성을 추출한 결과는 M4A로 저장됩니다. YouTube를 포함한 외부 소스에서 내려받을 때는 해당 서비스에서 다운로드를 허용한 음원을 사용하세요.

## Windows에서 먼저 실행하기

`windows` 폴더의 `Start-Still-Music.cmd`를 실행하세요. 필요한 Python·Deno 설치 여부를 묻고, 로컬 파이썬 환경에 yt-dlp와 FFmpeg를 준비합니다. 설치 후 PATH 갱신 안내가 나오면 창을 닫고 다시 실행하세요. 연결 주소나 공유 허용 단계 없이 Windows 앱 창이 열립니다. 변환 파일은 사용자 폴더 아래 `Music/Still Music`에 저장됩니다.

나중에 도구가 포함된 설치 파일을 직접 빌드하려면 x64 Windows에 Python 3.12, Deno, Inno Setup 6을 설치한 후 `windows/Build-Windows.ps1`을 실행하세요. 성공하면 `windows/installer/Still-Music-Setup.exe`가 생성됩니다. 이 설치 프로그램에는 Python 실행 환경, yt-dlp/EJS, FFmpeg와 Deno를 포함하도록 빌드가 설정되어 있습니다.

## Android 설치 파일 빌드

Android Studio에서 `android` 폴더를 열고 Android SDK 35, JDK 17, Gradle 8.10.2를 사용하세요. `:app:assembleDebug`가 성공하면 `android/app/build/outputs/apk/debug/app-debug.apk`가 생성됩니다. 테스트 APK를 Android 폰 또는 태블릿에 설치한 뒤 **이 기기에 MP3 저장**을 눌러 사용합니다. 설치된 앱에는 yt-dlp 실행 환경, QuickJS, FFmpeg가 빌드 의존성으로 포함됩니다.

테스트 APK는 빌드에 사용된 디버그 키로 서명됩니다. 설치본을 덮어써 업데이트하려면 동일한 키를 사용하는 빌드가 필요합니다. 앱을 제거하기 전에 보관할 곡을 앱에서 내보내세요.

## iPhone·iPad에서 설치

Mac에서 Xcode와 XcodeGen을 설치하세요. `ios` 폴더에서 `xcodegen generate`를 실행하고 `StillMusic.xcodeproj`를 엽니다. Xcode의 **Signing & Capabilities**에서 본인의 팀을 선택한 뒤 연결한 iPhone이나 iPad를 선택해 실행합니다. 필요하면 팀에서 사용할 수 있는 고유한 Bundle Identifier로 바꾸세요. 빌드만 하고 비교할 때는 Xcode에서 iOS 시뮬레이터를 선택합니다. 배포용 인증서, Apple 계정이나 기기 등록 정보는 이 ZIP에 들어 있지 않습니다.

## GitHub에서 설치 파일을 빌드하는 방법

GitHub Pages는 이 앱의 배포에 필요하지 않습니다. GitHub Actions를 빌드에 사용할 경우 ZIP을 푼 폴더의 `windows`, `android`, `ios` 및 `.github/workflows/native-build.yml`을 본인 저장소의 루트에 넣고 **Actions → Build Still Music native apps → Run workflow**를 실행하세요. 각 작업이 성공하면 실행 화면의 **Artifacts**에 Windows 설치 파일, Android 테스트 APK, iOS 시뮬레이터 ZIP이 만들어집니다. iOS 시뮬레이터 ZIP은 실제 iPhone에 설치하는 서명된 IPA와 용도가 다릅니다.

## 확인한 범위

- Linux에서 실제 Windows 앱의 Python/Tk 화면을 실행했습니다. FFmpeg 변환, MP3 저장, 같은 파일명 충돌 방지, 재생목록 저장을 확인했습니다.
- 재사용한 변환 엔진은 실제 FFmpeg 변환과 YouTube 명령·결과 전달 모의 테스트를 실행했습니다.
- Windows 설치 파일 빌드와 Windows 재생 API, Android APK 빌드와 휴대폰 재생, iOS Xcode 빌드 및 기기 서명은 이 환경에서 실행하지 못했습니다. 실제 YouTube 링크 다운로드와 휴대폰 잠금 화면 동작은 실기기 검증이 필요합니다.

빌드 참고 · [Android 변환 라이브러리](https://github.com/yausername/youtubedl-android) · [Android 백그라운드 재생](https://developer.android.com/media/media3/session/background-playback) · [Apple 기기 서명과 설치](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices) · [YouTube 이용약관](https://www.youtube.com/t/terms)
