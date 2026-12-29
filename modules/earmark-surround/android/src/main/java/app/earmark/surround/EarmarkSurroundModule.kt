package app.earmark.surround

import android.app.NotificationManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Environment
import android.os.PowerManager
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Minimal Expo module whose only purpose is to make autolinking include this module's Android
 * library and to expose the surround status to JavaScript.
 *
 * `encoderSelfTest()` encodes one frame of silence and returns the frame's byte count.
 * `outputMode()` returns the path chosen by the most recently configured audio sink: "ac3",
 * "pcm" or "idle". The app's JavaScript does not call either yet.
 *
 * It is the app's only native module of its own, so small things unrelated to surround live here as
 * well: `wait`, the Wi-Fi watch, `copyInto`, the shared folder (`shared…`), the light touches (`touch`, `brush`) and the
 * page that can be pulled down (`PullPage`), the pages that curl (`PageCurl`), the text sized by pinching (`PinchText`), and what goes on without the app being open (`EarmarkJob.kt`).
 */
class EarmarkSurroundModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("EarmarkSurround")

        View(PullPage::class) {
            Events("onPullStart", "onPullEnd", "onFly", "onFlown")
            Prop("zones") { view: PullPage, ids: List<String> -> view.zones = ids }
            Prop("behind") { view: PullPage, id: String? -> view.behind = id }
            Prop("closeAt") { view: PullPage, dp: Double -> view.closeAt = dp }
            Prop("cover") { view: PullPage, id: String? -> view.cover = id }
            Prop("landing") { view: PullPage, id: String? -> view.landing = id }
            Prop("coverScale") { view: PullPage, scale: Double -> view.coverScale = scale }
            Prop("calm") { view: PullPage, calm: Boolean -> view.calm = calm }
        }

        View(PageCurl::class) {
            Events("onGrab", "onFlip", "onDrop", "onTurned")
            Prop("page") { view: PageCurl, id: String? -> view.page = id }
            Prop("before") { view: PageCurl, id: String? -> view.before = id }
            Prop("after") { view: PageCurl, id: String? -> view.after = id }
            Prop("dir") { view: PageCurl, dir: Int -> view.dir = dir }
            Prop("folded") { view: PageCurl, folded: Boolean -> view.folded = folded }
            Prop("side") { view: PageCurl, side: Int -> view.side = side }
            Prop("right") { view: PageCurl, right: Boolean -> view.right = right }
            Prop("turns") { view: PageCurl, turns: Boolean -> view.turns = turns }
            OnViewDidUpdateProps { view: PageCurl -> view.sync() }
        }

        View(PinchText::class) {
            Events("onPinchStart", "onPinch", "onPinchEnd")
            Prop("enabledHere") { view: PinchText, on: Boolean -> view.enabledHere = on }
            Prop("least") { view: PinchText, size: Double -> view.least = size }
            Prop("most") { view: PinchText, size: Double -> view.most = size }
            Prop("size") { view: PinchText, size: Double -> view.size = size }
        }

        Function("encoderSelfTest") {
            val encoder = Ac3Encoder.open(sampleRate = 48000, channels = 6, bitrateKbps = 640)
            try {
                val silence = ByteBuffer.allocateDirect(1536 * 6 * 2)
                val frame = ByteBuffer.allocateDirect(encoder.frameBytes)
                encoder.encode(silence, frame)
            } finally {
                encoder.close()
            }
        }

        Function("outputMode") {
            SurroundOutputMode.current
        }

        Function("setSurroundEnabled") { enabled: Boolean ->
            SurroundSettings.surroundEnabled = enabled
        }

        // React Native stops
        // JavaScript timers in the background, and a stream that failed has to be retried there. The wake lock
        // keeps the phone awake through the wait and the start of the reload; it always lets go by itself.
        AsyncFunction("wait") Coroutine { ms: Long ->
            val bounded = ms.coerceIn(0L, 60_000L)
            val power = appContext.reactContext?.getSystemService(Context.POWER_SERVICE) as? PowerManager
            power?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Earmark:reconnect")?.apply {
                setReferenceCounted(false)
                acquire(bounded + 10_000L)
            }
            delay(bounded)
        }

        // Copies one file's bytes into an existing one, for "Save files to a folder", and answers how many there
        // were. expo-file-system's own copy deletes a file in a picked folder before writing to it, and then fails.
        AsyncFunction("copyInto") Coroutine { from: String, to: String ->
            withContext(Dispatchers.IO) {
                val resolver = appContext.reactContext?.contentResolver ?: throw FileNotFoundException("the app is closing")
                val input = resolver.openInputStream(Uri.parse(from)) ?: throw FileNotFoundException("the file can't be read")
                input.use { source ->
                    val output = resolver.openOutputStream(Uri.parse(to), "w") ?: throw FileNotFoundException("the folder can't be written to")
                    output.use { source.copyTo(it, 256 * 1024).toDouble() }
                }
            }
        }

        // The folder of downloads other apps can open too (src/downloads/shared-folder.ts).
        Function("sharedFolder") { sharedRoot()?.let { Uri.fromFile(it).toString() } }

        Function("sharedBegin") { uri: String ->
            val file = inShared(uri)
            file.parentFile?.mkdirs()
            FileOutputStream(file).close()
            true
        }

        Function("sharedMove") { from: String, to: String -> inShared(from).renameTo(inShared(to)) }

        AsyncFunction("sharedCopy") Coroutine { from: String, to: String ->
            withContext(Dispatchers.IO) {
                val source = File(Uri.parse(from).path ?: throw FileNotFoundException("the file can't be read"))
                val target = inShared(to)
                target.parentFile?.mkdirs()
                source.inputStream().use { input ->
                    FileOutputStream(target).use { output ->
                        input.copyTo(output, 1024 * 1024)
                        // The original is deleted next, so the copy must be on the disk, not only on its way.
                        output.fd.sync()
                    }
                }
                target.length().toDouble()
            }
        }

        // Work that goes on without the app being open: src/background.ts and EarmarkJob.kt.
        Function("downloadsKeep") { any: Boolean, active: Boolean -> appContext.reactContext?.let { Downloads.keep(it.applicationContext, any, active) } }
        Function("downloadsNote") { title: String, text: String, percent: Int -> appContext.reactContext?.let { Downloads.note(it.applicationContext, title, text, percent) } }
        Function("downloadsDone") { appContext.reactContext?.let { Downloads.done(it.applicationContext) } }
        Function("readyCheckIn") { ms: Double -> appContext.reactContext?.let { ReadyCheck.checkIn(it.applicationContext, ms.toLong()) } }
        Function("notify") { key: String, title: String, text: String -> appContext.reactContext?.let { Notes.event(it.applicationContext, key, title, text) } }
        Function("canNotify") {
            (appContext.reactContext?.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.areNotificationsEnabled() ?: true
        }

        // Makes sure of what a download has written, so it can go on from there even after a power cut.
        AsyncFunction("syncFile") Coroutine { uri: String ->
            withContext(Dispatchers.IO) {
                RandomAccessFile(File(Uri.parse(uri).path ?: throw FileNotFoundException("no such file")), "r").use {
                    val written = it.length()
                    it.fd.sync()
                    written.toDouble()
                }
            }
        }

        AsyncFunction("touch") { bump: Boolean ->
            appContext.reactContext?.let { LightTouch.play(it, bump) } ?: false
        }

        AsyncFunction("brush") {
            appContext.reactContext?.let { LightTouch.brush(it) } ?: false
        }

        // Downloads wait for Wi-Fi unless the listener says otherwise.
        Events("onNetwork")

        Function("onWifi") {
            connectivity()?.let { it.getNetworkCapabilities(it.activeNetwork).isWifi() } ?: true
        }

        Function("isOnline") {
            connectivity()?.let { it.getNetworkCapabilities(it.activeNetwork).isUsable() } ?: true
        }

        OnStartObserving("onNetwork") { watchNetwork() }
        OnStopObserving("onNetwork") { unwatchNetwork() }
        OnDestroy { unwatchNetwork() }
    }

    /** Only on the phone's own storage: a card can be taken out, and has its own free space. */
    private fun sharedRoot(): File? {
        @Suppress("DEPRECATION") // Deprecated in favour of MediaStore, which has no plain files.
        val root = appContext.reactContext?.externalMediaDirs?.firstOrNull() ?: return null
        val usable = Environment.getExternalStorageState(root) == Environment.MEDIA_MOUNTED &&
            Environment.isExternalStorageEmulated(root)
        return if (usable) root.canonicalFile else null
    }

    private fun inShared(uri: String): File {
        val root = sharedRoot() ?: throw FileNotFoundException("the shared folder is not there")
        val file = File(Uri.parse(uri).path ?: "").canonicalFile
        if (!file.path.startsWith(root.path + "/")) throw FileNotFoundException("not in the shared folder")
        return file
    }

    private var watch: ConnectivityManager.NetworkCallback? = null
    private var last: Pair<Boolean, Boolean>? = null

    private fun connectivity() =
        appContext.reactContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    /** A cable counts: what matters is that it is not the mobile network. */
    private fun NetworkCapabilities?.isWifi(): Boolean = this != null &&
        (hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))

    private fun NetworkCapabilities?.isUsable(): Boolean =
        this != null && hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)

    @Synchronized
    private fun report(capabilities: NetworkCapabilities?) {
        val now = Pair(capabilities.isWifi(), capabilities.isUsable())
        if (last == now) return
        last = now
        sendEvent("onNetwork", mapOf("wifi" to now.first, "online" to now.second))
    }

    @Synchronized
    private fun watchNetwork() {
        if (watch != null) return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
                report(capabilities)

            override fun onLost(network: Network) = report(null)

            // The phone went to sleep, or woke up: the network is there, but not for this app.
            override fun onBlockedStatusChanged(network: Network, blocked: Boolean) =
                report(if (blocked) null else connectivity()?.getNetworkCapabilities(network))
        }
        try {
            connectivity()?.registerDefaultNetworkCallback(callback)
            watch = callback
        } catch (_: RuntimeException) {
            // Too many callbacks, or not allowed: the state is still read when the app asks.
        }
    }

    @Synchronized
    private fun unwatchNetwork() {
        val callback = watch ?: return
        watch = null
        last = null
        try { connectivity()?.unregisterNetworkCallback(callback) } catch (_: RuntimeException) { }
    }
}
