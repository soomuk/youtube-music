import SwiftUI
import UniformTypeIdentifiers

@main
@MainActor
struct StillMusicApp: App {
    @StateObject private var library = MusicLibrary()

    var body: some Scene {
        WindowGroup {
            LibraryView(library: library)
        }
    }
}

@MainActor
private struct LibraryView: View {
    @ObservedObject var library: MusicLibrary
    @State private var address = ""
    @State private var selecting = false
    @State private var videosOnly = false
    @State private var playlistOnly = false

    var visible: [URL] { playlistOnly ? library.playlistTracks : library.tracks }

    var body: some View {
        NavigationStack {
            List {
                Section("음악 추가") {
                    TextField("다운로드가 허용된 오디오 파일 주소", text: $address)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("이 기기에 파일 받기") {
                        let source = address
                        Task { await library.download(source) }
                    }
                    .disabled(library.busy || address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    Button("내 오디오 파일 가져오기") {
                        videosOnly = false
                        selecting = true
                    }
                    .disabled(library.busy)
                    Button("내 영상에서 M4A 만들기") {
                        videosOnly = true
                        selecting = true
                    }
                    .disabled(library.busy)
                    if library.busy { ProgressView() }
                    Text(library.status).foregroundStyle(.secondary)
                }
                Section("재생") {
                    Text(library.playing?.deletingPathExtension().lastPathComponent ?? "곡을 선택하세요.")
                    HStack {
                        Button("이전") { library.step(-1) }
                        Spacer()
                        Button(library.isPlaying ? "일시정지" : "재생") { library.toggle() }
                        Spacer()
                        Button("다음") { library.step(1) }
                    }
                    .buttonStyle(.borderless)
                    .disabled(library.playing == nil)
                    if let current = library.playing {
                        ShareLink(item: current) { Label("현재 곡 내보내기", systemImage: "square.and.arrow.up") }
                    }
                }
                Section {
                    Toggle("내 재생목록만 보기", isOn: $playlistOnly)
                    if visible.isEmpty { Text("저장된 곡이 없습니다.").foregroundStyle(.secondary) }
                    ForEach(visible, id: \.self) { track in
                        HStack {
                            Button(track.deletingPathExtension().lastPathComponent) {
                                library.start(track, in: visible)
                            }
                            .multilineTextAlignment(.leading)
                            Spacer()
                            let included = library.inPlaylist(track)
                            Button {
                                library.togglePlaylist(track)
                            } label: {
                                Image(systemName: included ? "checkmark.circle.fill" : "plus.circle")
                            }
                            .accessibilityLabel(included ? "재생목록에서 빼기" : "재생목록에 넣기")
                        }
                        .buttonStyle(.borderless)
                    }
                } header: { Text("오프라인 음악") }
            }
            .navigationTitle("Still Music")
            .fileImporter(isPresented: $selecting, allowedContentTypes: videosOnly ? [.movie] : [.audio], allowsMultipleSelection: !videosOnly) { result in
                switch result {
                case .success(let files):
                    let export = videosOnly
                    Task { await library.importFiles(files, extractVideo: export) }
                case .failure(let error):
                    library.status = error.localizedDescription
                }
            }
        }
    }
}
