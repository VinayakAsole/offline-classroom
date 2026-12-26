package com.offlineclassroom.v2

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import kotlin.concurrent.thread

private val BgCanvas = Color(0xFFF1F5F9)
private val SurfaceWhite = Color(0xFFFFFFFF)
private val BlueTint = Color(0xFFEFF6FF)
private val BlueBorder = Color(0xFFDBEAFE)
private val RoyalBlue = Color(0xFF2563EB)
private val DarkBlue = Color(0xFF1D4ED8)
private val BorderSlate = Color(0xFFE2E8F0)
private val TextDark = Color(0xFF0F172A)
private val TextMuted = Color(0xFF475569)
private val TextSoft = Color(0xFF64748B)
private val OkBg = Color(0xFFF0FDF4)
private val OkText = Color(0xFF15803D)
private val WarnBg = Color(0xFFFFFBEB)
private val WarnText = Color(0xFFB45309)
private val ErrBg = Color(0xFFFEF2F2)
private val DangerRed = Color(0xFFDC2626)

private const val PROFILE_PREFS = "oc_v21_profile"
private const val CERT_PIN_PREFS = "oc_v21_cert_pins"
private const val APP_PREFS = "oc_v2_prefs"

private val AVATAR_COLORS = listOf(
    "#2563eb" to "Blue",
    "#1d4ed8" to "Indigo",
    "#0284c7" to "Sky",
    "#0d9488" to "Teal",
    "#4f46e5" to "Violet",
    "#475569" to "Slate"
)

private enum class StartupStep { LOADING, PERMISSIONS, PROFILE, READY }

private enum class AppTab(val label: String, val iconRes: Int) {
    HOME("Home", R.drawable.ic_nav_home),
    HOST("Host", R.drawable.ic_nav_host),
    ROOMS("Rooms", R.drawable.ic_nav_rooms),
    UPDATES("Updates", R.drawable.ic_nav_updates),
    PROFILE("Profile", R.drawable.ic_nav_profile)
}

private data class UserProfile(
    val name: String = "",
    val role: String = "student",
    val rollNo: String = "",
    val branch: String = "",
    val institution: String = "",
    val avatarColor: String = "#2563eb"
) {
    fun toJson(): JSONObject = JSONObject()
        .put("name", name)
        .put("role", if (role == "faculty") "faculty" else "student")
        .put("rollNo", rollNo)
        .put("branch", branch)
        .put("institution", institution)
        .put("avatarColor", avatarColor)

    fun initials(): String {
        val clean = name.replace(Regex("\\s*\\(you\\)\\s*$", RegexOption.IGNORE_CASE), "").trim()
        if (clean.isEmpty()) return "?"
        val parts = clean.split(Regex("\\s+"))
        return (if (parts.size > 1) "${parts[0][0]}${parts[1][0]}" else parts[0].take(2)).uppercase()
    }

    fun subtitle(): String = listOf(
        if (role == "faculty") "Faculty" else "Student",
        rollNo,
        branch
    ).filter { it.isNotBlank() }.joinToString(" • ")

    fun colorInt(): Color = try {
        Color(AndroidColor.parseColor(avatarColor))
    } catch (_: Exception) {
        RoyalBlue
    }
}

private data class LiveRoomItem(
    val roomId: String,
    val count: Int,
    val locked: Boolean,
    val pinRequired: Boolean
)

private data class RemoteVersionInfo(
    val available: Boolean,
    val versionCode: Long,
    val versionName: String,
    val size: Long,
    val sha256: String,
    val downloadUrl: String
)

private sealed class LanFetchResult<out T> {
    data class Ok<T>(val data: T) : LanFetchResult<T>()
    data class CertPrompt(val host: String, val newPin: String, val oldPin: String?) : LanFetchResult<Nothing>()
    data class Err(val message: String) : LanFetchResult<Nothing>()
}

private class CertPinMismatchException(val host: String, val newPin: String, val oldPin: String?) :
    CertificateException("Certificate pin approval needed for $host")

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(AndroidColor.WHITE, AndroidColor.WHITE),
            navigationBarStyle = SystemBarStyle.light(AndroidColor.WHITE, AndroidColor.WHITE)
        )
        setContent {
            Surface(modifier = Modifier.fillMaxSize(), color = BgCanvas) {
                OfflineClassroomApp()
            }
        }
    }
}

private fun loadProfile(context: Context): UserProfile {
    val sp = context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE)
    return UserProfile(
        name = sp.getString("name", "") ?: "",
        role = sp.getString("role", "student") ?: "student",
        rollNo = sp.getString("rollNo", "") ?: "",
        branch = sp.getString("branch", "") ?: "",
        institution = sp.getString("institution", "") ?: "",
        avatarColor = sp.getString("avatarColor", "#2563eb") ?: "#2563eb"
    )
}

private fun saveProfile(context: Context, profile: UserProfile) {
    val cleanRole = if (profile.role == "faculty") "faculty" else "student"
    val allowed = AVATAR_COLORS.map { it.first }
    val cleanColor = profile.avatarColor.lowercase().let { if (it in allowed) it else "#2563eb" }
    context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE).edit()
        .putString("name", profile.name.trim().take(24))
        .putString("role", cleanRole)
        .putString("rollNo", profile.rollNo.trim().take(32))
        .putString("branch", profile.branch.trim().take(32))
        .putString("institution", profile.institution.trim().take(60))
        .putString("avatarColor", cleanColor)
        .apply()
    if (profile.institution.isNotBlank()) {
        ClassroomHostService.updateInstitution(profile.institution.trim().take(60))
    }
}

private fun getSavedPin(context: Context, host: String): String? =
    context.getSharedPreferences(CERT_PIN_PREFS, Context.MODE_PRIVATE).getString(host.lowercase(), null)

private fun savePin(context: Context, host: String, pin: String) {
    context.getSharedPreferences(CERT_PIN_PREFS, Context.MODE_PRIVATE).edit()
        .putString(host.lowercase(), pin)
        .apply()
}

private fun extractX509Cert(sslCert: SslCertificate?): X509Certificate? {
    if (sslCert == null) return null
    return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            sslCert.x509Certificate
        } else {
            val bytes = SslCertificate.saveState(sslCert).getByteArray("x509-certificate") ?: return null
            CertificateFactory.getInstance("X.509").generateCertificate(bytes.inputStream()) as? X509Certificate
        }
    } catch (_: Exception) {
        null
    }
}

private fun requiredPermissions(): Array<String> {
    val list = mutableListOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        list.add(Manifest.permission.POST_NOTIFICATIONS)
        list.add(Manifest.permission.NEARBY_WIFI_DEVICES)
    } else {
        list.add(Manifest.permission.ACCESS_FINE_LOCATION)
    }
    return list.toTypedArray()
}

private fun isGranted(context: Context, permission: String): Boolean =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

private fun normalizeUrl(raw: String): String {
    val clean = raw.trim().trimEnd('/')
    if (clean.isEmpty()) return "https://192.168.43.1:3000"
    return if (clean.startsWith("http://", true) || clean.startsWith("https://", true)) clean else "https://$clean"
}

private fun originOf(raw: String): String {
    val norm = normalizeUrl(raw)
    val uri = norm.toUri()
    val scheme = uri.scheme?.lowercase()?.takeIf { it == "http" || it == "https" } ?: "https"
    val host = uri.host ?: return norm
    val port = if (uri.port > 0) ":${uri.port}" else ""
    return "$scheme://$host$port"
}

private fun formatBytes(bytes: Long): String = when {
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> String.format("%.1f KB", bytes / 1024.0)
    else -> String.format("%.1f MB", bytes / (1024.0 * 1024.0))
}

private fun copyToClipboard(context: Context, text: String) {
    val cb = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    cb.setPrimaryClip(ClipData.newPlainText("Offline Classroom", text))
    Toast.makeText(context, "Copied!", Toast.LENGTH_SHORT).show()
}

private fun openHotspotSettings(context: Context) {
    try {
        context.startActivity(Intent(Intent.ACTION_MAIN).apply {
            setClassName("com.android.settings", "com.android.settings.TetherSettings")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        })
    } catch (_: Exception) {
        try {
            context.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            })
        } catch (_: Exception) {
            Toast.makeText(context, "Open Settings → Hotspot manually", Toast.LENGTH_LONG).show()
        }
    }
}

private fun parseWifiQr(raw: String): Pair<String, String>? {
    if (!raw.startsWith("WIFI:", ignoreCase = true)) return null
    val ssid = Regex("S:([^;]*)", RegexOption.IGNORE_CASE).find(raw)?.groupValues?.get(1) ?: return null
    val pass = Regex("P:([^;]*)", RegexOption.IGNORE_CASE).find(raw)?.groupValues?.get(1) ?: ""
    return ssid to pass
}

private fun showCertTrustDialog(
    context: Context,
    host: String,
    newPin: String,
    oldPin: String?,
    onTrust: () -> Unit,
    onCancel: () -> Unit
) {
    val changed = oldPin != null && oldPin != newPin
    val title = if (changed) "Host Certificate Changed!" else "Trust Local Classroom Host?"
    val message = if (changed) {
        "Security warning: The TLS certificate for $host changed.\n\nPreviously: $oldPin\nNow: $newPin\n\nThis is expected if the host restarted the Android app. Otherwise, verify the IP before trusting."
    } else {
        "Local Wi-Fi server ($host) uses a self-signed certificate.\n\nSHA-256 fingerprint:\n$newPin\n\nPin and trust this host?"
    }
    AlertDialog.Builder(context)
        .setTitle(title)
        .setMessage(message)
        .setPositiveButton(if (changed) "Trust New Cert" else "Trust & Pin") { _, _ ->
            savePin(context, host, newPin)
            onTrust()
        }
        .setNegativeButton("Cancel") { _, _ -> onCancel() }
        .setOnCancelListener { onCancel() }
        .show()
}

@SuppressLint("TrustAllX509TrustManager", "CustomX509TrustManager")
private fun openPinnedLanConnection(
    context: Context,
    targetUrl: String,
    readTimeoutMs: Int = 15000
): HttpURLConnection {
    val conn = URL(targetUrl).openConnection() as HttpURLConnection
    val host = targetUrl.toUri().host
    if (conn is HttpsURLConnection && host != null && ClassroomSupport.isPrivateLanHost(host)) {
        val savedPin = getSavedPin(context, host)
        // Enforce SHA-256 fingerprint pinning only for private LAN self-signed hosts
        val tm = arrayOf<javax.net.ssl.TrustManager>(object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) {}
            override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
                val leaf = chain?.firstOrNull() ?: throw CertificateException("Missing server certificate")
                val actualPin = ClassroomSupport.certFingerprintShort(leaf)
                if (savedPin == null || savedPin != actualPin) {
                    throw CertPinMismatchException(host, actualPin, savedPin)
                }
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        })
        val sc = SSLContext.getInstance("TLS").apply { init(null, tm, SecureRandom()) }
        conn.sslSocketFactory = sc.socketFactory
        conn.setHostnameVerifier { h, _ -> h.equals(host, ignoreCase = true) }
    }
    conn.connectTimeout = 6000
    conn.readTimeout = readTimeoutMs
    return conn
}

private fun fetchPinnedLanText(context: Context, urlStr: String): LanFetchResult<String> {
    return try {
        val conn = openPinnedLanConnection(context, urlStr, 8000)
        conn.connect()
        if (conn.responseCode !in 200..299) {
            return LanFetchResult.Err("HTTP ${conn.responseCode}")
        }
        val body = conn.inputStream.bufferedReader().use { it.readText() }
        LanFetchResult.Ok(body)
    } catch (e: Exception) {
        val pinErr = (e as? CertPinMismatchException) ?: (e.cause as? CertPinMismatchException)
        if (pinErr != null) LanFetchResult.CertPrompt(pinErr.host, pinErr.newPin, pinErr.oldPin)
        else LanFetchResult.Err(e.message ?: "Connection failed")
    }
}

private fun downloadTrustedLanFile(
    context: Context,
    dlUrl: String,
    fileName: String,
    mimeType: String,
    onRetryAfterPin: () -> Unit
) {
    val safeName = ClassroomSupport.sanitizeFileName(fileName)
    Toast.makeText(context, "Saving $safeName...", Toast.LENGTH_SHORT).show()
    thread {
        try {
            val conn = openPinnedLanConnection(context, dlUrl, 30000)
            conn.connect()
            if (conn.responseCode !in 200..299) throw IllegalStateException("HTTP ${conn.responseCode}")
            conn.inputStream.use { input ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, mimeType.ifBlank { "application/octet-stream" })
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("Could not create download entry")
                    context.contentResolver.openOutputStream(uri)?.use { out -> input.copyTo(out) }
                } else {
                    @Suppress("DEPRECATION")
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    if (!dir.exists()) dir.mkdirs()
                    FileOutputStream(File(dir, safeName)).use { out -> input.copyTo(out) }
                }
            }
            Handler(Looper.getMainLooper()).post {
                Toast.makeText(context, "Saved to Downloads: $safeName", Toast.LENGTH_LONG).show()
            }
        } catch (e: Exception) {
            val pinErr = (e as? CertPinMismatchException) ?: (e.cause as? CertPinMismatchException)
            Handler(Looper.getMainLooper()).post {
                if (pinErr != null) {
                    showCertTrustDialog(context, pinErr.host, pinErr.newPin, pinErr.oldPin, onRetryAfterPin) {
                        Toast.makeText(context, "Download cancelled (certificate not trusted).", Toast.LENGTH_SHORT).show()
                    }
                } else {
                    Toast.makeText(context, "Download failed: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }
}

private fun triggerApkInstall(context: Context, apkFile: File) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        Toast.makeText(context, "Allow 'Install unknown apps' once, then tap Install again.", Toast.LENGTH_LONG).show()
        try {
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                    data = "package:${context.packageName}".toUri()
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            )
        } catch (_: Exception) {}
        return
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
    val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(installIntent)
}

@Composable
private fun OfflineClassroomApp() {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val appPrefs = remember { context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE) }
    val hostState by ClassroomHostService.state.collectAsState()

    var startupStep by remember { mutableStateOf(StartupStep.LOADING) }
    var activeTab by remember { mutableStateOf(AppTab.HOME) }
    var webUrl by remember { mutableStateOf<String?>(null) }
    var joinUrl by remember { mutableStateOf(appPrefs.getString("last_url", "https://192.168.43.1:3000") ?: "https://192.168.43.1:3000") }
    var roomName by remember { mutableStateOf("class-101") }
    var profile by remember { mutableStateOf(loadProfile(context)) }
    var permTick by remember { mutableIntStateOf(0) }
    val localApk = remember { ClassroomSupport.getInstalledApkInfo(context) }

    val permLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        permTick++
        if (startupStep == StartupStep.PERMISSIONS && requiredPermissions().all { isGranted(context, it) }) {
            startupStep = StartupStep.PROFILE
        }
    }

    val qrScanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        val raw = result.contents?.trim() ?: return@rememberLauncherForActivityResult
        val wifi = parseWifiQr(raw)
        if (wifi != null) {
            val (ssid, pass) = wifi
            AlertDialog.Builder(context)
                .setTitle("Wi-Fi Hotspot Scanned")
                .setMessage("Network: $ssid\nPassword: $pass\n\nCopy password and connect in Wi-Fi settings?")
                .setPositiveButton("Copy & Open Wi-Fi") { _, _ ->
                    if (pass.isNotEmpty()) copyToClipboard(context, pass)
                    try {
                        context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK })
                    } catch (_: Exception) {}
                }
                .setNegativeButton("Close", null)
                .show()
        } else if (raw.startsWith("http://", true) || raw.startsWith("https://", true)) {
            appPrefs.edit().putString("last_url", raw).apply()
            joinUrl = raw
            webUrl = raw
        } else {
            val fixed = normalizeUrl(raw)
            joinUrl = fixed
            Toast.makeText(context, "Scanned: $raw", Toast.LENGTH_SHORT).show()
        }
    }

    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(550)
        val savedProfile = loadProfile(context)
        profile = savedProfile
        val onboardingDone = appPrefs.getBoolean("onboarding_done", false) || savedProfile.name.isNotBlank()
        val allPermsOk = requiredPermissions().all { isGranted(context, it) }
        startupStep = when {
            onboardingDone -> {
                if (!appPrefs.getBoolean("onboarding_done", false)) {
                    appPrefs.edit().putBoolean("onboarding_done", true).apply()
                }
                StartupStep.READY
            }
            !allPermsOk -> StartupStep.PERMISSIONS
            else -> StartupStep.PROFILE
        }
    }

    // First-time startup flow: Splash -> Permissions -> Profile -> Dashboard (skipped on updates!)
    when (startupStep) {
        StartupStep.LOADING -> {
            StartupLoadingScreen(institution = profile.institution)
            return
        }
        StartupStep.PERMISSIONS -> {
            OnboardingPermissionsScreen(
                permTick = permTick,
                onAllowAll = {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    val missing = requiredPermissions().filter { !isGranted(context, it) }
                    if (missing.isEmpty()) startupStep = StartupStep.PROFILE
                    else permLauncher.launch(missing.toTypedArray())
                },
                onOpenSettings = {
                    try {
                        context.startActivity(
                            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                                data = "package:${context.packageName}".toUri()
                                flags = Intent.FLAG_ACTIVITY_NEW_TASK
                            }
                        )
                    } catch (_: Exception) {}
                },
                onContinue = {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    startupStep = StartupStep.PROFILE
                }
            )
            return
        }
        StartupStep.PROFILE -> {
            OnboardingProfileScreen(
                initialProfile = profile,
                onSaveAndFinish = { updated ->
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    saveProfile(context, updated)
                    appPrefs.edit().putBoolean("onboarding_done", true).apply()
                    profile = loadProfile(context)
                    startupStep = StartupStep.READY
                    Toast.makeText(context, "Setup complete! Welcome to Offline Classroom.", Toast.LENGTH_SHORT).show()
                }
            )
            return
        }
        StartupStep.READY -> Unit
    }

    // Full-screen chrome-less WebView overlay when inside the classroom web app
    val currentWebUrl = webUrl
    if (currentWebUrl != null) {
        ClassroomWebViewScreen(
            url = currentWebUrl,
            onProfileChanged = { profile = loadProfile(context) },
            onExit = { webUrl = null }
        )
        return
    }

    BackHandler(enabled = activeTab != AppTab.HOME) {
        activeTab = AppTab.HOME
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(BgCanvas)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (activeTab) {
                AppTab.HOME -> HomeTab(
                    profile = profile,
                    permTick = permTick,
                    hostRunning = hostState.serverRunning,
                    joinUrl = joinUrl,
                    onJoinUrlChange = { joinUrl = it },
                    onOpenProfile = { activeTab = AppTab.PROFILE },
                    onRequestPermissions = { permLauncher.launch(requiredPermissions()) },
                    onJoinClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        val clean = normalizeUrl(joinUrl)
                        appPrefs.edit().putString("last_url", clean).apply()
                        joinUrl = clean
                        webUrl = clean
                    },
                    onScanQrClick = {
                        if (!isGranted(context, Manifest.permission.CAMERA)) {
                            permLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                        } else {
                            qrScanner.launch(
                                ScanOptions()
                                    .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                                    .setPrompt("Scan Classroom or Wi-Fi QR Code")
                                    .setBeepEnabled(false)
                                    .setOrientationLocked(false)
                            )
                        }
                    }
                )

                AppTab.HOST -> HostTab(
                    hostState = hostState,
                    roomName = roomName,
                    onRoomNameChange = { roomName = it },
                    onStartServer = {
                        val missing = requiredPermissions().filter { !isGranted(context, it) }
                        if (missing.isNotEmpty()) permLauncher.launch(missing.toTypedArray())
                        ClassroomHostService.sendAction(context, ClassroomHostService.ACTION_START_SERVER)
                    },
                    onRefreshIp = { ClassroomHostService.sendAction(context, ClassroomHostService.ACTION_REFRESH_IP) },
                    onStartHotspot = { ClassroomHostService.sendAction(context, ClassroomHostService.ACTION_START_HOTSPOT) },
                    onStopHotspot = { ClassroomHostService.sendAction(context, ClassroomHostService.ACTION_STOP_HOTSPOT) },
                    onOpenHotspotSettings = { openHotspotSettings(context) },
                    onOpenRoomAsHost = {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        val safeRoom = roomName.trim().ifEmpty { "class-101" }
                        webUrl = "http://127.0.0.1:${ClassroomHostService.LOCAL_HTTP_PORT}/?room=${Uri.encode(safeRoom)}"
                    },
                    onStopServer = {
                        ClassroomHostService.sendAction(context, ClassroomHostService.ACTION_STOP_ALL)
                    }
                )

                AppTab.ROOMS -> RoomsTab(
                    defaultUrl = if (hostState.serverRunning) "http://127.0.0.1:${ClassroomHostService.LOCAL_HTTP_PORT}" else joinUrl,
                    onJoinRoomUrl = { target ->
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        webUrl = target
                    }
                )

                AppTab.UPDATES -> UpdatesTab(
                    localApk = localApk,
                    shareBaseUrl = hostState.lanUrls.firstOrNull() ?: originOf(joinUrl)
                )

                AppTab.PROFILE -> ProfileTab(
                    initialProfile = profile,
                    permTick = permTick,
                    onRequestPermissions = { permLauncher.launch(requiredPermissions()) },
                    onSave = { updated ->
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        saveProfile(context, updated)
                        profile = loadProfile(context)
                        Toast.makeText(context, "Profile saved on this device!", Toast.LENGTH_SHORT).show()
                    }
                )
            }
        }

        BottomNavBar(
            activeTab = activeTab,
            onSelect = { tab ->
                if (tab != activeTab) {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    activeTab = tab
                }
            }
        )
    }
}

@Composable
private fun BottomNavBar(activeTab: AppTab, onSelect: (AppTab) -> Unit) {
    Surface(color = SurfaceWhite, modifier = Modifier.fillMaxWidth()) {
        Column {
            HorizontalDivider(color = BorderSlate)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(62.dp)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                AppTab.entries.forEach { tab ->
                    val selected = tab == activeTab
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clickable(
                                indication = null,
                                interactionSource = remember { MutableInteractionSource() }
                            ) { onSelect(tab) }
                            .padding(vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(width = 48.dp, height = 28.dp)
                                .background(if (selected) BlueTint else Color.Transparent, RoundedCornerShape(999.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(tab.iconRes),
                                contentDescription = tab.label,
                                tint = if (selected) RoyalBlue else TextSoft,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        Text(
                            text = tab.label,
                            color = if (selected) RoyalBlue else TextSoft,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HomeTab(
    profile: UserProfile,
    permTick: Int,
    hostRunning: Boolean,
    joinUrl: String,
    onJoinUrlChange: (String) -> Unit,
    onOpenProfile: () -> Unit,
    onRequestPermissions: () -> Unit,
    onJoinClick: () -> Unit,
    onScanQrClick: () -> Unit
) {
    val context = LocalContext.current
    val camOk = remember(permTick) { isGranted(context, Manifest.permission.CAMERA) }
    val micOk = remember(permTick) { isGranted(context, Manifest.permission.RECORD_AUDIO) }
    val notifOk = remember(permTick) {
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isGranted(context, Manifest.permission.POST_NOTIFICATIONS)
    }
    val wifiOk = remember(permTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) isGranted(context, Manifest.permission.NEARBY_WIFI_DEVICES)
        else isGranted(context, Manifest.permission.ACCESS_FINE_LOCATION)
    }
    val allPermsOk = camOk && micOk && notifOk && wifiOk

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        WhiteCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                BrandLogo(sizeDp = 48, radiusDp = 14)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        profile.institution.ifBlank { "Offline Classroom" },
                        color = TextDark,
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        "Offline Wi-Fi Classroom • No Internet Needed",
                        color = RoyalBlue,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                StatusPill(text = if (hostRunning) "Hosting" else "Offline Ready", ok = true)
            }
            Spacer(Modifier.height(12.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BlueTint, RoundedCornerShape(10.dp))
                    .border(1.dp, BlueBorder, RoundedCornerShape(10.dp))
                    .clickable(onClick = onOpenProfile)
                    .padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).background(profile.colorInt()),
                    contentAlignment = Alignment.Center
                ) {
                    Text(profile.initials(), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        profile.name.ifBlank { "Set up your profile once" },
                        color = TextDark,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        if (profile.name.isNotBlank()) profile.subtitle() else "Saved locally — no re-typing name",
                        color = TextMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        WhiteCard {
            Text("How It Works", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Spacer(Modifier.height(8.dp))
            HowStepRow("1", "Start Hotspot", "Host turns on Phone Hotspot (Mobile Data OFF gives fastest P2P).")
            HowStepRow("2", "Share or Scan QR", "Friends connect to the Wi-Fi and scan the Room QR (or App APK QR).")
            HowStepRow("3", "Teach & Share Offline", "Front/back video, voice, chat, attendance CSV & 50 MB files.")
        }

        if (!allPermsOk) {
            WhiteCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Permissions Needed", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text("Allow Camera, Mic, Wi-Fi & Notifications for hosting/joining.", color = TextMuted, fontSize = 12.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                    Button(onClick = onRequestPermissions, colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)) {
                        Text("Allow", fontSize = 12.sp)
                    }
                }
            }
        }

        WhiteCard {
            Text("Join a Classroom", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
            Text(
                "Connect to the host Wi-Fi hotspot first, then scan QR or enter the host link.",
                color = TextMuted,
                fontSize = 13.sp
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = joinUrl,
                onValueChange = onJoinUrlChange,
                label = { Text("Host URL") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedButton(
                    onClick = onScanQrClick,
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, BlueBorder)
                ) { Text("Scan QR", color = RoyalBlue) }
                Button(
                    onClick = onJoinClick,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = DarkBlue)
                ) { Text("Join Room") }
            }
        }
    }
}

@Composable
private fun HostTab(
    hostState: HostState,
    roomName: String,
    onRoomNameChange: (String) -> Unit,
    onStartServer: () -> Unit,
    onRefreshIp: () -> Unit,
    onStartHotspot: () -> Unit,
    onStopHotspot: () -> Unit,
    onOpenHotspotSettings: () -> Unit,
    onOpenRoomAsHost: () -> Unit,
    onStopServer: () -> Unit
) {
    val context = LocalContext.current
    val baseLanUrl = hostState.lanUrls.firstOrNull() ?: "https://192.168.43.1:${ClassroomHostService.HTTPS_PORT}"
    val safeRoom = roomName.trim().ifEmpty { "class-101" }
    val shareUrl = "$baseLanUrl/?room=${Uri.encode(safeRoom)}"
    val roomQr = remember(shareUrl) { ClassroomSupport.generateQrBitmap(shareUrl, 400) }
    val wifiQr = remember(hostState.hotspotSsid, hostState.hotspotPassword) {
        if (hostState.hotspotActive && hostState.hotspotSsid.isNotEmpty()) {
            ClassroomSupport.generateQrBitmap("WIFI:T:WPA;S:${hostState.hotspotSsid};P:${hostState.hotspotPassword};;", 340)
        } else null
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Host Dashboard", color = TextDark, fontSize = 20.sp, fontWeight = FontWeight.Bold)
            StatusPill(
                text = if (hostState.serverRunning) "Live • ${hostState.connectedUsers} online" else "Stopped",
                ok = hostState.serverRunning
            )
        }

        if (!hostState.serverRunning) {
            WhiteCard {
                Text("Server is not running", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Text("Start the embedded local server to share a room QR, hotspot, or APK with classmates.", color = TextMuted, fontSize = 13.sp)
                Spacer(Modifier.height(10.dp))
                Button(
                    onClick = onStartServer,
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
                ) { Text("Start Hosting Server") }
            }
            return@Column
        }

        if (hostState.hasCellularClat) {
            Card(
                colors = CardDefaults.cardColors(containerColor = WarnBg),
                border = BorderStroke(1.dp, Color(0xFFFDE68A)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    "Mobile Data detected — turn Mobile Data OFF for fastest Direct P2P video (Wi-Fi Relay still works while ON).",
                    color = WarnText,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }

        if (hostState.error != null) {
            Card(
                colors = CardDefaults.cardColors(containerColor = ErrBg),
                border = BorderStroke(1.dp, Color(0xFFFECACA)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(hostState.error, color = DangerRed, fontSize = 13.sp, modifier = Modifier.padding(12.dp))
            }
        }

        WhiteCard {
            Text("Step 1 — Wi-Fi Hotspot", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Spacer(Modifier.height(6.dp))
            if (hostState.hotspotActive) {
                Text("Wi-Fi: ${hostState.hotspotSsid}", fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = TextDark)
                Text("Password: ${hostState.hotspotPassword}", fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = TextDark)
                if (wifiQr != null) {
                    Spacer(Modifier.height(8.dp))
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Image(bitmap = wifiQr.asImageBitmap(), contentDescription = "Wi-Fi QR Code", modifier = Modifier.size(160.dp))
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onRefreshIp, modifier = Modifier.weight(1f)) { Text("Refresh IP", color = RoyalBlue) }
                    OutlinedButton(onClick = onStopHotspot, modifier = Modifier.weight(1f)) { Text("Stop Hotspot", color = DangerRed) }
                }
            } else {
                Text("Start Auto Hotspot (Wi-Fi QR) or use your phone's regular Mobile Hotspot.", color = TextMuted, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = onStartHotspot,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
                    ) { Text("Auto Hotspot") }
                    OutlinedButton(
                        onClick = onOpenHotspotSettings,
                        modifier = Modifier.weight(1f),
                        border = BorderStroke(1.dp, BorderSlate)
                    ) { Text("Settings", color = TextDark) }
                }
            }
        }

        WhiteCard {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Step 2 — Classroom QR", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                OutlinedButton(onClick = onRefreshIp, border = BorderStroke(1.dp, BlueBorder)) {
                    Text("Refresh IP", color = RoyalBlue, fontSize = 11.sp)
                }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = roomName,
                onValueChange = onRoomNameChange,
                label = { Text("Room Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            if (roomQr != null) {
                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Image(bitmap = roomQr.asImageBitmap(), contentDescription = "Room QR Code", modifier = Modifier.size(185.dp))
                }
            }
            Spacer(Modifier.height(6.dp))
            UrlChip(shareUrl)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedButton(
                    onClick = { copyToClipboard(context, shareUrl) },
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, BlueBorder)
                ) { Text("Copy URL", color = RoyalBlue) }
                Button(
                    onClick = onOpenRoomAsHost,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
                ) { Text("Step 3: Enter") }
            }
        }

        WhiteCard {
            Text("Server Log", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            Spacer(Modifier.height(6.dp))
            if (hostState.logs.isEmpty()) {
                Text("Waiting for events...", color = TextMuted, fontSize = 12.sp)
            } else {
                hostState.logs.forEach { line ->
                    Text("• $line", color = TextMuted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                }
            }
        }

        OutlinedButton(
            onClick = onStopServer,
            modifier = Modifier.fillMaxWidth(),
            border = BorderStroke(1.dp, Color(0xFFFECACA))
        ) { Text("Stop Hosting Server", color = DangerRed) }
    }
}

@Composable
private fun RoomsTab(defaultUrl: String, onJoinRoomUrl: (String) -> Unit) {
    val context = LocalContext.current
    var baseUrl by remember(defaultUrl) { mutableStateOf(defaultUrl) }
    var manualRoom by remember { mutableStateOf("class-101") }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var hostInst by remember { mutableStateOf<String?>(null) }
    var totalUsers by remember { mutableIntStateOf(0) }
    var rooms by remember { mutableStateOf<List<LiveRoomItem>>(emptyList()) }

    fun refreshRooms() {
        val cleanBase = originOf(baseUrl)
        loading = true
        errorMsg = null
        thread {
            val res = fetchPinnedLanText(context, "$cleanBase/health")
            Handler(Looper.getMainLooper()).post {
                loading = false
                when (res) {
                    is LanFetchResult.Ok -> {
                        try {
                            val json = JSONObject(res.data)
                            hostInst = json.optString("institution").ifBlank { null }
                            totalUsers = json.optInt("totalUsers", 0)
                            val arr = json.optJSONArray("rooms")
                            val list = mutableListOf<LiveRoomItem>()
                            if (arr != null) {
                                for (i in 0 until arr.length()) {
                                    val o = arr.getJSONObject(i)
                                    list.add(
                                        LiveRoomItem(
                                            roomId = o.optString("roomId"),
                                            count = o.optInt("count", 0),
                                            locked = o.optBoolean("locked", false),
                                            pinRequired = o.optBoolean("pinRequired", false)
                                        )
                                    )
                                }
                            }
                            rooms = list
                        } catch (e: Exception) {
                            errorMsg = "Invalid host response: ${e.message}"
                        }
                    }
                    is LanFetchResult.CertPrompt -> {
                        showCertTrustDialog(context, res.host, res.newPin, res.oldPin, { refreshRooms() }) {
                            errorMsg = "Certificate not trusted."
                        }
                    }
                    is LanFetchResult.Err -> errorMsg = "Host unreachable: ${res.message}"
                }
            }
        }
    }

    LaunchedEffect(Unit) { refreshRooms() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Live Rooms", color = TextDark, fontSize = 20.sp, fontWeight = FontWeight.Bold)

        WhiteCard {
            OutlinedTextField(
                value = baseUrl,
                onValueChange = { baseUrl = it },
                label = { Text("Host Server URL") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = { refreshRooms() },
                enabled = !loading,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
            ) { Text(if (loading) "Checking..." else "Refresh Rooms") }
            if (hostInst != null) {
                Spacer(Modifier.height(8.dp))
                Text("$hostInst • $totalUsers online", color = TextMuted, fontSize = 12.sp)
            }
            if (errorMsg != null) {
                Spacer(Modifier.height(8.dp))
                Text(errorMsg!!, color = DangerRed, fontSize = 12.sp)
            }
        }

        if (rooms.isEmpty()) {
            WhiteCard {
                Text("No active rooms yet", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text("Create or join a room below to start a session.", color = TextMuted, fontSize = 12.sp)
            }
        } else {
            rooms.forEach { r ->
                WhiteCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(r.roomId, color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
                                StatusPill("${r.count} online", ok = true)
                                if (r.pinRequired) StatusPill("PIN", ok = false)
                                if (r.locked) StatusPill("Locked", ok = false)
                            }
                        }
                        Button(
                            onClick = { onJoinRoomUrl("${originOf(baseUrl)}/?room=${Uri.encode(r.roomId)}") },
                            colors = ButtonDefaults.buttonColors(containerColor = DarkBlue)
                        ) { Text("Join", fontSize = 12.sp) }
                    }
                }
            }
        }

        WhiteCard {
            Text("Create or Join by Room Name", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = manualRoom,
                onValueChange = { manualRoom = it },
                label = { Text("Room Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = {
                    val safe = manualRoom.trim().ifEmpty { "class-101" }
                    onJoinRoomUrl("${originOf(baseUrl)}/?room=${Uri.encode(safe)}")
                },
                modifier = Modifier.fillMaxWidth(),
                border = BorderStroke(1.dp, BlueBorder)
            ) { Text("Open Room", color = RoyalBlue) }
        }
    }
}

@Composable
private fun UpdatesTab(
    localApk: ClassroomSupport.InstalledApkInfo?,
    shareBaseUrl: String
) {
    val context = LocalContext.current
    val localVersionCode = localApk?.versionCode ?: 4L
    val localVersionName = localApk?.versionName ?: "2.1.1"
    val apkUrl = "${originOf(shareBaseUrl)}/api/app/download"
    val apkQr = remember(apkUrl) { ClassroomSupport.generateQrBitmap(apkUrl, 340) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Offline Updates", color = TextDark, fontSize = 20.sp, fontWeight = FontWeight.Bold)

        WhiteCard {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    Text("Installed App", color = TextMuted, fontSize = 12.sp)
                    Text("Offline Classroom v$localVersionName", color = TextDark, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }
                StatusPill("Code $localVersionCode", ok = true)
            }
            if (localApk != null) {
                Spacer(Modifier.height(6.dp))
                Text("Size: ${formatBytes(localApk.size)}", color = TextMuted, fontSize = 12.sp)
                Text("SHA-256: ${localApk.sha256.take(16)}...", color = TextSoft, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
            }
        }

        WhiteCard {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Share App (.apk) Offline", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                StatusPill(
                    text = localApk?.let { "v${it.versionName} • ${formatBytes(it.size)}" } ?: "v$localVersionName",
                    ok = localApk != null
                )
            }
            Spacer(Modifier.height(4.dp))
            Text("Friends on your hotspot can scan this QR or open the link to install this exact APK without internet.", color = TextMuted, fontSize = 12.sp)
            if (apkQr != null) {
                Spacer(Modifier.height(10.dp))
                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Image(bitmap = apkQr.asImageBitmap(), contentDescription = "App APK QR Code", modifier = Modifier.size(168.dp))
                }
            }
            Spacer(Modifier.height(8.dp))
            UrlChip(apkUrl)
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = { copyToClipboard(context, apkUrl) },
                modifier = Modifier.fillMaxWidth(),
                border = BorderStroke(1.dp, BlueBorder)
            ) { Text("Copy APK Download Link", color = RoyalBlue) }
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = BlueTint),
            border = BorderStroke(1.dp, BlueBorder),
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                "Note: Updates must be signed with the same key as this installed app. First time only, Android will ask you to allow 'Install unknown apps'.",
                color = DarkBlue,
                fontSize = 12.sp,
                modifier = Modifier.padding(12.dp)
            )
        }
    }
}

@Composable
private fun StartupLoadingScreen(institution: String) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceWhite)
            .statusBarsPadding()
            .navigationBarsPadding(),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier.padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            BrandLogo(sizeDp = 72, radiusDp = 22)
            Text("Offline Classroom", color = TextDark, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text(
                institution.ifBlank { "Local Wi-Fi Video, Voice, Chat & Notes" },
                color = TextMuted,
                fontSize = 13.sp
            )
            Spacer(Modifier.height(4.dp))
            LinearProgressIndicator(modifier = Modifier.width(180.dp), color = RoyalBlue, trackColor = BlueBorder)
            Text("Checking saved setup...", color = TextSoft, fontSize = 12.sp)
        }
    }
}

@Composable
private fun OnboardingPermissionsScreen(
    permTick: Int,
    onAllowAll: () -> Unit,
    onOpenSettings: () -> Unit,
    onContinue: () -> Unit
) {
    val context = LocalContext.current
    val camOk = remember(permTick) { isGranted(context, Manifest.permission.CAMERA) }
    val micOk = remember(permTick) { isGranted(context, Manifest.permission.RECORD_AUDIO) }
    val notifOk = remember(permTick) {
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isGranted(context, Manifest.permission.POST_NOTIFICATIONS)
    }
    val wifiOk = remember(permTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) isGranted(context, Manifest.permission.NEARBY_WIFI_DEVICES)
        else isGranted(context, Manifest.permission.ACCESS_FINE_LOCATION)
    }
    val allOk = camOk && micOk && notifOk && wifiOk

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(BgCanvas)
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            BrandLogo(sizeDp = 40, radiusDp = 12)
            StatusPill("Step 1 of 2 • First-Time Setup", ok = true)
        }
        Text("Allow App Permissions", color = TextDark, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Text(
            "Asked once during setup and kept automatically across future app updates. Everything stays 100% offline on local Wi-Fi.",
            color = TextMuted,
            fontSize = 13.sp
        )

        WhiteCard {
            PermissionDetailRow("Camera", "Live video classes & QR code scanner", camOk)
            HorizontalDivider(color = BgCanvas, modifier = Modifier.padding(vertical = 8.dp))
            PermissionDetailRow("Microphone", "Live voice & audio classrooms", micOk)
            HorizontalDivider(color = BgCanvas, modifier = Modifier.padding(vertical = 8.dp))
            PermissionDetailRow("Notifications", "Keeps the host server running reliably", notifOk)
            HorizontalDivider(color = BgCanvas, modifier = Modifier.padding(vertical = 8.dp))
            PermissionDetailRow("Wi-Fi / Hotspot", "Auto hotspot & local classroom discovery", wifiOk)
        }

        Spacer(Modifier.height(4.dp))
        Button(
            onClick = if (allOk) onContinue else onAllowAll,
            modifier = Modifier.fillMaxWidth().height(50.dp),
            colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
        ) {
            Text(if (allOk) "Continue to Profile →" else "Allow Permissions", fontSize = 15.sp)
        }

        if (!allOk) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = onOpenSettings,
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, BorderSlate)
                ) { Text("App Settings", color = TextDark, fontSize = 12.sp) }
                OutlinedButton(
                    onClick = onContinue,
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, BlueBorder)
                ) { Text("Continue Anyway", color = RoyalBlue, fontSize = 12.sp) }
            }
        }
    }
}

@Composable
private fun OnboardingProfileScreen(
    initialProfile: UserProfile,
    onSaveAndFinish: (UserProfile) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(BgCanvas)
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            BrandLogo(sizeDp = 40, radiusDp = 12)
            StatusPill("Step 2 of 2 • One-Time Profile", ok = true)
        }
        Text("Create Your Profile", color = TextDark, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Text(
            "Saved on this device once — you won't be asked again on restarts or app updates.",
            color = TextMuted,
            fontSize = 13.sp
        )
        ProfileFormCard(
            initialProfile = initialProfile,
            buttonLabel = "Save & Open Dashboard →",
            onSave = onSaveAndFinish
        )
    }
}

@Composable
private fun PermissionDetailRow(title: String, desc: String, granted: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            Text(desc, color = TextMuted, fontSize = 12.sp)
        }
        Spacer(Modifier.width(8.dp))
        StatusPill(text = if (granted) "Allowed" else "Needed", ok = granted)
    }
}

@Composable
private fun HowStepRow(num: String, title: String, desc: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Box(
            modifier = Modifier.size(24.dp).clip(CircleShape).background(BlueTint).border(1.dp, BlueBorder, CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Text(num, color = RoyalBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            Text(desc, color = TextMuted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun ProfileFormCard(
    initialProfile: UserProfile,
    buttonLabel: String,
    onSave: (UserProfile) -> Unit
) {
    var name by remember(initialProfile) { mutableStateOf(initialProfile.name) }
    var role by remember(initialProfile) { mutableStateOf(initialProfile.role) }
    var rollNo by remember(initialProfile) { mutableStateOf(initialProfile.rollNo) }
    var branch by remember(initialProfile) { mutableStateOf(initialProfile.branch) }
    var institution by remember(initialProfile) { mutableStateOf(initialProfile.institution) }
    var avatarColor by remember(initialProfile) { mutableStateOf(initialProfile.avatarColor) }

    val preview = UserProfile(name, role, rollNo, branch, institution, avatarColor)

    WhiteCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                modifier = Modifier.size(48.dp).clip(CircleShape).background(preview.colorInt()),
                contentAlignment = Alignment.Center
            ) {
                Text(preview.initials(), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            }
            Column {
                Text(name.ifBlank { "Student" }, color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                Text(preview.subtitle().ifBlank { "Saved locally on this device" }, color = TextMuted, fontSize = 12.sp)
            }
        }
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Full Name *") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        Text("Role", color = TextMuted, fontSize = 12.sp)
        Spacer(Modifier.height(4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            listOf("student" to "Student", "faculty" to "Faculty / Host").forEach { (value, label) ->
                val active = role == value
                OutlinedButton(
                    onClick = { role = value },
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, if (active) RoyalBlue else BorderSlate),
                    colors = ButtonDefaults.outlinedButtonColors(containerColor = if (active) BlueTint else SurfaceWhite)
                ) { Text(label, color = if (active) RoyalBlue else TextDark, fontSize = 12.sp) }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = rollNo,
                onValueChange = { rollNo = it },
                label = { Text("Roll No / ID") },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
            OutlinedTextField(
                value = branch,
                onValueChange = { branch = it },
                label = { Text("Class / Branch") },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
        }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = institution,
            onValueChange = { institution = it },
            label = { Text("Institution / College Name") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(10.dp))
        Text("Avatar Color", color = TextMuted, fontSize = 12.sp)
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AVATAR_COLORS.forEach { (hex, _) ->
                val selected = avatarColor.equals(hex, ignoreCase = true)
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(Color(AndroidColor.parseColor(hex)))
                        .border(if (selected) 3.dp else 0.dp, if (selected) TextDark else Color.Transparent, CircleShape)
                        .clickable { avatarColor = hex }
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        Button(
            onClick = { onSave(preview) },
            enabled = name.trim().isNotEmpty(),
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = RoyalBlue)
        ) { Text(buttonLabel) }
    }
}

@Composable
private fun ProfileTab(
    initialProfile: UserProfile,
    permTick: Int,
    onRequestPermissions: () -> Unit,
    onSave: (UserProfile) -> Unit
) {
    val context = LocalContext.current
    val camOk = remember(permTick) { isGranted(context, Manifest.permission.CAMERA) }
    val micOk = remember(permTick) { isGranted(context, Manifest.permission.RECORD_AUDIO) }
    val notifOk = remember(permTick) {
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isGranted(context, Manifest.permission.POST_NOTIFICATIONS)
    }
    val wifiOk = remember(permTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) isGranted(context, Manifest.permission.NEARBY_WIFI_DEVICES)
        else isGranted(context, Manifest.permission.ACCESS_FINE_LOCATION)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Your Profile", color = TextDark, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        ProfileFormCard(initialProfile = initialProfile, buttonLabel = "Save Profile", onSave = onSave)

        WhiteCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Device Permissions", color = TextDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                if (!(camOk && micOk && notifOk && wifiOk)) {
                    OutlinedButton(onClick = onRequestPermissions, border = BorderStroke(1.dp, BlueBorder)) {
                        Text("Allow All", color = RoyalBlue, fontSize = 12.sp)
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            PermissionRow("Camera", camOk)
            PermissionRow("Microphone", micOk)
            PermissionRow("Notifications (Host Service)", notifOk)
            PermissionRow("Wi-Fi / Hotspot", wifiOk)
        }
    }
}

private class AndroidProfileBridge(
    private val context: Context,
    private val onSaved: () -> Unit
) {
    @JavascriptInterface
    fun getProfileJson(): String = loadProfile(context).toJson().toString()

    @JavascriptInterface
    fun saveProfileJson(raw: String) {
        try {
            val json = JSONObject(raw)
            saveProfile(
                context,
                UserProfile(
                    name = json.optString("name", ""),
                    role = json.optString("role", "student"),
                    rollNo = json.optString("rollNo", ""),
                    branch = json.optString("branch", ""),
                    institution = json.optString("institution", ""),
                    avatarColor = json.optString("avatarColor", "#2563eb")
                )
            )
            Handler(Looper.getMainLooper()).post { onSaved() }
        } catch (_: Exception) {}
    }
}

@SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
@Composable
private fun ClassroomWebViewScreen(
    url: String,
    onProfileChanged: () -> Unit,
    onExit: () -> Unit
) {
    val context = LocalContext.current
    var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    val filePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        pendingFileCallback?.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
        pendingFileCallback = null
    }

    // Confirm before leaving if user is inside a live classroom session
    BackHandler {
        val wv = webViewRef
        if (wv == null) {
            onExit()
            return@BackHandler
        }
        wv.evaluateJavascript("document.body.classList.contains('in-room')") { result ->
            if (result == "true") {
                AlertDialog.Builder(context)
                    .setTitle("Leave Classroom?")
                    .setMessage("Return to the Offline Classroom app screen?")
                    .setPositiveButton("Leave") { _, _ -> onExit() }
                    .setNegativeButton("Stay", null)
                    .show()
            } else {
                onExit()
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceWhite)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                WebView(ctx).apply {
                    webViewRef = this
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    overScrollMode = View.OVER_SCROLL_NEVER
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = true
                    settings.cacheMode = WebSettings.LOAD_NO_CACHE
                    settings.mediaPlaybackRequiresUserGesture = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    settings.allowFileAccess = false
                    settings.setSupportZoom(false)
                    settings.builtInZoomControls = false
                    settings.displayZoomControls = false
                    clearCache(true)

                    addJavascriptInterface(AndroidProfileBridge(ctx, onProfileChanged), "AndroidProfileBridge")

                    setDownloadListener { dlUrl, _, contentDisposition, mimeType, _ ->
                        val fileName = URLUtil.guessFileName(dlUrl, contentDisposition, mimeType)
                        val dlHost = dlUrl.toUri().host
                        val isHttps = dlUrl.startsWith("https://", ignoreCase = true)
                        if (isHttps && dlHost != null && ClassroomSupport.isPrivateLanHost(dlHost)) {
                            val retry: () -> Unit = {
                                downloadTrustedLanFile(ctx, dlUrl, fileName, mimeType ?: "application/octet-stream") {}
                            }
                            downloadTrustedLanFile(ctx, dlUrl, fileName, mimeType ?: "application/octet-stream", retry)
                        } else {
                            try {
                                val req = DownloadManager.Request(dlUrl.toUri()).apply {
                                    setTitle(fileName)
                                    setDescription("Offline Classroom file")
                                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                                }
                                val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                                dm.enqueue(req)
                                Toast.makeText(ctx, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
                            } catch (_: Exception) {
                                Toast.makeText(ctx, "Download failed.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }

                    webViewClient = object : WebViewClient() {
                        @SuppressLint("WebViewClientOnReceivedSslError")
                        override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                            val host = (error?.url ?: url).toUri().host
                            if (host != null && ClassroomSupport.isPrivateLanHost(host)) {
                                val cert = extractX509Cert(error?.certificate)
                                val newPin = ClassroomSupport.certFingerprintShort(cert)
                                val oldPin = getSavedPin(ctx, host)
                                if (newPin != "unknown" && oldPin != null && oldPin == newPin) {
                                    handler?.proceed()
                                } else {
                                    showCertTrustDialog(
                                        context = context,
                                        host = host,
                                        newPin = newPin,
                                        oldPin = oldPin,
                                        onTrust = { handler?.proceed() },
                                        onCancel = { handler?.cancel() }
                                    )
                                }
                            } else {
                                handler?.cancel()
                            }
                        }
                    }

                    webChromeClient = object : WebChromeClient() {
                        override fun onPermissionRequest(request: PermissionRequest) {
                            val allowed = mutableListOf<String>()
                            if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && isGranted(ctx, Manifest.permission.CAMERA)) {
                                allowed.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                            }
                            if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) && isGranted(ctx, Manifest.permission.RECORD_AUDIO)) {
                                allowed.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                            }
                            if (allowed.isNotEmpty()) request.grant(allowed.toTypedArray()) else request.deny()
                        }

                        override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                            if (consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                                ClassroomHostService.addLog("Web: ${consoleMessage.message()}")
                            }
                            return super.onConsoleMessage(consoleMessage)
                        }

                        override fun onShowFileChooser(
                            webView: WebView?,
                            filePathCallback: ValueCallback<Array<Uri>>,
                            fileChooserParams: FileChooserParams
                        ): Boolean {
                            pendingFileCallback?.onReceiveValue(null)
                            pendingFileCallback = filePathCallback
                            return try {
                                filePicker.launch(arrayOf("*/*"))
                                true
                            } catch (_: Exception) {
                                pendingFileCallback = null
                                false
                            }
                        }
                    }

                    loadUrl(url)
                }
            }
        )
    }
}

@Composable
private fun BrandLogo(sizeDp: Int = 46, radiusDp: Int = 12) {
    Box(
        modifier = Modifier
            .size(sizeDp.dp)
            .background(RoyalBlue, RoundedCornerShape(radiusDp.dp)),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(R.drawable.ic_brand_cap),
            contentDescription = "Offline Classroom",
            tint = Color.White,
            modifier = Modifier.size((sizeDp * 0.56f).dp)
        )
    }
}

@Composable
private fun WhiteCard(content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = SurfaceWhite),
        border = BorderStroke(1.dp, BorderSlate)
    ) {
        Column(modifier = Modifier.padding(16.dp)) { content() }
    }
}

@Composable
private fun UrlChip(text: String) {
    Box(modifier = Modifier.fillMaxWidth().background(BlueTint, RoundedCornerShape(8.dp)).padding(10.dp)) {
        Text(text, color = DarkBlue, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
    }
}

@Composable
private fun PermissionRow(label: String, granted: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, color = TextMuted, fontSize = 13.sp)
        StatusPill(text = if (granted) "Allowed" else "Needed", ok = granted)
    }
}

@Composable
private fun StatusPill(text: String, ok: Boolean) {
    Box(
        modifier = Modifier
            .background(if (ok) OkBg else WarnBg, RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 3.dp)
    ) {
        Text(text = text, color = if (ok) OkText else WarnText, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
    }
}
