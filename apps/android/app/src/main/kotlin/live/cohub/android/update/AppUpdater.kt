package live.cohub.android.update

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.IntentCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import live.cohub.android.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest

class AppUpdater(
    private val context: Context,
    private val http: OkHttpClient,
    private val scope: CoroutineScope,
    private val channel: UpdateChannel,
) : AppUpdates {
    private class Ready(val version: String, val file: File)

    private val directory = File(context.cacheDir, "updates")
    private val state = MutableStateFlow(AppUpdate(BuildConfig.VERSION_NAME, null))
    override val status: StateFlow<AppUpdate> = state.asStateFlow()

    @Volatile
    private var ready: Ready? = null
    private var checkedAt: Long? = null
    private var checking: Job? = null

    override suspend fun checkPeriodically() {
        while (true) {
            val wait = checkedAt?.let { it + CHECK_INTERVAL_MS - SystemClock.elapsedRealtime() } ?: 0L
            if (wait > 0) {
                delay(wait)
            } else {
                checkedAt = SystemClock.elapsedRealtime()
                if (checking?.isActive != true) {
                    checking = scope.launch(Dispatchers.IO) {
                        runCatching { refresh() }.onFailure { Log.w(TAG, "Update check failed", it) }
                    }
                }
            }
        }
    }

    override suspend fun install(): Boolean = withContext(Dispatchers.IO) {
        val update = ready ?: return@withContext false
        if (!update.file.isFile) {
            settle(null)
            return@withContext false
        }
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(update.file.length())
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite(update.file.name, 0, update.file.length()).use { output ->
                    update.file.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
                session.commit(outcome(id))
            }
        } catch (error: Exception) {
            installer.abandonSession(id)
            throw error
        }
        true
    }

    private fun refresh() {
        val latest = http.newCall(Request.Builder().url(channel.manifestUrl).build()).execute().use { response ->
            if (!response.isSuccessful) throw IOException("${channel.manifestUrl} answered ${response.code}")
            channel.read(response.body.string()) ?: throw IOException("${channel.manifestUrl} is not an update for this channel")
        }
        if (!latest.isNewerThan(BuildConfig.VERSION_CODE.toLong())) return settle(null)
        val apk = File(directory, "cohub-${latest.versionCode}.apk")
        if (ready?.file == apk && apk.isFile) return
        val kept = apk.isFile && apk.inputStream().use { latest.matches(apk.length(), sha256(it)) }
        if (!kept) download(latest, apk)
        settle(Ready(latest.version, apk))
    }

    private fun download(update: UpdateManifest, apk: File) {
        directory.mkdirs()
        val partial = File(directory, "${apk.name}.part")
        try {
            val digest = http.newCall(Request.Builder().url(update.url).build()).execute().use { response ->
                if (!response.isSuccessful) throw IOException("${update.url} answered ${response.code}")
                partial.outputStream().use { sha256(response.body.byteStream(), it, limit = update.size) }
            }
            if (!update.matches(partial.length(), digest)) throw IOException("${update.url} does not match its manifest")
            if (!partial.renameTo(apk)) throw IOException("Could not keep ${apk.name}")
        } finally {
            partial.delete()
        }
    }

    private fun settle(next: Ready?) {
        directory.listFiles()?.filter { it != next?.file }?.forEach { it.delete() }
        ready = next
        state.value = AppUpdate(BuildConfig.VERSION_NAME, next?.version)
    }

    private fun outcome(session: Int): IntentSender {
        // The installer writes its result into the intent, so it has to stay mutable.
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val intent = Intent(context, InstallReceiver::class.java)
        return PendingIntent.getBroadcast(context, session, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutable).intentSender
    }

    class InstallReceiver : BroadcastReceiver() {
        @SuppressLint("UnsafeIntentLaunch")
        override fun onReceive(context: Context, intent: Intent) {
            when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java) ?: return
                    runCatching { context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                        .onFailure { Log.w(TAG, "Could not ask to install the update", it) }
                }
                PackageInstaller.STATUS_SUCCESS -> Unit
                else -> Log.w(TAG, "Update not installed ($status): ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
            }
        }
    }

    private companion object {
        const val TAG = "CohubUpdate"
        const val CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000L
    }
}

private fun sha256(input: InputStream, output: OutputStream? = null, limit: Long = Long.MAX_VALUE): ByteArray {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var total = 0L
    var read = input.read(buffer)
    while (read >= 0) {
        total += read
        if (total > limit) throw IOException("Larger than the $limit bytes expected")
        digest.update(buffer, 0, read)
        output?.write(buffer, 0, read)
        read = input.read(buffer)
    }
    return digest.digest()
}
