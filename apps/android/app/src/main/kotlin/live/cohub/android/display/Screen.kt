package live.cohub.android.display

import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import android.util.Log
import android.view.Surface
import androidx.annotation.RequiresApi
import androidx.core.graphics.createBitmap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.ByteArrayOutputStream
import kotlin.math.abs

private const val TAG = "CohubDisplay"

data class Capture(val mimeType: String, val base64: String, val width: Int, val height: Int)

data class ScreenSize(val width: Int, val height: Int, val densityDpi: Int)

data class StreamTarget(val bitrate: Int = Screen.DEFAULT_BITRATE, val fps: Int = Screen.FPS, val maxSize: Int = Screen.MAX_STREAM_EDGE)

interface StreamSink {
    fun sample(data: ByteArray, length: Int, ptsUs: Long, key: Boolean)
    fun ended(error: DisplayError?)
}

@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
internal class Screen(
    val id: String,
    val displayId: Int,
    size: ScreenSize,
    private val source: ScreenSource,
    private val changes: FrameChanges,
) {
    private val captures = Mutex()
    private val lock = Any()
    private val sinks = mutableMapOf<StreamSink, StreamTarget>()
    private var encoder: ScreenEncoder? = null
    private var stream: IBinder? = null
    private var watch: IBinder? = null
    @Volatile private var released = false

    @Volatile var size: ScreenSize = size
        private set

    val agent: Boolean get() = displayId != android.view.Display.DEFAULT_DISPLAY

    val recording: Boolean get() = source.recording

    val streaming: Boolean get() = synchronized(lock) { sinks.isNotEmpty() }

    fun mirror(surface: Surface, width: Int, height: Int, background: Boolean = false): IBinder {
        if (released) throw DisplayError(DisplayError.UNAVAILABLE, "the screen is gone")
        return try {
            source.mirror(surface, width, height, background)
        } catch (error: DisplayError) {
            throw error
        } catch (error: Exception) {
            throw DisplayError(DisplayError.FAILED, error.message ?: "the phone could not mirror the screen")
        }
    }

    fun unmirror(token: IBinder) = source.unmirror(token)

    fun watch(on: Boolean) {
        changes.reporting = on
        if (agent) return
        synchronized(lock) {
            watch?.let(::unmirror)
            watch = if (on && !released) changes.size(size).let { (width, height) -> mirror(changes.surface, width, height, background = true) } else null
        }
    }

    fun subscribe(sink: StreamSink, target: StreamTarget) {
        try {
            synchronized(lock) {
                if (released) throw DisplayError(DisplayError.UNAVAILABLE, "the screen is gone")
                sinks[sink] = target
                try {
                    followTargets()
                } catch (error: Exception) {
                    sinks.remove(sink)
                    throw error
                }
                encoder?.requestKeyFrame()
            }
        } catch (error: DisplayError) {
            throw error
        } catch (error: Exception) {
            Log.w(TAG, "Encoder could not start", error)
            failEncoder()
            throw DisplayError(DisplayError.FAILED, "the video encoder could not start: ${error.message}")
        }
    }

    fun unsubscribe(sink: StreamSink) = retarget { sinks.remove(sink) != null }

    fun update(sink: StreamSink, change: (StreamTarget) -> StreamTarget) = retarget {
        val target = sinks[sink] ?: return@retarget false
        sinks[sink] = change(target)
        true
    }

    private fun retarget(change: () -> Boolean) {
        val failed = synchronized(lock) {
            if (!change()) return
            if (sinks.isEmpty()) stopEncoder()
            encoder != null && runCatching { followTargets() }.onFailure { Log.w(TAG, "Encoder could not start", it) }.isFailure
        }
        if (failed) failEncoder()
    }

    fun requestKeyFrame() {
        synchronized(lock) { encoder?.requestKeyFrame() }
    }

    /** Follows the viewer that needs the least. An encoder keeps its size and frame rate, so new ones start it anew. */
    private fun followTargets() {
        val bitrate = sinks.values.minOf { it.bitrate }.coerceIn(MIN_BITRATE, MAX_BITRATE)
        val fps = sinks.values.minOf { it.fps }.coerceIn(1, FPS)
        val (width, height) = fit(size.width, size.height, sinks.values.minOf { it.maxSize }.coerceIn(1, MAX_STREAM_EDGE), align = 16)
        val current = encoder
        if (current != null && current.width == width && current.height == height && current.fps == fps) {
            current.setBitrate(bitrate)
            return
        }
        stopEncoder()
        startEncoder(width, height, bitrate, fps)
    }

    private fun startEncoder(width: Int, height: Int, bitrate: Int, fps: Int) {
        val created = ScreenEncoder(width, height, bitrate, fps, ::fanOut) { error ->
            Log.w(TAG, "Encoder failed", error)
            failEncoder()
        }
        val token = try {
            mirror(created.surface, width, height)
        } catch (error: DisplayError) {
            created.release()
            throw error
        }
        encoder = created
        stream = token
    }

    private fun stopEncoder() {
        stream?.let(::unmirror)
        stream = null
        encoder?.release()
        encoder = null
    }

    private fun failEncoder() {
        val ended = synchronized(lock) {
            sinks.keys.toList().also {
                sinks.clear()
                stopEncoder()
            }
        }
        ended.forEach { it.ended(DisplayError(DisplayError.FAILED, "the video encoder failed")) }
    }

    private fun fanOut(data: ByteArray, length: Int, ptsUs: Long, key: Boolean) {
        val targets = synchronized(lock) { sinks.keys.toList() }
        for (sink in targets) sink.sample(data, length, ptsUs, key)
    }

    suspend fun capture(format: String, quality: Int, maxSize: Int): Capture = captures.withLock {
        val (width, height) = fit(size.width, size.height, maxSize)
        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        val frame = CompletableDeferred<Bitmap>()
        reader.setOnImageAvailableListener({ source ->
            val image = source.acquireLatestImage() ?: return@setOnImageAvailableListener
            image.use {
                val plane = it.planes[0]
                val padded = createBitmap(plane.rowStride / plane.pixelStride, it.height)
                padded.copyPixelsFromBuffer(plane.buffer)
                val bitmap = if (padded.width == it.width) padded else Bitmap.createBitmap(padded, 0, 0, it.width, it.height).also { padded.recycle() }
                if (!frame.complete(bitmap)) bitmap.recycle()
            }
        }, FrameChanges.handler)
        val token = try {
            mirror(reader.surface, width, height)
        } catch (error: DisplayError) {
            FrameChanges.close(reader)
            throw error
        }
        try {
            val bitmap = withTimeout(CAPTURE_TIMEOUT_MS) { frame.await() }
            withContext(Dispatchers.Default) { encode(bitmap, format, quality) }
        } catch (_: TimeoutCancellationException) {
            throw DisplayError(DisplayError.FAILED, "the screen produced no frame")
        } finally {
            unmirror(token)
            FrameChanges.close(reader)
        }
    }

    private fun encode(bitmap: Bitmap, format: String, quality: Int): Capture {
        val out = ByteArrayOutputStream(bitmap.width * bitmap.height / 4)
        val png = format == "png"
        bitmap.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, quality, out)
        val capture = Capture(if (png) "image/png" else "image/jpeg", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), bitmap.width, bitmap.height)
        bitmap.recycle()
        return capture
    }

    fun resize(next: ScreenSize) {
        retarget {
            if (released || next == size) return@retarget false
            size = next
            watch?.let {
                unmirror(it)
                watch = runCatching { changes.size(next).let { (width, height) -> mirror(changes.surface, width, height, background = true) } }.getOrNull()
            }
            true
        }
    }

    fun release() {
        val ended = synchronized(lock) {
            if (released) return
            released = true
            watch?.let(::unmirror)
            watch = null
            sinks.keys.toList().also {
                sinks.clear()
                stopEncoder()
            }
        }
        ended.forEach { it.ended(null) }
        source.release()
        changes.close()
    }

    companion object {
        const val FPS = 30
        const val DEFAULT_BITRATE = 2_000_000
        const val MIN_BITRATE = 150_000
        const val MAX_BITRATE = 8_000_000
        const val MAX_STREAM_EDGE = 1920
        private const val CAPTURE_TIMEOUT_MS = 2_000L

        fun fit(width: Int, height: Int, limit: Int, align: Int = 2): Pair<Int, Int> {
            val scale = if (limit > 0 && maxOf(width, height) > limit) limit.toDouble() / maxOf(width, height) else 1.0
            fun aligned(value: Int) = ((value * scale).toInt() / align * align).coerceAtLeast(align)
            return aligned(width) to aligned(height)
        }
    }
}

@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
internal class FrameChanges(size: ScreenSize, private val onChanged: () -> Unit) {
    private val dimensions = size(size)
    private val reader = ImageReader.newInstance(dimensions.first, dimensions.second, PixelFormat.RGBA_8888, 2)
    private var baseline: ByteArray? = null
    @Volatile var reporting = false

    val surface: Surface get() = reader.surface

    init {
        reader.setOnImageAvailableListener({ source ->
            val image = source.acquireLatestImage() ?: return@setOnImageAvailableListener
            val grey = image.use {
                val plane = it.planes[0]
                val buffer = plane.buffer
                ByteArray(it.width * it.height) { index ->
                    val offset = (index / it.width) * plane.rowStride + (index % it.width) * plane.pixelStride
                    ((buffer.get(offset).toInt() and 0xff) * 77 + (buffer.get(offset + 1).toInt() and 0xff) * 150 + (buffer.get(offset + 2).toInt() and 0xff) * 29 ushr 8).toByte()
                }
            }
            val last = baseline
            if (last == null || differs(last, grey)) {
                baseline = grey
                if (last != null && reporting) onChanged()
            }
        }, handler)
    }

    fun size(screen: ScreenSize): Pair<Int, Int> =
        THUMB_WIDTH to (screen.height * THUMB_WIDTH / screen.width.coerceAtLeast(1)).coerceAtLeast(1)

    private fun differs(a: ByteArray, b: ByteArray): Boolean {
        if (a.size != b.size) return true
        var changed = 0
        for (i in a.indices) if (abs((a[i].toInt() and 0xff) - (b[i].toInt() and 0xff)) > LEVELS) changed++
        return changed > a.size * SHARE
    }

    fun close() = close(reader)

    companion object {
        private const val THUMB_WIDTH = 96
        private const val LEVELS = 24
        private const val SHARE = 0.004
        private val thread = HandlerThread("cohub-frames").apply { start() }
        val handler = Handler(thread.looper)

        /** Readers here read frames on this thread; closing one under a frame being read kills the app. */
        fun close(reader: ImageReader) {
            handler.post(reader::close)
        }
    }
}
