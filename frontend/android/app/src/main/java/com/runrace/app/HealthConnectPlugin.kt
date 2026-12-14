package com.runrace.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.contracts.ExerciseRouteRequestContract
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseRoute
import androidx.health.connect.client.records.ExerciseRouteResult
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.records.metadata.DataOrigin
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/**
 * Health Connect에서 러닝 기록을 "읽기만" 하는 브리지(설계 docs/health-sync-design.md 5.1).
 *
 * 목록은 운동 세션·거리·총 소모 칼로리만 보낸다. 경로는 열린 가져오기 화면에서 사용자가
 * 개별 항목을 선택할 때만 요청한다.
 *
 * <p>JS 쪽(src/lib/healthConnect.ts)은 이 플러그인이 없는 기존 APK에서도 동작해야 하므로, 등록 여부를
 * 먼저 확인하고 없으면 "앱 업데이트 필요"로 안내한다.
 */
@CapacitorPlugin(name = "HealthConnect")
class HealthConnectPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val routeContract = ExerciseRouteRequestContract()

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }

    /**
     * Health Connect 사용 가능 상태.
     * - available: 바로 쓸 수 있음
     * - not_installed: Android 13 이하에서 Health Connect 앱이 없음(설치 필요)
     * - update_required: 설치돼 있지만 업데이트가 필요함
     * - unsupported: 이 기기에서는 쓸 수 없음
     */
    @PluginMethod
    fun getStatus(call: PluginCall) {
        val result = JSObject()
        result.put("status", status())
        result.put("sdkInt", Build.VERSION.SDK_INT)
        result.put("exerciseRouteImport", status() == STATUS_AVAILABLE)
        call.resolve(result)
    }

    @PluginMethod
    fun checkHealthPermissions(call: PluginCall) {
        if (status() != STATUS_AVAILABLE) {
            call.resolve(permissionResult(emptySet()))
            return
        }
        scope.launch {
            try {
                val granted = client().permissionController.getGrantedPermissions()
                call.resolve(permissionResult(granted))
            } catch (e: Exception) {
                call.reject("permission_check_failed", e)
            }
        }
    }

    /**
     * Health Connect 권한 요청 화면을 띄운다. 이미 모두 허용됐으면 화면 없이 바로 돌려준다.
     * 두 번 거부하면 Health Connect가 더 이상 요청 화면을 띄우지 않으므로, 결과가 거부면 JS가
     * Health Connect 설정을 여는 안내를 보여 준다.
     */
    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        if (status() != STATUS_AVAILABLE) {
            call.reject("health_connect_unavailable")
            return
        }
        val intent = PermissionController.createRequestPermissionResultContract()
            .createIntent(context, READ_PERMISSIONS)
        startActivityForResult(call, intent, "onPermissionResult")
    }

    // Capacitor가 리플렉션으로 찾는 콜백이라 공개로 둔다.
    @ActivityCallback
    fun onPermissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        // 결과 인텐트만 믿지 않고 실제 허용 상태를 다시 읽는다(부분 허용·이미 허용 포함).
        scope.launch {
            try {
                val granted = client().permissionController.getGrantedPermissions()
                call.resolve(permissionResult(granted))
            } catch (e: Exception) {
                call.reject("permission_check_failed", e)
            }
        }
    }

    /** 이 앱에 준 Health Connect 권한을 모두 회수한다(설정의 "연결 해제"). */
    @PluginMethod
    fun revokeHealthPermissions(call: PluginCall) {
        if (status() != STATUS_AVAILABLE) {
            call.resolve()
            return
        }
        scope.launch {
            try {
                client().permissionController.revokeAllPermissions()
                call.resolve()
            } catch (e: Exception) {
                call.reject("revoke_failed", e)
            }
        }
    }

    /** Health Connect 설치·업데이트 화면(Play 스토어)을 연다. */
    @PluginMethod
    fun openInstall(call: PluginCall) {
        val uri = Uri.parse(
            "market://details?id=$PROVIDER_PACKAGE&url=healthconnect%3A%2F%2Fonboarding"
        )
        val market = Intent(Intent.ACTION_VIEW, uri)
            .setPackage("com.android.vending")
            .putExtra("overlay", true)
            .putExtra("callerId", context.packageName)
        if (tryStart(market)) {
            call.resolve()
            return
        }
        val web = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://play.google.com/store/apps/details?id=$PROVIDER_PACKAGE")
        )
        if (tryStart(web)) call.resolve() else call.reject("store_unavailable")
    }

    /** Health Connect 설정(앱 권한 관리) 화면을 연다 — 권한을 두 번 거부한 사용자용. */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ACTION_MANAGE_HEALTH_PERMISSIONS
        } else {
            HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS
        }
        val intent = Intent(action)
        if (action == ACTION_MANAGE_HEALTH_PERMISSIONS) {
            intent.putExtra(Intent.EXTRA_PACKAGE_NAME, context.packageName)
        }
        if (tryStart(intent) || tryStart(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))) {
            call.resolve()
        } else {
            call.reject("settings_unavailable")
        }
    }

    /**
     * [startTime, endTime) 사이에 시작한 러닝 세션(실외·러닝머신)을 읽는다.
     * 거리·칼로리는 세션을 만든 앱이 같은 시간대에 쓴 기록만 합산한다 — 다른 앱(예: 걸음 수 앱)의
     * 거리까지 더해지지 않게.
     */
    @PluginMethod
    fun readRunningSessions(call: PluginCall) {
        if (status() != STATUS_AVAILABLE) {
            call.reject("health_connect_unavailable")
            return
        }
        val start = parseInstant(call.getString("startTime"))
        val end = parseInstant(call.getString("endTime")) ?: Instant.now()
        if (start == null || !end.isAfter(start)) {
            call.reject("invalid_time_range")
            return
        }
        scope.launch {
            try {
                val c = client()
                val granted = c.permissionController.getGrantedPermissions()
                if (!granted.contains(PERMISSION_EXERCISE)) {
                    call.reject("permission_denied")
                    return@launch
                }
                val sessions = readSessions(c, start, end)
                // 앱 이름은 앱마다 한 번만 찾는다(세션마다 PackageManager를 부르지 않게). 흩어지기 전에 다 만든다.
                val labels = sessions.map { it.metadata.dataOrigin.packageName }
                    .distinct()
                    .associateWith { appLabel(it) }
                // 세션별 거리·칼로리 합산(binder 호출)을 최대 4개씩 동시에 한다.
                // 하나라도 실패하면 coroutineScope가 나머지를 취소하고 그 예외를 다시 던진다(전부 아니면 실패 유지).
                // awaitAll은 순서를 지킨다. JSArray는 스레드 안전하지 않아 put은 이 코루틴에서만 한다.
                val gate = Semaphore(MAX_CONCURRENT_AGGREGATES)
                val objs = coroutineScope {
                    sessions.map { s -> async { gate.withPermit { toJs(c, s, granted, labels) } } }.awaitAll()
                }
                val out = JSArray()
                objs.forEach(out::put)
                val result = JSObject()
                result.put("sessions", out)
                call.resolve(result)
            } catch (e: SecurityException) {
                call.reject("permission_denied", e)
            } catch (e: Exception) {
                call.reject("read_failed", e)
            }
        }
    }

    @PluginMethod
    fun requestExerciseRoute(call: PluginCall) {
        val id = call.getString("id")
        if (id.isNullOrBlank() || status() != STATUS_AVAILABLE) {
            call.resolve(JSObject())
            return
        }
        scope.launch {
            try {
                val session = client().readRecord(ExerciseSessionRecord::class, id).record
                if (session.exerciseType !in RUNNING_TYPES ||
                    session.metadata.dataOrigin.packageName != call.getString("packageName") ||
                    session.startTime != parseInstant(call.getString("startTime")) ||
                    session.endTime != parseInstant(call.getString("endTime"))) {
                    call.resolve(JSObject())
                    return@launch
                }
                when (val result = session.exerciseRouteResult) {
                    is ExerciseRouteResult.Data -> resolveRoute(call, result.exerciseRoute)
                    is ExerciseRouteResult.ConsentRequired -> withContext(Dispatchers.Main) {
                        startActivityForResult(call, routeContract.createIntent(context, id), "onExerciseRouteResult")
                    }
                    else -> call.resolve(JSObject())
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                call.resolve(JSObject())
            }
        }
    }

    @ActivityCallback
    fun onExerciseRouteResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val route = runCatching { routeContract.parseResult(result.resultCode, result.data) }.getOrNull()
        resolveRoute(call, route)
    }

    private fun resolveRoute(call: PluginCall, route: ExerciseRoute?) {
        val response = JSObject()
        val start = parseInstant(call.getString("startTime"))
        val end = parseInstant(call.getString("endTime"))
        val locations = route?.route
        if (start != null && end != null && locations != null && locations.size in 2..5000) {
            val path = JSArray()
            var previous = -1L
            for (point in locations.sortedBy { it.time }) {
                if (!validRouteCoordinates(point.latitude, point.longitude) ||
                    point.time.isBefore(start) || point.time.isAfter(end)) {
                    call.resolve(response)
                    return
                }
                val time = Duration.between(start, point.time).toMillis()
                if (!validRouteTime(time.toDouble())) {
                    call.resolve(response)
                    return
                }
                if (time <= previous) continue
                val item = JSObject().put("lat", point.latitude).put("lng", point.longitude).put("t", time)
                path.put(item)
                previous = time
            }
            if (path.length() >= 2) response.put("path", path)
        }
        call.resolve(response)
    }

    private suspend fun readSessions(
        c: HealthConnectClient, start: Instant, end: Instant
    ): List<ExerciseSessionRecord> {
        val out = ArrayList<ExerciseSessionRecord>()
        var pageToken: String? = null
        var pages = 0
        do {
            val response = c.readRecords(
                ReadRecordsRequest(
                    recordType = ExerciseSessionRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    pageSize = PAGE_SIZE,
                    pageToken = pageToken,
                )
            )
            response.records.filterTo(out) { it.exerciseType in RUNNING_TYPES }
            pageToken = response.pageToken
            pages++
        } while (pageToken != null && pages < MAX_PAGES)
        return out
    }

    private suspend fun toJs(
        c: HealthConnectClient,
        session: ExerciseSessionRecord,
        granted: Set<String>,
        labels: Map<String, String?>,
    ): JSObject {
        val origin = session.metadata.dataOrigin.packageName
        val metrics = buildSet {
            if (granted.contains(PERMISSION_DISTANCE)) add(DistanceRecord.DISTANCE_TOTAL)
            if (granted.contains(PERMISSION_CALORIES)) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
        }
        var distanceM: Double? = null
        var kcal: Double? = null
        if (metrics.isNotEmpty()) {
            val agg = c.aggregate(
                AggregateRequest(
                    metrics = metrics,
                    timeRangeFilter = TimeRangeFilter.between(session.startTime, session.endTime),
                    dataOriginFilter = setOf(DataOrigin(origin)),
                )
            )
            distanceM = agg[DistanceRecord.DISTANCE_TOTAL]?.inMeters
            kcal = agg[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories
        }

        val js = JSObject()
        js.put("id", session.metadata.id)
        js.put("packageName", origin)
        js.put("appLabel", labels[origin])
        js.put("exerciseType", session.exerciseType)
        js.put("treadmill", session.exerciseType == ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL)
        js.put("title", session.title)
        js.put("startTime", session.startTime.toString())
        js.put("endTime", session.endTime.toString())
        js.put("startZoneOffsetSeconds", session.startZoneOffset?.totalSeconds)
        js.put("durationSec", activeSeconds(session))
        js.put("distanceM", distanceM)
        js.put("calories", kcal)
        return js
    }

    /** 세션 길이에서 일시정지 구간을 뺀 운동 시간(초). */
    private fun activeSeconds(session: ExerciseSessionRecord): Long {
        val total = Duration.between(session.startTime, session.endTime).seconds
        val paused = session.segments
            .filter { it.segmentType == ExerciseSegment.EXERCISE_SEGMENT_TYPE_PAUSE }
            .sumOf { Duration.between(it.startTime, it.endTime).seconds }
        return (total - paused).coerceAtLeast(1)
    }

    private fun appLabel(packageName: String): String? = try {
        val pm = context.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
        null
    }

    private fun permissionResult(granted: Set<String>): JSObject {
        val result = JSObject()
        result.put("exercise", granted.contains(PERMISSION_EXERCISE))
        result.put("distance", granted.contains(PERMISSION_DISTANCE))
        result.put("calories", granted.contains(PERMISSION_CALORIES))
        result.put("all", granted.containsAll(READ_PERMISSIONS))
        return result
    }

    private fun status(): String {
        // Health Connect는 Android 9(API 28)부터다 — 앱 minSdk가 28이라 따로 막지 않는다.
        return when (HealthConnectClient.getSdkStatus(context, PROVIDER_PACKAGE)) {
            HealthConnectClient.SDK_AVAILABLE -> STATUS_AVAILABLE
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
                if (isInstalled(context, PROVIDER_PACKAGE)) STATUS_UPDATE_REQUIRED else STATUS_NOT_INSTALLED
            else ->
                // Android 13 이하에서 앱이 아예 없을 때도 UNAVAILABLE이 올 수 있다.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    && !isInstalled(context, PROVIDER_PACKAGE)
                ) STATUS_NOT_INSTALLED else STATUS_UNSUPPORTED
        }
    }

    private fun client(): HealthConnectClient = HealthConnectClient.getOrCreate(context, PROVIDER_PACKAGE)

    private fun tryStart(intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (e: ActivityNotFoundException) {
        false
    } catch (e: SecurityException) {
        false
    }

    private fun parseInstant(value: String?): Instant? = try {
        if (value.isNullOrBlank()) null else Instant.parse(value)
    } catch (e: Exception) {
        null
    }

    companion object {
        private const val PROVIDER_PACKAGE = "com.google.android.apps.healthdata"
        private const val ACTION_MANAGE_HEALTH_PERMISSIONS =
            "android.health.connect.action.MANAGE_HEALTH_PERMISSIONS"

        private const val STATUS_AVAILABLE = "available"
        private const val STATUS_NOT_INSTALLED = "not_installed"
        private const val STATUS_UPDATE_REQUIRED = "update_required"
        private const val STATUS_UNSUPPORTED = "unsupported"

        private const val PAGE_SIZE = 200
        /** 30일 백필에서 한 번에 읽는 최대 페이지 — 비정상적으로 많은 기록에 묶이지 않게. */
        private const val MAX_PAGES = 10

        /** 세션별 합산(aggregate)을 동시에 몇 개까지 보낼지 — Health Connect 호출 한도를 넘지 않게 작게. */
        private const val MAX_CONCURRENT_AGGREGATES = 4

        private val RUNNING_TYPES = setOf(
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL,
        )

        private val PERMISSION_EXERCISE = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
        private val PERMISSION_DISTANCE = HealthPermission.getReadPermission(DistanceRecord::class)
        private val PERMISSION_CALORIES = HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class)

        /** 요청하는 권한 전부 — AndroidManifest의 uses-permission과 같아야 한다. */
        val READ_PERMISSIONS = setOf(PERMISSION_EXERCISE, PERMISSION_DISTANCE, PERMISSION_CALORIES)

        private fun isInstalled(context: Context, packageName: String): Boolean = try {
            context.packageManager.getPackageInfo(packageName, 0)
            true
        } catch (e: PackageManager.NameNotFoundException) {
            false
        }
    }
}
