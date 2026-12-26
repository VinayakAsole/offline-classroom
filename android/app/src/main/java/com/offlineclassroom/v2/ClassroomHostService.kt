package com.offlineclassroom.v2

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import java.io.File

data class HostState(
    val serverRunning: Boolean = false,
    val lanUrls: List<String> = emptyList(),
    val hasCellularClat: Boolean = false,
    val connectedUsers: Int = 0,
    val hotspotActive: Boolean = false,
    val hotspotSsid: String = "",
    val hotspotPassword: String = "",
    val logs: List<String> = emptyList(),
    val error: String? = null
)

class ClassroomHostService : Service() {

    private var hub: ClassroomHub? = null
    private var httpsServer: ClassroomServer? = null
    private var localHttpServer: ClassroomServer? = null
    private var certIps: List<String> = emptyList()
    private var hotspotReservation: WifiManager.LocalOnlyHotspotReservation? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_SERVER -> startHostServer()
            ACTION_REFRESH_IP -> refreshLanUrlsAndCert()
            ACTION_STOP_ALL -> stopAllAndExit()
            ACTION_START_HOTSPOT -> startLocalHotspot()
            ACTION_STOP_HOTSPOT -> stopLocalHotspot()
        }
        return START_NOT_STICKY
    }

    private fun startHostServer() {
        createNotificationChannel()
        val notification = buildNotification("Starting Offline Classroom v2.1 server...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIF_ID, notification)
        }

        if (httpsServer != null) {
            refreshLanUrlsAndCert()
            return
        }

        try {
            val scan = ClassroomSupport.scanLanIps()
            val filesDir = File(cacheDir, "classroom-files").apply {
                deleteRecursively()
                mkdirs()
            }
            val newHub = ClassroomHub(applicationContext, HTTPS_PORT, filesDir) { count, logLine ->
                _state.update { s ->
                    s.copy(
                        connectedUsers = count,
                        logs = if (logLine != null) (listOf(logLine) + s.logs).take(16) else s.logs
                    )
                }
            }
            val savedInst = getSharedPreferences("oc_v21_profile", Context.MODE_PRIVATE).getString("institution", "") ?: ""
            if (savedInst.isNotBlank()) newHub.setInstitution(savedInst)

            val sslFactory = ClassroomSupport.createSelfSignedSslFactory(scan.ips)
            val secure = ClassroomServer("0.0.0.0", HTTPS_PORT, assets, newHub)
            secure.makeSecure(sslFactory, null)
            secure.start(0, false)

            val local = ClassroomServer("127.0.0.1", LOCAL_HTTP_PORT, assets, newHub)
            local.start(0, false)

            hub = newHub
            activeHub = newHub
            httpsServer = secure
            localHttpServer = local
            certIps = scan.ips

            _state.update {
                it.copy(
                    serverRunning = true,
                    lanUrls = scan.ips.map { ip -> "https://$ip:$HTTPS_PORT" },
                    hasCellularClat = scan.hasCellularClat,
                    error = null,
                    logs = (listOf("v2.1 server started on :$HTTPS_PORT (host preview :$LOCAL_HTTP_PORT)") + it.logs).take(16)
                )
            }
            updateNotification("Classroom v2.1 running on :$HTTPS_PORT")
        } catch (e: Exception) {
            _state.update {
                it.copy(
                    serverRunning = false,
                    error = "Failed to start server: ${e.message}",
                    logs = (listOf("Error: ${e.message}") + it.logs).take(16)
                )
            }
            stopSelf()
        }
    }

    private fun refreshLanUrlsAndCert() {
        val scan = ClassroomSupport.scanLanIps()
        val currentHub = hub
        // Regenerate TLS cert automatically if hotspot assigned a new IP after startup
        if (currentHub != null && scan.ips.isNotEmpty() && scan.ips != certIps) {
            try {
                httpsServer?.stop()
                val sslFactory = ClassroomSupport.createSelfSignedSslFactory(scan.ips)
                val secure = ClassroomServer("0.0.0.0", HTTPS_PORT, assets, currentHub)
                secure.makeSecure(sslFactory, null)
                secure.start(0, false)
                httpsServer = secure
                certIps = scan.ips
                addLog("Updated TLS cert for IP: ${scan.ips.first()}")
            } catch (e: Exception) {
                addLog("Cert refresh error: ${e.message}")
            }
        }
        _state.update {
            it.copy(
                lanUrls = scan.ips.map { ip -> "https://$ip:$HTTPS_PORT" },
                hasCellularClat = scan.hasCellularClat
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun startLocalHotspot() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            _state.update { it.copy(error = "Auto hotspot needs Android 8.0+. Use Hotspot Settings instead.") }
            return
        }
        val wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        if (hotspotReservation != null) return

        try {
            wifiManager.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
                override fun onStarted(reservation: WifiManager.LocalOnlyHotspotReservation) {
                    hotspotReservation = reservation
                    val ssid: String
                    val pass: String
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        val cfg = reservation.softApConfiguration
                        ssid = cfg.ssid ?: "ClassroomHotspot"
                        pass = cfg.passphrase ?: ""
                    } else {
                        val cfg = reservation.wifiConfiguration
                        ssid = cfg?.SSID ?: "ClassroomHotspot"
                        pass = cfg?.preSharedKey ?: ""
                    }
                    Handler(Looper.getMainLooper()).postDelayed({ refreshLanUrlsAndCert() }, 1400)
                    _state.update {
                        it.copy(
                            hotspotActive = true,
                            hotspotSsid = ssid,
                            hotspotPassword = pass,
                            error = null,
                            logs = (listOf("Local hotspot started: $ssid") + it.logs).take(16)
                        )
                    }
                }

                override fun onStopped() {
                    hotspotReservation = null
                    _state.update { it.copy(hotspotActive = false, hotspotSsid = "", hotspotPassword = "") }
                }

                override fun onFailed(reason: Int) {
                    hotspotReservation = null
                    _state.update {
                        it.copy(
                            hotspotActive = false,
                            error = "Auto hotspot failed (code $reason). Turn on Mobile Hotspot in Settings."
                        )
                    }
                }
            }, Handler(Looper.getMainLooper()))
        } catch (_: SecurityException) {
            _state.update { it.copy(error = "Allow Nearby Wi-Fi Devices / Location permission first, or open Hotspot Settings.") }
        } catch (e: Exception) {
            _state.update { it.copy(error = "Could not start auto hotspot: ${e.message}") }
        }
    }

    private fun stopLocalHotspot() {
        hotspotReservation?.close()
        hotspotReservation = null
        _state.update { it.copy(hotspotActive = false, hotspotSsid = "", hotspotPassword = "") }
    }

    private fun stopAllAndExit() {
        stopLocalHotspot()
        try { httpsServer?.stop() } catch (_: Exception) {}
        try { localHttpServer?.stop() } catch (_: Exception) {}
        hub?.close()
        httpsServer = null
        localHttpServer = null
        hub = null
        activeHub = null
        _state.value = HostState()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        stopLocalHotspot()
        try { httpsServer?.stop() } catch (_: Exception) {}
        try { localHttpServer?.stop() } catch (_: Exception) {}
        hub?.close()
        httpsServer = null
        localHttpServer = null
        hub = null
        activeHub = null
        _state.update { it.copy(serverRunning = false, hotspotActive = false) }
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            mgr.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Classroom Host Server", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply { flags = Intent.FLAG_ACTIVITY_SINGLE_TOP }
        val pi = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Offline Classroom v2.1 Host")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_brand_cap)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java).notify(NOTIF_ID, buildNotification(text))
    }

    companion object {
        const val HTTPS_PORT = 3000
        const val LOCAL_HTTP_PORT = 3001
        private const val CHANNEL_ID = "classroom_v2_host_channel"
        private const val NOTIF_ID = 201

        const val ACTION_START_SERVER = "com.offlineclassroom.v2.START_SERVER"
        const val ACTION_REFRESH_IP = "com.offlineclassroom.v2.REFRESH_IP"
        const val ACTION_STOP_ALL = "com.offlineclassroom.v2.STOP_ALL"
        const val ACTION_START_HOTSPOT = "com.offlineclassroom.v2.START_HOTSPOT"
        const val ACTION_STOP_HOTSPOT = "com.offlineclassroom.v2.STOP_HOTSPOT"

        private val _state = MutableStateFlow(HostState())
        val state: StateFlow<HostState> = _state

        @Volatile private var activeHub: ClassroomHub? = null

        fun updateInstitution(name: String) {
            activeHub?.setInstitution(name)
        }

        fun addLog(line: String) {
            _state.update { it.copy(logs = (listOf(line) + it.logs).take(16)) }
        }

        fun sendAction(context: Context, action: String) {
            val intent = Intent(context, ClassroomHostService::class.java).apply { this.action = action }
            if (action == ACTION_START_SERVER && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }
}
