package live.cohub.android.update

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.net.URI

class UpdateManifest(
    val version: String,
    val versionCode: Long,
    val url: String,
    val sha256: String,
    val size: Long,
) {
    fun isNewerThan(installedVersionCode: Long): Boolean = versionCode > installedVersionCode

    fun matches(bytes: Long, digest: ByteArray): Boolean = bytes == size && digest.toHex() == sha256

    companion object {
        private val SHA256 = Regex("^[0-9a-f]{64}$")

        fun parse(text: String): UpdateManifest? {
            val json = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return null
            return UpdateManifest(
                version = json.text("version")?.takeIf { it.isNotBlank() && it.length <= 64 } ?: return null,
                versionCode = json.number("versionCode")?.takeIf { it > 0 } ?: return null,
                url = json.text("url")?.takeIf { it.startsWith("https://") } ?: return null,
                sha256 = json.text("sha256")?.lowercase()?.takeIf(SHA256::matches) ?: return null,
                size = json.number("size")?.takeIf { it > 0 } ?: return null,
            )
        }
    }
}

class UpdateChannel(private val directory: String) {
    val manifestUrl: String get() = "${directory}latest.json"

    fun read(text: String): UpdateManifest? = UpdateManifest.parse(text)?.takeIf { holds(it.url) }

    private fun holds(url: String): Boolean = runCatching { URI(url).normalize().toString() }.getOrNull()?.startsWith(directory) == true

    companion object {
        private const val CDN = "https://public.cohub.live/android"

        fun of(env: String): UpdateChannel? = when (env) {
            "prod" -> UpdateChannel("$CDN/release/")
            "dev" -> UpdateChannel("$CDN/main/")
            else -> null
        }
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.number(key: String): Long? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

private fun ByteArray.toHex(): String = joinToString("") { ((it.toInt() and 0xff) + 0x100).toString(16).substring(1) }
