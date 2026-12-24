package live.cohub.android.host

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import live.cohub.android.auth.AuthSession
import live.cohub.android.display.CohubPage
import live.cohub.android.display.DeviceDisplay
import live.cohub.android.display.DisplayRef
import live.cohub.android.files.FileSaver
import live.cohub.android.files.FileStreams
import live.cohub.android.runtime.DeviceRuntime
import live.cohub.android.runtime.FolderUnavailable
import live.cohub.android.runtime.LocalWorkspaces
import live.cohub.android.runtime.RuntimeInstance
import live.cohub.android.runtime.WorkspaceUnavailable
import live.cohub.android.runtime.toJson
import live.cohub.android.update.AppUpdates
import java.util.UUID

/**
 * Answers `cohub.host.v1` requests from the web surface.
 *
 * Uses `WebViewCompat.addWebMessageListener` rather than a `@JavascriptInterface`
 * object: it is confined to the Cohub origin, whereas a JavaScript interface is
 * reachable from any script the WebView ever loads.
 *
 * Lint's `RequiresFeature` check cannot follow the guard from [attach] into the
 * reply helpers, so it is suppressed at class level.
 */
@SuppressLint("RequiresFeature")
class HostBridge(
    private val scope: CoroutineScope,
    private val auth: AuthSession,
    private val actions: HostActions,
    private val runtime: DeviceRuntime? = null,
    private val files: FileSaver? = null,
    private val display: DeviceDisplay? = null,
    private val workspaces: LocalWorkspaces? = null,
    private val pushToken: (suspend () -> String?)? = null,
    private val updates: AppUpdates? = null,
) {
    private val streaming = lazy {
        if (files != null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) FileStreams(files) else null
    }
    private val streams: FileStreams? by streaming

    private val supportedMethods by lazy {
        BASE_METHODS +
            (if (runtime != null) RUNTIME_METHODS else emptySet()) +
            (if (runtime != null && workspaces != null) setOf(HostProtocol.Methods.WORKSPACE_CALL) else emptySet()) +
            (if (runtime != null && display != null) DISPLAY_METHODS else emptySet()) +
            (if (files != null) setOf(HostProtocol.Methods.FILES_SAVE, HostProtocol.Methods.FILES_REVEAL) else emptySet()) +
            (if (streams != null) STREAM_METHODS else emptySet()) +
            (if (pushToken != null) setOf(HostProtocol.Methods.NOTIFICATIONS_SUBSCRIBE) else emptySet()) +
            (if (updates != null) UPDATE_METHODS else emptySet())
    }

    @Volatile
    private var replyProxy: JavaScriptReplyProxy? = null

    /** Returns false when this device's WebView cannot host a bridge. */
    fun attach(webView: WebView, allowedOrigin: Uri): Boolean {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false
        attachListener(webView, allowedOrigin)
        return true
    }

    private fun attachListener(webView: WebView, allowedOrigin: Uri) {
        WebViewCompat.addWebMessageListener(
            webView,
            HostProtocol.GLOBAL,
            setOf(allowedOrigin.toString()),
            object : WebViewCompat.WebMessageListener {
                override fun onPostMessage(
                    view: WebView,
                    message: WebMessageCompat,
                    sourceOrigin: Uri,
                    isMainFrame: Boolean,
                    proxy: JavaScriptReplyProxy,
                ) {
                    // Only the top-level Cohub surface may drive native behaviour.
                    if (!isMainFrame) return
                    replyProxy = proxy
                    if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                        streams?.receive(message.arrayBuffer)
                    } else {
                        message.data?.let { handle(it, proxy) }
                    }
                }
            },
        )
    }

    fun onNewDocument() {
        if (streaming.isInitialized()) streams?.cancelAll()
    }

    private fun handle(data: String, proxy: JavaScriptReplyProxy) {
        val request = BridgeRequest.parse(data) ?: return
        val id = request.id
        val method = request.method
        val params = request.fields

        // Unknown methods answer `unsupported` rather than staying silent, so the
        // web side falls back to its browser path instead of waiting.
        if (method !in supportedMethods) {
            replyError(proxy, id, HostProtocol.Errors.UNSUPPORTED, "Unsupported method: $method")
            return
        }

        scope.launch {
            runCatching {
                auth.load()
                dispatch(method, id, params)
            }
                .onSuccess { result -> reply(proxy, id, result) }
                .onFailure { error ->
                    val code = when (error) {
                        is CancellationSignal -> HostProtocol.Errors.CANCELED
                        is WorkspaceUnavailable -> HostProtocol.Errors.UNAVAILABLE
                        else -> HostProtocol.Errors.FAILED
                    }
                    replyError(proxy, id, code, error.message ?: "Host call failed")
                }
        }
    }

    private suspend fun dispatch(method: String, id: String, params: JsonObject): JsonElement = when (method) {
        HostProtocol.Methods.HOST_DESCRIBE -> buildJsonObject {
            put("version", HostProtocol.VERSION)
            put("platform", HostValues.PLATFORM)
            put("hostId", actions.hostId())
            put(
                "capabilities",
                buildJsonArray {
                    HostCapabilities.advertised(runtime = runtime != null, files = files != null, display = display != null, fileStream = streams != null, push = pushToken != null, update = updates != null)
                        .forEach { add(JsonPrimitive(it)) }
                },
            )
        }

        HostProtocol.Methods.AUTH_GET_ACCESS_TOKEN -> {
            // Booleans arrive typed, not stringified.
            val forceRefresh = params["forceRefresh"]?.jsonPrimitive?.booleanOrNull == true
            auth.accessToken(forceRefresh)?.let(::JsonPrimitive) ?: JsonPrimitive(null as String?)
        }

        HostProtocol.Methods.AUTH_GET_SESSION_VERSION -> JsonPrimitive(auth.sessionVersion())

        HostProtocol.Methods.AUTH_GET_SESSION -> {
            val identity = auth.status()
            buildJsonObject {
                put("authenticated", identity.authenticated)
                put("userUuid", identity.userUuid)
                put("subject", identity.subject)
                // ID token claims never cross the bridge; the web side uses /api/me.
                put("email", null as String?)
            }
        }

        HostProtocol.Methods.AUTH_SIGN_IN -> {
            JsonPrimitive(actions.startSignIn(params.string("redirectPath"), params.string("provider")?.takeIf { it in SIGN_IN_PROVIDERS }))
        }

        HostProtocol.Methods.APP_SET_LOCALE -> {
            actions.setLocale(params.string("locale"))
            JsonPrimitive(true)
        }

        HostProtocol.Methods.AUTH_SIGN_OUT -> {
            actions.signOut()
            emit(HostProtocol.Events.AUTH_SIGNED_OUT)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.SHARE_TEXT -> {
            val text = params["text"]?.jsonPrimitive?.contentOrNull
                ?: throw IllegalArgumentException("share.text requires text")
            actions.shareText(text, params["title"]?.jsonPrimitive?.contentOrNull)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.NAVIGATION_OPEN_PATH -> {
            val path = params["path"]?.jsonPrimitive?.contentOrNull
                ?: throw IllegalArgumentException("navigation.openPath requires path")
            actions.openPath(path)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.CACHE_CLEAR -> {
            actions.clearCache(params["scope"]?.jsonPrimitive?.contentOrNull ?: "all")
            JsonPrimitive(true)
        }

        HostProtocol.Methods.APPEARANCE_SET -> {
            val color = params["backgroundColor"]?.jsonPrimitive?.contentOrNull?.let(HostValues::parseColor)
                ?: throw IllegalArgumentException("appearance.set requires a #rrggbb backgroundColor")
            actions.setAppearance(color)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.APP_READY -> {
            actions.appReady()
            JsonPrimitive(true)
        }

        HostProtocol.Methods.APP_ABOUT -> {
            actions.showAbout(params.string("web"))
            JsonPrimitive(true)
        }

        HostProtocol.Methods.APP_UPDATE_STATUS -> requireUpdates().status.value.toJson()

        HostProtocol.Methods.APP_UPDATE_APPLY -> JsonPrimitive(actions.applyUpdate())

        HostProtocol.Methods.HAPTICS_PERFORM -> {
            val kind = HostValues.Haptic.of(params.string("kind"))
                ?: throw IllegalArgumentException("haptics.perform requires a known kind")
            JsonPrimitive(actions.performHaptic(kind))
        }

        HostProtocol.Methods.FILES_SAVE -> {
            val saver = files ?: throw IllegalStateException("This device cannot save files")
            // Pages older than `files.progress` send no id.
            val fileId = params.string("id") ?: UUID.randomUUID().toString()
            val name = params.string("name") ?: throw IllegalArgumentException("files.save requires a name")
            val url = params.string("url")
            require(url == null || url.startsWith("https://")) { "files.save only downloads https URLs" }
            val saved = saver.save(fileId, name, params.string("mimeType"), url, params.string("data")) { received, total ->
                // Progress arrives on the IO thread; the reply proxy is main-thread only.
                scope.launch { emit(HostProtocol.Events.FILES_PROGRESS, progress(fileId, received, total)) }
            }
            saved(saved)
        }

        HostProtocol.Methods.FILES_WRITE_BEGIN -> {
            val streams = streams ?: throw IllegalStateException("This device cannot stream files")
            val fileId = params.string("id") ?: throw IllegalArgumentException("files.write.begin requires an id")
            val name = params.string("name") ?: throw IllegalArgumentException("files.write.begin requires a name")
            val size = params["size"]?.jsonPrimitive?.longOrNull ?: throw IllegalArgumentException("files.write.begin requires a size")
            val started = streams.begin(fileId, name, params.string("mimeType"), size) { received ->
                scope.launch { emit(HostProtocol.Events.FILES_PROGRESS, progress(fileId, received, size)) }
            }
            buildJsonObject {
                put("channel", started.channel)
                put("chunkBytes", started.chunkBytes)
                put("windowBytes", started.windowBytes)
            }
        }

        HostProtocol.Methods.FILES_WRITE_COMMIT -> {
            val streams = streams ?: throw IllegalStateException("This device cannot stream files")
            val saved = streams.commit(params.string("id") ?: throw IllegalArgumentException("files.write.commit requires an id"))
            saved(saved)
        }

        HostProtocol.Methods.FILES_WRITE_CANCEL -> {
            streams?.cancel(params.string("id") ?: throw IllegalArgumentException("files.write.cancel requires an id"))
            JsonPrimitive(true)
        }

        HostProtocol.Methods.FILES_REVEAL -> {
            val fileId = params.string("id") ?: throw IllegalArgumentException("files.reveal requires an id")
            JsonPrimitive(files?.open(fileId) == true)
        }

        HostProtocol.Methods.NAVIGATION_INTERCEPT_BACK -> {
            val enabled = params["enabled"]?.jsonPrimitive?.booleanOrNull
                ?: throw IllegalArgumentException("navigation.interceptBack requires enabled")
            actions.interceptBack(enabled)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.NAVIGATION_INTERCEPT_OPEN -> {
            actions.interceptOpen()
            JsonPrimitive(true)
        }

        HostProtocol.Methods.SHORTCUTS_PUSH -> {
            val id = params.string("id")?.takeIf { it.length <= 128 }
                ?: throw IllegalArgumentException("shortcuts.push requires an id")
            val label = params.string("label")?.trim()?.takeIf { it.isNotEmpty() && it.length <= 64 }
                ?: throw IllegalArgumentException("shortcuts.push requires a label")
            val path = params.string("path")?.takeIf { it.startsWith("/") && !it.startsWith("//") }
                ?: throw IllegalArgumentException("shortcuts.push requires an in-app path")
            actions.pushShortcut(id, label, path)
            JsonPrimitive(true)
        }

        HostProtocol.Methods.PERMISSIONS_STATUS -> actions.permissions().status()

        HostProtocol.Methods.PERMISSIONS_REQUEST -> JsonPrimitive(actions.permissions().request(requireKind(params)))

        HostProtocol.Methods.NOTIFICATIONS_SUBSCRIBE -> {
            val granted = actions.permissions().requestNotifications() == "granted"
            val token = if (granted) pushToken?.invoke() else null
            if (token == null) {
                JsonNull
            } else {
                buildJsonObject {
                    put("transport", "fcm")
                    put("token", token)
                }
            }
        }

        HostProtocol.Methods.PERMISSIONS_OPEN_SETTINGS -> JsonPrimitive(actions.permissions().openSettings(requireKind(params)))

        HostProtocol.Methods.SHARE_TAKE -> actions.takeShare()?.toJson() ?: JsonNull

        HostProtocol.Methods.SHARE_READ_FILE -> {
            val shareId = params.string("id") ?: throw IllegalArgumentException("share.readFile requires an id")
            val index = params["index"]?.jsonPrimitive?.intOrNull ?: throw IllegalArgumentException("share.readFile requires an index")
            buildJsonObject { put("data", actions.readSharedFile(shareId, index)) }
        }

        HostProtocol.Methods.RUNTIME_LIST -> requireRuntime().instances.value.toJson()

        HostProtocol.Methods.RUNTIME_BROWSE -> {
            requireStorageAccess()
            try {
                requireRuntime().browse(params["path"]?.jsonPrimitive?.contentOrNull).toJson()
            } catch (error: FolderUnavailable) {
                throw IllegalArgumentException("Folder unavailable: ${error.message}")
            }
        }

        HostProtocol.Methods.RUNTIME_START -> {
            val spaceId = requireSpaceId(params)
            val root = params["root"]?.jsonPrimitive?.contentOrNull
                ?: throw IllegalArgumentException("runtime.start requires a folder")
            requireStorageAccess()
            actions.permissions().requestNotifications()
            val refused = requireRuntime().start(spaceId, root)
            JsonObject(requireRuntime().instances.value.toJson() + ("refused" to JsonPrimitive(refused)))
        }

        HostProtocol.Methods.RUNTIME_STOP -> {
            requireRuntime().stop(requireSpaceId(params))
            requireRuntime().instances.value.toJson()
        }

        HostProtocol.Methods.DISPLAY_STATUS -> requireDisplay().current().toJson()

        HostProtocol.Methods.DISPLAY_SHARE -> {
            val spaceId = requireSpaceId(params)
            val serving = requireRuntime().instances.value.any { it.spaceId == spaceId && isRunning(it.state) }
            if (!serving) throw IllegalStateException("This device does not serve that Space")
            val display = requireDisplay()
            if (display.phone.helper.value != null) {
                display.share(spaceId).toJson()
            } else {
                val grant = actions.requestScreenCapture() ?: throw CancellationSignal("Screen recording was not allowed")
                display.awaitShare(spaceId) { actions.startSharing(spaceId, grant) }.toJson()
            }
        }

        HostProtocol.Methods.DISPLAY_SETUP -> {
            val display = requireDisplay()
            actions.permissions().requestLocalNetwork()
            val phone = display.phone.setup()
            if (phone.guiding) actions.openPhoneControlSettings(display.phone.settingsIntent())
            display.current().copy(phoneControl = phone).toJson()
        }

        HostProtocol.Methods.DISPLAY_PAIR -> {
            val display = requireDisplay()
            val code = params.string("code")?.takeIf(PAIRING_CODE::matches) ?: throw IllegalArgumentException("display.pair requires a six-digit code")
            display.current().copy(phoneControl = display.phone.pair(code).await()).toJson()
        }

        HostProtocol.Methods.DISPLAY_STOP -> {
            requireDisplay().stop()
            requireDisplay().current().toJson()
        }

        HostProtocol.Methods.DISPLAY_PRESENTING -> {
            requireDisplay().page.value = CohubPage(if (params.isEmpty()) null else requireDisplayRef(params))
            JsonPrimitive(true)
        }

        HostProtocol.Methods.DISPLAY_FLOAT -> requireDisplayRef(params).let { JsonPrimitive(requireDisplay().float(it.spaceId, it.id)) }

        HostProtocol.Methods.DISPLAY_OPEN_CONTROL_SETTINGS -> JsonPrimitive(display?.phone?.enableControl() == true || actions.openControlSettings())

        HostProtocol.Methods.WORKSPACE_CALL -> {
            val workspaces = workspaces ?: throw WorkspaceUnavailable("This device cannot serve a Space")
            val method = params.string("method") ?: throw IllegalArgumentException("workspace.call requires a method")
            workspaces.call(requireSpaceId(params), method, params["params"] as? JsonObject ?: JsonObject(emptyMap()))
        }

        else -> throw IllegalArgumentException("Unhandled method: $method")
    }

    private fun progress(id: String, received: Long, total: Long?) = buildJsonObject {
        put("id", id)
        put("received", received)
        put("total", total?.takeIf { it > 0 })
    }

    private fun saved(saved: FileSaver.Saved) = buildJsonObject {
        put("location", saved.location)
        put("revealable", true)
    }

    private fun requireKind(params: JsonObject): String = params.string("kind") ?: throw IllegalArgumentException("A permission kind is required")

    private fun requireDisplayRef(params: JsonObject) =
        DisplayRef(requireSpaceId(params), params.string("display")?.takeIf(DISPLAY_ID::matches) ?: throw IllegalArgumentException("A display id is required"))

    private fun requireDisplay(): DeviceDisplay = display ?: throw IllegalStateException("This device cannot share its screen")

    private fun isRunning(state: RuntimeInstance.State) =
        state == RuntimeInstance.State.READY || state == RuntimeInstance.State.CONNECTING

    private fun requireUpdates(): AppUpdates = updates ?: throw IllegalStateException("This build does not update itself")

    private fun requireRuntime(): DeviceRuntime = runtime ?: throw IllegalStateException("This device cannot serve a Space")

    private suspend fun requireStorageAccess() {
        if (!actions.prepareRuntime()) throw CancellationSignal("Access to this device's files was not granted")
    }

    private fun requireSpaceId(params: JsonObject): String =
        params["spaceId"]?.jsonPrimitive?.contentOrNull?.takeIf { runCatching { UUID.fromString(it) }.isSuccess }
            ?: throw IllegalArgumentException("A Space id is required")

    /** Push a host event; dropped when no page is attached. */
    fun emit(name: String, payload: JsonElement? = null) {
        replyProxy?.postMessage(BridgeMessages.event(name, payload))
    }

    private fun reply(proxy: JavaScriptReplyProxy, id: String, result: JsonElement) {
        proxy.postMessage(BridgeMessages.result(id, result))
    }

    private fun replyError(proxy: JavaScriptReplyProxy, id: String, code: String, message: String) {
        proxy.postMessage(BridgeMessages.error(id, code, message))
    }

    private companion object {
        val SIGN_IN_PROVIDERS = setOf(HostProtocol.SignInProviders.GOOGLE, HostProtocol.SignInProviders.APPLE, HostProtocol.SignInProviders.FACEBOOK)
        val STREAM_METHODS = setOf(
            HostProtocol.Methods.FILES_WRITE_BEGIN,
            HostProtocol.Methods.FILES_WRITE_COMMIT,
            HostProtocol.Methods.FILES_WRITE_CANCEL,
        )
        val DISPLAY_METHODS = setOf(
            HostProtocol.Methods.DISPLAY_STATUS,
            HostProtocol.Methods.DISPLAY_SHARE,
            HostProtocol.Methods.DISPLAY_STOP,
            HostProtocol.Methods.DISPLAY_OPEN_CONTROL_SETTINGS,
            HostProtocol.Methods.DISPLAY_SETUP,
            HostProtocol.Methods.DISPLAY_PAIR,
            HostProtocol.Methods.DISPLAY_PRESENTING,
            HostProtocol.Methods.DISPLAY_FLOAT,
        )
        val UPDATE_METHODS = setOf(HostProtocol.Methods.APP_UPDATE_STATUS, HostProtocol.Methods.APP_UPDATE_APPLY)
        val DISPLAY_ID = Regex("^[A-Za-z0-9._-]{1,64}$")
        val PAIRING_CODE = Regex("^\\d{6}$")
        val RUNTIME_METHODS = setOf(
            HostProtocol.Methods.RUNTIME_LIST,
            HostProtocol.Methods.RUNTIME_BROWSE,
            HostProtocol.Methods.RUNTIME_START,
            HostProtocol.Methods.RUNTIME_STOP,
        )
        val BASE_METHODS = setOf(
            HostProtocol.Methods.HOST_DESCRIBE,
            HostProtocol.Methods.AUTH_GET_ACCESS_TOKEN,
            HostProtocol.Methods.AUTH_GET_SESSION_VERSION,
            HostProtocol.Methods.AUTH_GET_SESSION,
            HostProtocol.Methods.AUTH_SIGN_IN,
            HostProtocol.Methods.AUTH_SIGN_OUT,
            HostProtocol.Methods.SHARE_TEXT,
            HostProtocol.Methods.NAVIGATION_OPEN_PATH,
            HostProtocol.Methods.CACHE_CLEAR,
            HostProtocol.Methods.APPEARANCE_SET,
            HostProtocol.Methods.APP_READY,
            HostProtocol.Methods.APP_ABOUT,
            HostProtocol.Methods.HAPTICS_PERFORM,
            HostProtocol.Methods.NAVIGATION_INTERCEPT_BACK,
            HostProtocol.Methods.NAVIGATION_INTERCEPT_OPEN,
            HostProtocol.Methods.SHORTCUTS_PUSH,
            HostProtocol.Methods.PERMISSIONS_STATUS,
            HostProtocol.Methods.PERMISSIONS_REQUEST,
            HostProtocol.Methods.PERMISSIONS_OPEN_SETTINGS,
            HostProtocol.Methods.SHARE_TAKE,
            HostProtocol.Methods.SHARE_READ_FILE,
            HostProtocol.Methods.APP_SET_LOCALE,
        )
    }
}

private fun JsonObject.string(key: String): String? = this[key]?.jsonPrimitive?.contentOrNull

/** Raised when the user or platform aborts a native surface; maps to `canceled`. */
class CancellationSignal(message: String) : Exception(message)

class ScreenCaptureGrant(val resultCode: Int, val data: Intent)

/** Native effects the bridge may request; an interface keeps it testable. */
interface HostActions {
    fun hostId(): String

    fun startSignIn(redirectPath: String?, provider: String?): Boolean
    suspend fun signOut()
    fun shareText(text: String, title: String?)
    fun openPath(path: String)
    fun setLocale(locale: String?)
    suspend fun clearCache(scope: String)
    fun setAppearance(backgroundColor: Int)

    fun appReady()

    fun showAbout(web: String?)

    suspend fun applyUpdate(): Boolean

    fun performHaptic(kind: HostValues.Haptic): Boolean

    fun interceptBack(enabled: Boolean)

    fun interceptOpen()

    fun pushShortcut(id: String, label: String, path: String)

    suspend fun prepareRuntime(): Boolean

    fun openControlSettings(): Boolean

    fun openPhoneControlSettings(intent: Intent): Boolean

    suspend fun requestScreenCapture(): ScreenCaptureGrant?

    fun startSharing(spaceId: String, grant: ScreenCaptureGrant)

    fun permissions(): HostPermissions

    fun takeShare(): IncomingShare?

    suspend fun readSharedFile(id: String, index: Int): String
}
