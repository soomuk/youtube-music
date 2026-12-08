import AVFoundation
import Combine
import Foundation
import MediaPlayer

@MainActor
final class MusicLibrary: ObservableObject {
    @Published private(set) var tracks: [URL] = []
    @Published private(set) var playing: URL?
    @Published private(set) var isPlaying = false
    @Published private(set) var busy = false
    @Published private(set) var playlist: [String] = []
    @Published var status = "다운로드한 음악을 이 기기에서 들을 수 있습니다."

    private let manager = FileManager.default
    private let player = AVPlayer()
    private let byteLimit = 200 * 1024 * 1024
    private let audioTypes: Set<String> = ["mp3", "m4a", "aac", "wav", "flac", "caf", "aiff"]
    private let music: URL
    private var queue: [URL] = []
    private var position = 0
    private var endedObserver: NSObjectProtocol?
    private var timeObserver: Any?

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        music = support.appendingPathComponent("Still Music", isDirectory: true)
        do { try manager.createDirectory(at: music, withIntermediateDirectories: true) }
        catch { status = error.localizedDescription }
        playlist = UserDefaults.standard.stringArray(forKey: "still-playlist") ?? []
        reload()
        installRemoteControls()
    }

    var playlistTracks: [URL] {
        let byName = Dictionary(uniqueKeysWithValues: tracks.map { ($0.lastPathComponent, $0) })
        return playlist.compactMap { byName[$0] }
    }

    func inPlaylist(_ track: URL) -> Bool { playlist.contains(track.lastPathComponent) }

    func togglePlaylist(_ track: URL) {
        let name = track.lastPathComponent
        if inPlaylist(track) { playlist.removeAll { $0 == name } }
        else { playlist.append(name) }
        UserDefaults.standard.set(playlist, forKey: "still-playlist")
    }

    private func reload() {
        tracks = ((try? manager.contentsOfDirectory(at: music, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [])
            .filter { audioTypes.contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
    }

    func importFiles(_ files: [URL], extractVideo: Bool) async {
        guard !files.isEmpty, !busy else { return }
        busy = true
        status = "가져오는 중…"
        defer { finish() }
        var saved = 0
        var firstFailure: Error?
        for file in files {
            let scoped = file.startAccessingSecurityScopedResource()
            defer { if scoped { file.stopAccessingSecurityScopedResource() } }
            do {
                try await verifySize(file)
                if extractVideo {
                    try await exportM4A(file)
                } else {
                    let ext = file.pathExtension.lowercased()
                    guard audioTypes.contains(ext) else { throw MusicError("지원하지 않는 오디오 형식입니다.") }
                    try await verifyAudio(file)
                    try await copyIntoLibrary(file, title: file.deletingPathExtension().lastPathComponent, ext: ext)
                }
                saved += 1
            } catch {
                if firstFailure == nil { firstFailure = error }
            }
        }
        status = "\(saved)곡 저장 · \(files.count - saved)곡 실패"
        if let firstFailure { status += " · \(firstFailure.localizedDescription)" }
    }

    func download(_ address: String) async {
        guard !busy else { return }
        guard let url = URL(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme?.lowercased() == "https", let host = url.host?.lowercased(),
              url.user == nil, url.password == nil else {
            status = "https://로 시작하는 오디오 파일 주소를 입력해 주세요."
            return
        }
        if host == "youtu.be" || host == "youtube.com" || host.hasSuffix(".youtube.com") {
            status = "이 iPhone·iPad 버전에서는 오디오 파일 주소 또는 기기에 있는 파일을 사용할 수 있습니다."
            return
        }
        busy = true
        status = "오디오 파일을 내려받는 중…"
        defer { finish() }
        do {
            let (file, response) = try await URLSession.shared.download(from: url)
            defer { try? manager.removeItem(at: file) }
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  http.url?.scheme == "https" else { throw MusicError("파일 서버가 요청을 완료하지 못했습니다.") }
            try await verifySize(file)
            let name = response.suggestedFilename ?? url.lastPathComponent
            let original = URL(fileURLWithPath: name)
            let hinted = original.pathExtension.lowercased()
            let types = ["audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac",
                         "audio/flac": "flac", "audio/wav": "wav", "audio/x-wav": "wav"]
            guard let ext = audioTypes.contains(hinted) ? hinted : types[response.mimeType ?? ""] else {
                throw MusicError("직접 내려받을 수 있는 오디오 파일 주소를 사용해 주세요.")
            }
            let staged = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
            defer { try? manager.removeItem(at: staged) }
            try manager.moveItem(at: file, to: staged)
            try await verifyAudio(staged)
            try await copyIntoLibrary(staged, title: original.deletingPathExtension().lastPathComponent, ext: ext)
            status = "기기에 저장했습니다. 비행기 모드에서도 재생할 수 있습니다."
        } catch {
            status = error.localizedDescription
        }
    }

    private func finish() { busy = false; reload() }

    private func verifySize(_ file: URL) async throws {
        let limit = byteLimit
        try await Task.detached(priority: .userInitiated) {
            guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, 0 < size, size <= limit else {
                throw MusicError("비어 있지 않은 200MB 이하의 파일을 선택하세요.")
            }
        }.value
    }

    private func verifyAudio(_ file: URL) async throws {
        let asset = AVURLAsset(url: file)
        let audio = try await asset.loadTracks(withMediaType: .audio)
        guard !audio.isEmpty else { throw MusicError("이 파일에서 재생할 오디오를 찾지 못했습니다.") }
    }

    private func exportM4A(_ source: URL) async throws {
        try await verifyAudio(source)
        let asset = AVURLAsset(url: source)
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            throw MusicError("이 영상의 오디오를 변환할 수 없습니다.")
        }
        let output = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension("m4a")
        defer { try? manager.removeItem(at: output) }
        session.outputURL = output
        session.outputFileType = .m4a
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            session.exportAsynchronously {
                if session.status == .completed { continuation.resume() }
                else { continuation.resume(throwing: session.error ?? MusicError("오디오 변환이 중단됐습니다.")) }
            }
        }
        try await copyIntoLibrary(output, title: source.deletingPathExtension().lastPathComponent, ext: "m4a")
    }

    private func copyIntoLibrary(_ source: URL, title: String, ext: String) async throws {
        let forbidden = CharacterSet(charactersIn: "/\\:").union(.controlCharacters)
        let base = String(title.components(separatedBy: forbidden).joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines).prefix(45))
        let name = (base.isEmpty ? "Still Music" : base) + "-" + String(UUID().uuidString.prefix(8))
        let destination = music.appendingPathComponent(name).appendingPathExtension(ext)
        let stage = music.appendingPathComponent(".\(UUID().uuidString).part")
        try await Task.detached(priority: .userInitiated) {
            let manager = FileManager.default
            defer { try? manager.removeItem(at: stage) }
            try manager.copyItem(at: source, to: stage)
            try manager.moveItem(at: stage, to: destination)
        }.value
    }

    func start(_ track: URL, in list: [URL]) {
        guard let index = list.firstIndex(of: track) else { return }
        queue = list
        position = index
        playCurrent()
    }

    func step(_ change: Int) {
        let next = position + change
        if queue.indices.contains(next) { position = next; playCurrent() }
        else if change > 0 { player.pause(); isPlaying = false; publish() }
    }

    func toggle() {
        guard playing != nil else { return }
        if isPlaying { pause() } else { resume() }
    }

    private func playCurrent() {
        if let endedObserver { NotificationCenter.default.removeObserver(endedObserver) }
        let track = queue[position]
        let item = AVPlayerItem(url: track)
        player.replaceCurrentItem(with: item)
        endedObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.step(1) }
        }
        playing = track
        resume()
    }

    private func resume() {
        guard playing != nil else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default)
            try session.setActive(true)
            if let item = player.currentItem, item.duration.seconds.isFinite,
               item.duration.seconds > 0, player.currentTime().seconds >= item.duration.seconds - 0.1 {
                player.seek(to: .zero)
            }
            player.play()
            isPlaying = true
            publish()
        } catch { status = error.localizedDescription }
    }

    private func pause() { player.pause(); isPlaying = false; publish() }

    private func publish() {
        guard let track = playing else { return }
        var info: [String: Any] = [MPMediaItemPropertyTitle: track.deletingPathExtension().lastPathComponent,
                                  MPNowPlayingInfoPropertyPlaybackRate: player.rate,
                                  MPNowPlayingInfoPropertyElapsedPlaybackTime: player.currentTime().seconds]
        if let duration = player.currentItem?.duration.seconds, duration.isFinite { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPRemoteCommandCenter.shared().nextTrackCommand.isEnabled = position + 1 < queue.count
        MPRemoteCommandCenter.shared().previousTrackCommand.isEnabled = position > 0
    }

    private func installRemoteControls() {
        let remote = MPRemoteCommandCenter.shared()
        remote.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.resume() }
            return .success
        }
        remote.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.pause() }
            return .success
        }
        remote.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.step(1) }
            return .success
        }
        remote.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.step(-1) }
            return .success
        }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { [weak self] _ in
            Task { @MainActor in self?.publish() }
        }
    }
}

private struct MusicError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
