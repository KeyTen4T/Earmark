package app.earmark.surround

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.PowerManager
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileNotFoundException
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
 * It is the app's only native module of its own, so four small things unrelated to surround live here as
 * well: `wait`, the Wi-Fi watch, `copyInto` and the light touches (`touch`, `brush`).
 */
class EarmarkSurroundModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("EarmarkSurround")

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

        OnStartObserving("onNetwork") { watchNetwork() }
        OnStopObserving("onNetwork") { unwatchNetwork() }
        OnDestroy { unwatchNetwork() }
    }

    private var watch: ConnectivityManager.NetworkCallback? = null
    private var lastWifi: Boolean? = null

    private fun connectivity() =
        appContext.reactContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    /** A cable counts: what matters is that it is not the mobile network. */
    private fun NetworkCapabilities?.isWifi(): Boolean = this != null &&
        (hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))

    @Synchronized
    private fun report(wifi: Boolean) {
        if (lastWifi == wifi) return
        lastWifi = wifi
        sendEvent("onNetwork", mapOf("wifi" to wifi))
    }

    @Synchronized
    private fun watchNetwork() {
        if (watch != null) return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
                report(capabilities.isWifi())

            override fun onLost(network: Network) = report(false)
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
        lastWifi = null
        try { connectivity()?.unregisterNetworkCallback(callback) } catch (_: RuntimeException) { }
    }
}
