package live.cohub.android.update

import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class AppUpdate(val current: String, val ready: String?) {
    fun toJson(): JsonObject = buildJsonObject {
        put("current", current)
        put("ready", ready)
    }
}

interface AppUpdates {
    val status: StateFlow<AppUpdate>

    suspend fun checkPeriodically()

    suspend fun install(): Boolean
}
