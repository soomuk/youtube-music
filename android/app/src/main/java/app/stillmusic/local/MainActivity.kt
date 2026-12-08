package app.stillmusic.local

import android.content.ComponentName
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    private val library: File by lazy { File(filesDir, "music").apply { mkdirs() } }
    private val prefs by lazy { getSharedPreferences("still-library", MODE_PRIVATE) }
    private val executor = Executors.newSingleThreadExecutor()
    private val maxBytes = 200L * 1024 * 1024
    private val extensions = setOf("mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "webm")
    private var working = false
    private var engineReady = false
    private var playlistOnly = false
    private var controller: MediaController? = null
    private var controllerFuture: com.google.common.util.concurrent.ListenableFuture<MediaController>? = null
    private lateinit var status: TextView
    private lateinit var playing: TextView
    private lateinit var url: EditText
    private lateinit var list: LinearLayout
    private lateinit var download: Button
    private lateinit var importButton: Button
    private var exportTrack: File? = null

    private val exportPicker = registerForActivityResult(ActivityResultContracts.CreateDocument("audio/mpeg")) { uri ->
        val source = exportTrack
        exportTrack = null
        if (source != null && uri != null) work("MP3 파일을 복사하는 중…") {
            contentResolver.openOutputStream(uri)?.use { output -> source.inputStream().use { it.copyTo(output) } }
                ?: error("저장 위치를 열지 못했습니다.")
            "MP3 파일을 내보냈습니다."
        }
    }

    private val importPicker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) work("파일을 가져오는 중…") {
            var imported = 0
            for (uri in uris) {
                if (runCatching { importAudio(uri) }.isSuccess) imported++
            }
            "${imported}곡 저장 · ${uris.size - imported}곡 실패"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val scroll = ScrollView(this)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val system = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(system.left, system.top, system.right, system.bottom)
            insets
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val margin = (16 * resources.displayMetrics.density).toInt()
            setPadding(margin, margin, margin, margin)
        }
        scroll.addView(content)
        setContentView(scroll)
        content.addView(TextView(this).apply { text = "Still Music"; textSize = 26f })
        content.addView(TextView(this).apply { text = "다운로드가 허용된 YouTube 영상 주소" })
        url = EditText(this).apply {
            hint = "https://www.youtube.com/watch?v=…"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
        }
        content.addView(url)
        download = button("이 기기에 MP3 저장") {
            val source = youtubeUrl(url.text.toString())
            if (source == null) status.text = "재생목록 주소가 아닌 개별 YouTube 영상 주소를 입력해 주세요."
            else work("기기에서 다운로드와 변환을 준비하는 중…") { downloadAudio(source) }
        }
        content.addView(download)
        importButton = button("내 파일 가져오기") { importPicker.launch(arrayOf("audio/*", "application/ogg")) }
        content.addView(importButton)
        status = TextView(this)
        content.addView(status)
        playing = TextView(this).apply { text = "재생할 곡을 선택하세요." }
        content.addView(playing)
        val controls = LinearLayout(this)
        controls.addView(button("이전") { controller?.seekToPreviousMediaItem() })
        controls.addView(button("재생 / 정지") {
            controller?.let { if (it.isPlaying) it.pause() else if (it.mediaItemCount > 0) it.play() }
        })
        controls.addView(button("다음") { controller?.seekToNextMediaItem() })
        content.addView(controls)
        content.addView(button("현재 MP3 내보내기") {
            val name = controller?.currentMediaItem?.mediaId
            val source = name?.let { File(library, it) }
            if (!working && source?.isFile == true && source.extension == "mp3") {
                exportTrack = source
                exportPicker.launch(source.name)
            } else status.text = "재생할 MP3를 선택한 뒤 다시 시도하세요."
        })
        val filter = button("내 재생목록 보기") { }
        filter.setOnClickListener {
            playlistOnly = !playlistOnly
            filter.text = if (playlistOnly) "전체 보관함 보기" else "내 재생목록 보기"
            render()
        }
        content.addView(filter)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(list)
        render()
        val token = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        val future = MediaController.Builder(this, token).buildAsync()
        controllerFuture = future
        future.addListener({
            if (!isDestroyed) runCatching { future.get() }.onSuccess { connected ->
                controller = connected
                connected.addListener(object : Player.Listener {
                    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                        playing.text = mediaItem?.mediaMetadata?.title ?: "재생할 곡을 선택하세요."
                    }
                })
                playing.text = connected.currentMediaItem?.mediaMetadata?.title ?: "재생할 곡을 선택하세요."
            }.onFailure { status.text = "재생 서비스를 열지 못했습니다." }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { action() }
    }

    private fun work(message: String, task: () -> String) {
        if (working) return
        working = true
        download.isEnabled = false
        importButton.isEnabled = false
        status.text = message
        executor.execute {
            val result = runCatching(task).getOrElse { "작업 실패 · ${it.localizedMessage.orEmpty().take(320)}" }
            runOnUiThread {
                if (!isDestroyed) {
                    working = false
                    download.isEnabled = true
                    importButton.isEnabled = true
                    status.text = result
                    render()
                }
            }
        }
    }

    private fun savedPlaylist(): List<String> = runCatching {
        val array = JSONArray(prefs.getString("playlist", "[]"))
        List(array.length()) { array.getString(it) }
    }.getOrDefault(emptyList())

    private fun render() {
        val all = library.listFiles().orEmpty().filter { it.isFile && it.extension.lowercase() in extensions }.sortedBy { it.name.lowercase() }
        val saved = savedPlaylist()
        val byName = all.associateBy { it.name }
        val visible = if (playlistOnly) saved.mapNotNull(byName::get) else all
        list.removeAllViews()
        if (visible.isEmpty()) list.addView(TextView(this).apply { text = "저장된 곡이 없습니다." })
        visible.forEachIndexed { index, track ->
            val row = LinearLayout(this)
            row.addView(button(track.nameWithoutExtension) {
                val player = controller
                if (player == null) {
                    status.text = "재생 서비스를 연결하는 중입니다. 잠시 뒤 다시 눌러 주세요."
                } else {
                    val queue = visible.map { file ->
                        MediaItem.Builder().setUri(Uri.fromFile(file)).setMediaId(file.name)
                            .setMediaMetadata(MediaMetadata.Builder().setTitle(file.nameWithoutExtension).build()).build()
                    }
                    player.setMediaItems(queue, index, 0L)
                    player.prepare()
                    player.play()
                }
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            val included = track.name in saved
            row.addView(button(if (included) "목록에서 빼기" else "목록에 넣기") {
                val updated = if (included) saved - track.name else saved + track.name
                prefs.edit().putString("playlist", JSONArray(updated).toString()).apply()
                render()
            })
            list.addView(row)
        }
    }

    private fun importAudio(uri: Uri) {
        val original = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        } ?: ("audio." + when (contentResolver.getType(uri)) {
            "audio/mpeg" -> "mp3"
            "audio/mp4", "audio/x-m4a" -> "m4a"
            else -> throw IllegalArgumentException("지원하지 않는 오디오 형식입니다.")
        })
        val ext = original.substringAfterLast('.', "").lowercase()
        require(ext in extensions) { "지원하지 않는 오디오 형식입니다." }
        contentResolver.openInputStream(uri)?.use { input ->
            save(original.substringBeforeLast('.'), ext) { output ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val size = input.read(buffer)
                    if (size < 0) break
                    total += size
                    require(total <= maxBytes) { "200MB 이하의 파일을 선택하세요." }
                    output.write(buffer, 0, size)
                }
                require(total > 0) { "빈 오디오 파일입니다." }
            }
        } ?: error("파일을 열 수 없습니다.")
    }

    private fun save(title: String, ext: String, writer: (java.io.OutputStream) -> Unit): File {
        val safe = title.replace(Regex("[\\p{Cntrl}/\\\\:*?\"<>|]"), "_").trim(' ', '.').take(50).ifBlank { "Still Music" }
        val destination = File(library, "$safe-${UUID.randomUUID().toString().take(8)}.$ext")
        val staged = File.createTempFile("import-", ".part", library)
        try {
            staged.outputStream().use(writer)
            check(staged.renameTo(destination)) { "보관함에 파일을 저장하지 못했습니다." }
        } finally {
            staged.delete()
        }
        return destination
    }

    private fun downloadAudio(source: String): String {
        if (!engineReady) {
            YoutubeDL.init(applicationContext)
            FFmpeg.init(applicationContext)
            engineReady = true
        }
        val folder = File(cacheDir, "job-${UUID.randomUUID()}").apply { check(mkdirs()) }
        try {
            val request = YoutubeDLRequest(source)
            request.addOption("--ignore-config")
            request.addOption("--no-playlist")
            request.addOption("--socket-timeout", "15")
            request.addOption("--retries", "1")
            request.addOption("--max-filesize", "200M")
            request.addOption("--format", "bestaudio/best")
            request.addOption("--extract-audio")
            request.addOption("--audio-format", "mp3")
            request.addOption("--audio-quality", "192K")
            request.addOption("--output", File(folder, "%(title).100B [%(id)s].%(ext)s").path)
            YoutubeDL.execute(request)
            val result = folder.listFiles().orEmpty().singleOrNull { it.isFile && it.extension == "mp3" && it.length() > 0 }
                ?: error("새로 생성된 MP3 파일이 없습니다.")
            val saved = save(result.nameWithoutExtension, "mp3") { output -> result.inputStream().use { it.copyTo(output) } }
            return "저장 완료 · ${saved.nameWithoutExtension}"
        } finally {
            folder.deleteRecursively()
        }
    }

    private fun youtubeUrl(value: String): String? = runCatching {
        val link = Uri.parse(value.trim())
        if (link.scheme != "https" || link.userInfo != null || link.port != -1) return null
        val segments = link.pathSegments
        val id = when (link.host) {
            "youtu.be" -> segments.singleOrNull()
            "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com" -> when {
                segments == listOf("watch") -> link.getQueryParameter("v")
                segments.size == 2 && segments[0] in setOf("shorts", "live", "embed") -> segments[1]
                else -> null
            }
            else -> null
        }
        id?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{11}")) }?.let { "https://www.youtube.com/watch?v=$it" }
    }.getOrNull()

    override fun onDestroy() {
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controller = null
        executor.shutdown()
        super.onDestroy()
    }
}
