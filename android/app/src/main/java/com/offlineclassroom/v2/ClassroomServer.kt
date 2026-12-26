package com.offlineclassroom.v2

import android.content.Context
import android.content.res.AssetManager
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

data class ClassroomUser(
    val id: String,
    val username: String,
    val role: String,
    val rollNo: String,
    val branch: String,
    val avatarColor: String,
    val roomId: String,
    @Volatile var micOn: Boolean = false,
    @Volatile var camOn: Boolean = false,
    @Volatile var sharing: Boolean = false,
    @Volatile var transport: String = "p2p",
    @Volatile var lastChatAt: Long = 0L
)

data class AttendanceRecord(
    val socketId: String,
    val username: String,
    val role: String,
    val rollNo: String,
    val branch: String,
    val joinTime: String,
    @Volatile var leaveTime: String = ""
)

class RoomState(
    val roomId: String,
    @Volatile var pin: String,
    @Volatile var locked: Boolean,
    @Volatile var hostId: String,
    @Volatile var hostToken: String,
    @Volatile var institution: String
) {
    val history = CopyOnWriteArrayList<JSONObject>()
    val attendance = CopyOnWriteArrayList<AttendanceRecord>()
}

data class PinAttempt(var count: Int = 0, var lockedUntil: Long = 0L)

data class SharedFileMeta(
    val id: String,
    val roomId: String,
    val name: String,
    val size: Long,
    val mime: String,
    val senderId: String,
    val senderName: String,
    val time: String,
    val diskFile: File
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("name", name)
        .put("size", size)
        .put("mime", mime)
        .put("senderId", senderId)
        .put("senderName", senderName)
        .put("downloadUrl", "/api/files/$id")
        .put("time", time)
}

class ClassroomHub(
    private val appContext: Context,
    val httpsPort: Int,
    private val filesDir: File,
    private val onStatsChanged: (userCount: Int, logLine: String?) -> Unit
) {
    private val startedAt = System.currentTimeMillis()
    private val clients = ConcurrentHashMap<String, NanoWSD.WebSocket>()
    private val users = ConcurrentHashMap<String, ClassroomUser>()
    private val rooms = ConcurrentHashMap<String, RoomState>()
    private val filesById = ConcurrentHashMap<String, SharedFileMeta>()
    private val pinAttempts = ConcurrentHashMap<String, PinAttempt>()
    private val sendExecutor = Executors.newSingleThreadExecutor()
    private val timeFormat = SimpleDateFormat("hh:mm a", Locale.getDefault())
    private val attendFormat = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
    @Volatile private var hostInstitution: String = "Offline Classroom"
    @Volatile private var cachedApkInfo: ClassroomSupport.InstalledApkInfo? = null

    init {
        filesDir.mkdirs()
        // Cache APK SHA-256 once on startup so /api/app/version responds instantly
        sendExecutor.execute { cachedApkInfo = ClassroomSupport.getInstalledApkInfo(appContext) }
    }

    fun setInstitution(name: String) {
        val clean = cleanText(name, 60, "Offline Classroom")
        hostInstitution = clean
    }

    private fun cleanText(value: String?, maxLen: Int, fallback: String): String {
        val trimmed = (value ?: "").trim().replace(Regex("\\s+"), " ")
        return if (trimmed.isEmpty()) fallback else trimmed.take(maxLen)
    }

    fun cleanRoomId(value: String?): String {
        val cleaned = (value ?: "").trim().lowercase(Locale.ROOT)
            .replace(Regex("[^a-z0-9-_]"), "-")
            .replace(Regex("-+"), "-")
            .take(32)
        return cleaned.ifEmpty { "class-101" }
    }

    private fun cleanPin(value: String?): String {
        val digits = (value ?: "").replace(Regex("\\D"), "").take(6)
        return if (digits.length >= 4) digits else ""
    }

    private fun cleanRole(value: String?): String = if (value == "faculty") "faculty" else "student"

    private fun cleanColor(value: String?): String {
        val c = (value ?: "").lowercase(Locale.ROOT)
        return if (c in ALLOWED_COLORS) c else "#2563eb"
    }

    private fun cleanTransport(value: String?): String = if (value == "relay") "relay" else "p2p"

    private fun toPublicUser(u: ClassroomUser, r: RoomState?): JSONObject = JSONObject()
        .put("socketId", u.id)
        .put("username", u.username)
        .put("role", u.role)
        .put("rollNo", u.rollNo)
        .put("branch", u.branch)
        .put("avatarColor", u.avatarColor)
        .put("isHost", r != null && r.hostId == u.id)
        .put("micOn", u.micOn)
        .put("camOn", u.camOn)
        .put("sharing", u.sharing)
        .put("transport", u.transport)

    fun registerClient(ws: NanoWSD.WebSocket): String {
        val id = UUID.randomUUID().toString().replace("-", "").take(12)
        clients[id] = ws
        val apk = cachedApkInfo
        sendJson(
            ws,
            "welcome",
            JSONObject()
                .put("id", id)
                .put("protocolVersion", 2)
                .put("appVersionCode", apk?.versionCode ?: 3L)
                .put("appVersionName", apk?.versionName ?: "2.1")
                .put("institution", hostInstitution)
                .put("relaySupported", true)
        )
        return id
    }

    fun unregisterClient(id: String) {
        leaveRoom(id)
        clients.remove(id)
        pinAttempts.keys.filter { it.startsWith("$id:") }.forEach { pinAttempts.remove(it) }
    }

    fun handleBinaryFrame(id: String, raw: ByteArray) {
        val sender = users[id] ?: return
        if (raw.size <= HEADER_LEN) return
        val frameType = raw[0].toInt() and 0xFF
        if (frameType != FRAME_AUDIO && frameType != FRAME_VIDEO) return
        val payloadLen = raw.size - HEADER_LEN
        if (frameType == FRAME_AUDIO && payloadLen > MAX_AUDIO_FRAME_BYTES) return
        if (frameType == FRAME_VIDEO && payloadLen > MAX_VIDEO_FRAME_BYTES) return

        val out = raw.copyOf()
        val idBytes = id.padEnd(12, ' ').toByteArray(Charsets.US_ASCII)
        System.arraycopy(idBytes, 0, out, 1, 12)

        sendExecutor.execute {
            for (peer in users.values) {
                if (peer.roomId != sender.roomId || peer.id == id) continue
                val ws = clients[peer.id] ?: continue
                try { if (ws.isOpen) ws.send(out) } catch (_: IOException) {}
            }
        }
    }

    fun handleMessage(id: String, rawText: String) {
        val msg = try { JSONObject(rawText) } catch (_: Exception) { return }
        val event = msg.optString("event", "")
        val data = msg.optJSONObject("data") ?: JSONObject()

        when (event) {
            "ping" -> clients[id]?.let { sendJson(it, "pong", JSONObject().put("t", data.opt("t"))) }

            "join-room" -> {
                val roomId = cleanRoomId(data.optString("roomId"))
                val existingRoom = rooms[roomId]
                if (existingRoom != null) {
                    if (existingRoom.locked) {
                        clients[id]?.let { sendJson(it, "join-denied", JSONObject().put("code", "ROOM_LOCKED").put("message", "This classroom is locked by the host.")) }
                        return
                    }
                    if (existingRoom.pin.isNotEmpty()) {
                        val key = "$id:$roomId"
                        val rec = pinAttempts.getOrPut(key) { PinAttempt() }
                        val now = System.currentTimeMillis()
                        if (now < rec.lockedUntil) {
                            val sec = ((rec.lockedUntil - now) / 1000L) + 1
                            clients[id]?.let { sendJson(it, "join-denied", JSONObject().put("code", "PIN_LOCKOUT").put("message", "Too many wrong PIN tries. Wait ${sec}s.")) }
                            return
                        }
                        val provided = data.optString("pin", "").replace(Regex("\\D"), "")
                        if (provided != existingRoom.pin) {
                            rec.count++
                            if (rec.count >= 5) {
                                rec.lockedUntil = now + 30_000L
                                rec.count = 0
                                clients[id]?.let { sendJson(it, "join-denied", JSONObject().put("code", "PIN_LOCKOUT").put("message", "Too many wrong PIN tries. Locked for 30s.")) }
                            } else {
                                clients[id]?.let { sendJson(it, "join-denied", JSONObject().put("code", "WRONG_PIN").put("message", "Room PIN required or incorrect.")) }
                            }
                            return
                        }
                        pinAttempts.remove(key)
                    }
                }

                leaveRoom(id, notifyStats = false)
                val room = rooms.getOrPut(roomId) {
                    RoomState(
                        roomId = roomId,
                        pin = cleanPin(data.optString("pin")),
                        locked = false,
                        hostId = id,
                        hostToken = UUID.randomUUID().toString().replace("-", ""),
                        institution = cleanText(data.optString("institution"), 60, hostInstitution)
                    )
                }

                val username = cleanText(data.optString("username"), 24, "Student")
                val role = cleanRole(data.optString("role"))
                val rollNo = cleanText(data.optString("rollNo"), 32, "")
                val branch = cleanText(data.optString("branch"), 32, "")
                val avatarColor = cleanColor(data.optString("avatarColor"))
                val micOn = data.optBoolean("micOn", false)
                val camOn = data.optBoolean("camOn", false)
                val transport = cleanTransport(data.optString("transport"))

                if (room.hostId == id && data.optString("institution").isNotBlank()) {
                    hostInstitution = cleanText(data.optString("institution"), 60, hostInstitution)
                    room.institution = hostInstitution
                }

                val u = ClassroomUser(id, username, role, rollNo, branch, avatarColor, roomId, micOn, camOn, false, transport)
                users[id] = u
                room.attendance.add(AttendanceRecord(id, username, role, rollNo, branch, attendFormat.format(Date())))

                val participants = JSONArray()
                users.values.filter { it.roomId == roomId && it.id != id }.forEach { participants.put(toPublicUser(it, room)) }
                val history = JSONArray()
                room.history.forEach { history.put(it) }
                val files = JSONArray()
                filesById.values.filter { it.roomId == roomId }.forEach { files.put(it.toJson()) }

                val isHost = room.hostId == id
                clients[id]?.let { ws ->
                    sendJson(
                        ws,
                        "room-joined",
                        JSONObject()
                            .put("roomId", roomId)
                            .put("username", username)
                            .put("institution", room.institution)
                            .put("isHost", isHost)
                            .put("hostId", room.hostId)
                            .put("hostToken", if (isHost) room.hostToken else JSONObject.NULL)
                            .put("locked", room.locked)
                            .put("pinRequired", room.pin.isNotEmpty())
                            .put("participants", participants)
                            .put("chatHistory", history)
                            .put("files", files)
                    )
                }
                broadcastToRoom(roomId, "user-joined", toPublicUser(u, room), excludeId = id)
                onStatsChanged(users.size, "$username ($role) joined $roomId")
            }

            "host-action" -> {
                val sender = users[id] ?: return
                val room = rooms[sender.roomId] ?: return
                val token = data.optString("hostToken", "")
                if (room.hostId != id || token != room.hostToken) {
                    clients[id]?.let { sendJson(it, "error", JSONObject().put("code", "FORBIDDEN").put("message", "Host permission required.")) }
                    return
                }
                when (data.optString("action")) {
                    "lock" -> {
                        room.locked = data.optBoolean("locked", false)
                        broadcastToRoom(sender.roomId, "room-settings", JSONObject().put("locked", room.locked).put("pinRequired", room.pin.isNotEmpty()).put("hostId", room.hostId))
                    }
                    "set-pin" -> {
                        room.pin = cleanPin(data.optString("pin"))
                        broadcastToRoom(sender.roomId, "room-settings", JSONObject().put("locked", room.locked).put("pinRequired", room.pin.isNotEmpty()).put("hostId", room.hostId))
                    }
                    "mute" -> {
                        val target = data.optString("target")
                        if (canRelay(id, target) != null) {
                            clients[target]?.let { sendJson(it, "force-mute", JSONObject().put("by", sender.username)) }
                        }
                    }
                    "kick" -> {
                        val target = data.optString("target")
                        if (target != id && canRelay(id, target) != null) {
                            clients[target]?.let { sendJson(it, "kicked", JSONObject().put("reason", "Removed from room by ${sender.username}.")) }
                            leaveRoom(target)
                        }
                    }
                }
            }

            "media-state" -> {
                val user = users[id] ?: return
                user.micOn = data.optBoolean("micOn", user.micOn)
                user.camOn = data.optBoolean("camOn", user.camOn)
                user.sharing = data.optBoolean("sharing", false)
                if (data.has("transport")) user.transport = cleanTransport(data.optString("transport"))
                broadcastToRoom(
                    user.roomId,
                    "media-state",
                    JSONObject().put("socketId", id).put("micOn", user.micOn).put("camOn", user.camOn).put("sharing", user.sharing).put("transport", user.transport),
                    excludeId = id
                )
            }

            "relay-toggle" -> {
                val target = data.optString("target")
                canRelay(id, target) ?: return
                clients[target]?.let { sendJson(it, "relay-toggle", JSONObject().put("from", id).put("mode", cleanTransport(data.optString("mode")))) }
            }

            "offer" -> {
                val target = data.optString("target")
                val offer = data.optJSONObject("offer") ?: return
                val sender = canRelay(id, target) ?: return
                clients[target]?.let { ws ->
                    sendJson(
                        ws,
                        "offer",
                        JSONObject()
                            .put("from", id)
                            .put("offer", offer)
                            .put("username", sender.username)
                            .put("role", sender.role)
                            .put("rollNo", sender.rollNo)
                            .put("branch", sender.branch)
                            .put("avatarColor", sender.avatarColor)
                            .put("micOn", sender.micOn)
                            .put("camOn", sender.camOn)
                            .put("sharing", sender.sharing)
                            .put("transport", sender.transport)
                    )
                }
            }

            "answer" -> {
                val target = data.optString("target")
                val answer = data.optJSONObject("answer") ?: return
                canRelay(id, target) ?: return
                clients[target]?.let { sendJson(it, "answer", JSONObject().put("from", id).put("answer", answer)) }
            }

            "ice-candidate" -> {
                val target = data.optString("target")
                val candidate = data.optJSONObject("candidate") ?: return
                canRelay(id, target) ?: return
                clients[target]?.let { sendJson(it, "ice-candidate", JSONObject().put("from", id).put("candidate", candidate)) }
            }

            "chat-message" -> {
                val sender = users[id] ?: return
                val now = System.currentTimeMillis()
                if (now - sender.lastChatAt < 250L) {
                    clients[id]?.let { sendJson(it, "error", JSONObject().put("code", "RATE_LIMIT").put("message", "Sending too fast.")) }
                    return
                }
                val text = data.optString("message", "").trim().take(500)
                if (text.isEmpty()) return
                sender.lastChatAt = now
                val room = rooms[sender.roomId] ?: return

                val entry = JSONObject()
                    .put("id", "$now-${UUID.randomUUID().toString().take(5)}")
                    .put("username", sender.username)
                    .put("role", sender.role)
                    .put("senderId", id)
                    .put("message", text)
                    .put("time", timeFormat.format(Date()))

                room.history.add(entry)
                while (room.history.size > 100) room.history.removeAt(0)
                broadcastToRoom(sender.roomId, "chat-message", entry)
            }

            "leave-room" -> leaveRoom(id)
        }
    }

    fun handleAttendanceCsv(roomIdRaw: String, hostToken: String): NanoHTTPD.Response {
        val roomId = cleanRoomId(roomIdRaw)
        val room = rooms[roomId]
        if (room == null || hostToken != room.hostToken) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.FORBIDDEN, "application/json", """{"error":"Host authorization required."}""")
        }
        val sb = StringBuilder("Name,Role,Roll No,Branch,Join Time,Leave Time\r\n")
        for (a in room.attendance) {
            sb.append(
                listOf(a.username, a.role, a.rollNo, a.branch, a.joinTime, a.leaveTime.ifEmpty { "Still in room" })
                    .joinToString(",") { ClassroomSupport.csvCell(it) }
            ).append("\r\n")
        }
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "text/csv; charset=utf-8", sb.toString()).apply {
            addHeader("X-Content-Type-Options", "nosniff")
            addHeader("Content-Disposition", """attachment; filename="attendance-$roomId.csv"""")
        }
    }

    fun handleAppVersionJson(): String {
        val apk = cachedApkInfo ?: ClassroomSupport.getInstalledApkInfo(appContext).also { cachedApkInfo = it }
        if (apk == null) {
            return JSONObject().put("available", false).put("versionCode", 3).put("versionName", "2.1").put("size", 0).toString()
        }
        return JSONObject()
            .put("available", true)
            .put("versionCode", apk.versionCode)
            .put("versionName", apk.versionName)
            .put("size", apk.size)
            .put("sha256", apk.sha256)
            .put("downloadUrl", "/api/app/download")
            .toString()
    }

    fun handleAppDownload(): NanoHTTPD.Response {
        val apk = cachedApkInfo ?: ClassroomSupport.getInstalledApkInfo(appContext).also { cachedApkInfo = it }
        if (apk == null || !apk.file.exists()) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.NOT_FOUND, "application/json", """{"error":"APK unavailable."}""")
        }
        return NanoHTTPD.newFixedLengthResponse(
            NanoHTTPD.Response.Status.OK,
            "application/vnd.android.package-archive",
            FileInputStream(apk.file),
            apk.size
        ).apply {
            addHeader("X-Content-Type-Options", "nosniff")
            addHeader("Content-Disposition", """attachment; filename="offline-classroom-v${apk.versionName}.apk"""")
        }
    }

    fun handleFileUpload(session: NanoHTTPD.IHTTPSession): NanoHTTPD.Response {
        val senderId = session.parameters["senderId"]?.firstOrNull() ?: ""
        val roomId = cleanRoomId(session.parameters["room"]?.firstOrNull())
        val sender = users[senderId]
        if (sender == null || sender.roomId != roomId) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.FORBIDDEN, "application/json", """{"error":"Join the room before sharing files."}""")
        }
        val contentLength = session.headers["content-length"]?.toLongOrNull() ?: 0L
        if (contentLength <= 0L) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.BAD_REQUEST, "application/json", """{"error":"Empty file."}""")
        if (contentLength > MAX_FILE_BYTES) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.PAYLOAD_TOO_LARGE, "application/json", """{"error":"File exceeds 50 MB limit."}""")
        val roomBytes = filesById.values.filter { it.roomId == roomId }.sumOf { it.size }
        if (roomBytes + contentLength > MAX_ROOM_BYTES) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.PAYLOAD_TOO_LARGE, "application/json", """{"error":"Room storage limit reached (200 MB)."}""")

        val fileId = UUID.randomUUID().toString().replace("-", "").take(16)
        val safeName = ClassroomSupport.sanitizeFileName(session.parameters["name"]?.firstOrNull())
        val mime = (session.headers["content-type"] ?: "application/octet-stream").substringBefore(';').trim().take(100)
        val diskFile = File(filesDir, fileId)
        var received = 0L
        try {
            FileOutputStream(diskFile).use { out ->
                val buf = ByteArray(16 * 1024)
                val input = session.inputStream
                while (received < contentLength) {
                    val toRead = minOf(buf.size.toLong(), contentLength - received).toInt()
                    val n = input.read(buf, 0, toRead)
                    if (n <= 0) break
                    out.write(buf, 0, n)
                    received += n
                }
            }
        } catch (e: Exception) {
            diskFile.delete()
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR, "application/json", JSONObject().put("error", "Upload failed: ${e.message}").toString())
        }
        if (received <= 0L) {
            diskFile.delete()
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.BAD_REQUEST, "application/json", """{"error":"Upload empty."}""")
        }
        val meta = SharedFileMeta(fileId, roomId, safeName, received, mime.ifBlank { "application/octet-stream" }, senderId, sender.username, timeFormat.format(Date()), diskFile)
        filesById[fileId] = meta
        broadcastToRoom(roomId, "file-shared", meta.toJson())
        onStatsChanged(users.size, "File shared: $safeName")
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.CREATED, "application/json", meta.toJson().toString())
    }

    fun handleFileDownload(fileId: String): NanoHTTPD.Response {
        val meta = filesById[fileId]
        if (meta == null || !meta.diskFile.exists()) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.NOT_FOUND, "application/json", """{"error":"File not found."}""")
        val encoded = URLEncoder.encode(meta.name, "UTF-8").replace("+", "%20")
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/octet-stream", FileInputStream(meta.diskFile), meta.size).apply {
            addHeader("X-Content-Type-Options", "nosniff")
            addHeader("Content-Disposition", """attachment; filename="${meta.name}"; filename*=UTF-8''$encoded""")
        }
    }

    fun handleFileDelete(fileId: String, senderId: String, hostToken: String): NanoHTTPD.Response {
        val meta = filesById[fileId] ?: return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.NOT_FOUND, "application/json", """{"error":"Not found."}""")
        val room = rooms[meta.roomId]
        val isHost = room != null && hostToken == room.hostToken
        if (meta.senderId != senderId && !isHost) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.FORBIDDEN, "application/json", """{"error":"Forbidden."}""")
        meta.diskFile.delete()
        filesById.remove(fileId)
        broadcastToRoom(meta.roomId, "file-deleted", JSONObject().put("id", fileId))
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/json", """{"ok":true}""")
    }

    private fun canRelay(senderId: String, targetId: String): ClassroomUser? {
        if (targetId.isBlank()) return null
        val sender = users[senderId] ?: return null
        val receiver = users[targetId] ?: return null
        return if (sender.roomId == receiver.roomId && clients.containsKey(targetId)) sender else null
    }

    private fun leaveRoom(id: String, notifyStats: Boolean = true) {
        val existing = users.remove(id) ?: return
        val room = rooms[existing.roomId]
        if (room != null) {
            room.attendance.lastOrNull { it.socketId == id && it.leaveTime.isEmpty() }?.leaveTime = attendFormat.format(Date())
        }
        broadcastToRoom(existing.roomId, "user-left", JSONObject().put("socketId", id).put("username", existing.username), excludeId = id)
        val remaining = users.values.filter { it.roomId == existing.roomId }
        if (remaining.isEmpty()) {
            rooms.remove(existing.roomId)
            filesById.values.filter { it.roomId == existing.roomId }.forEach { it.diskFile.delete(); filesById.remove(it.id) }
        } else if (room != null && room.hostId == id) {
            val next = remaining.first()
            room.hostId = next.id
            room.hostToken = UUID.randomUUID().toString().replace("-", "")
            clients[next.id]?.let { sendJson(it, "host-promoted", JSONObject().put("hostToken", room.hostToken)) }
            broadcastToRoom(existing.roomId, "room-settings", JSONObject().put("locked", room.locked).put("pinRequired", room.pin.isNotEmpty()).put("hostId", room.hostId))
        }
        if (notifyStats) onStatsChanged(users.size, "${existing.username} left ${existing.roomId}")
    }

    private fun broadcastToRoom(roomId: String, event: String, data: JSONObject, excludeId: String? = null) {
        for (u in users.values) {
            if (u.roomId == roomId && u.id != excludeId) clients[u.id]?.let { sendJson(it, event, data) }
        }
    }

    private fun sendJson(ws: NanoWSD.WebSocket, event: String, data: JSONObject) {
        val payload = JSONObject().put("event", event).put("data", data).toString()
        sendExecutor.execute { try { if (ws.isOpen) ws.send(payload) } catch (_: IOException) {} }
    }

    fun buildHealthJson(): String {
        val scan = ClassroomSupport.scanLanIps()
        val counts = mutableMapOf<String, Int>()
        for (u in users.values) counts[u.roomId] = (counts[u.roomId] ?: 0) + 1
        val roomsJson = JSONArray()
        counts.forEach { (roomId, count) ->
            val r = rooms[roomId]
            roomsJson.put(JSONObject().put("roomId", roomId).put("count", count).put("locked", r?.locked == true).put("pinRequired", r?.pin?.isNotEmpty() == true))
        }
        val lanUrls = JSONArray()
        scan.ips.forEach { lanUrls.put("https://$it:$httpsPort") }
        val warnings = JSONArray()
        if (scan.hasCellularClat) warnings.put("Cellular Mobile Data detected — turn Mobile Data OFF for fastest Direct P2P video (Wi-Fi Relay still works).")
        if (scan.ips.isEmpty()) warnings.put("No active Wi-Fi or hotspot IP detected yet.")
        val apk = cachedApkInfo
        return JSONObject()
            .put("ok", true)
            .put("protocolVersion", 2)
            .put("appVersionCode", apk?.versionCode ?: 3L)
            .put("appVersionName", apk?.versionName ?: "2.1")
            .put("institution", hostInstitution)
            .put("hostType", "android")
            .put("uptime", ((System.currentTimeMillis() - startedAt) / 1000).coerceAtLeast(0))
            .put("totalUsers", users.size)
            .put("rooms", roomsJson)
            .put("lanUrls", lanUrls)
            .put("warnings", warnings)
            .put("maxFileBytes", MAX_FILE_BYTES)
            .put("relaySupported", true)
            .toString()
    }

    fun buildBaseLanUrl(): String = "https://${ClassroomSupport.scanLanIps().ips.firstOrNull() ?: "127.0.0.1"}:$httpsPort"

    fun close() {
        filesById.values.forEach { it.diskFile.delete() }
        filesById.clear()
        rooms.clear()
        for (ws in clients.values) try { ws.close(NanoWSD.WebSocketFrame.CloseCode.GoingAway, "Stopping", false) } catch (_: Exception) {}
        clients.clear()
        users.clear()
        sendExecutor.shutdownNow()
    }

    companion object {
        private val ALLOWED_COLORS = setOf("#2563eb", "#1d4ed8", "#0284c7", "#0d9488", "#4f46e5", "#475569")
        const val MAX_FILE_BYTES = 50L * 1024 * 1024
        const val MAX_ROOM_BYTES = 200L * 1024 * 1024
        const val MAX_AUDIO_FRAME_BYTES = 4 * 1024
        const val MAX_VIDEO_FRAME_BYTES = 64 * 1024
        const val HEADER_LEN = 13
        const val FRAME_AUDIO = 0x01
        const val FRAME_VIDEO = 0x02
    }
}

class ClassroomServer(
    hostname: String,
    port: Int,
    private val assets: AssetManager,
    private val hub: ClassroomHub
) : NanoWSD(hostname, port) {

    override fun openWebSocket(handshake: IHTTPSession): WebSocket {
        return object : WebSocket(handshake) {
            private var clientId: String? = null
            override fun onOpen() { clientId = hub.registerClient(this) }
            override fun onClose(code: WebSocketFrame.CloseCode?, reason: String?, initiatedByRemote: Boolean) {
                clientId?.let { hub.unregisterClient(it) }; clientId = null
            }
            override fun onMessage(message: WebSocketFrame) {
                val id = clientId ?: return
                if (message.opCode == WebSocketFrame.OpCode.Binary) message.binaryPayload?.let { hub.handleBinaryFrame(id, it) }
                else message.textPayload?.let { hub.handleMessage(id, it) }
            }
            override fun onPong(pong: WebSocketFrame?) {}
            override fun onException(exception: IOException?) {
                clientId?.let { hub.unregisterClient(it) }; clientId = null
            }
        }
    }

    override fun serveHttp(session: IHTTPSession): Response {
        val uri = session.uri ?: "/"
        if (uri == "/health") {
            return newFixedLengthResponse(Response.Status.OK, "application/json", hub.buildHealthJson()).apply {
                addHeader("Cache-Control", "no-store")
            }
        }
        if (uri == "/api/app/version") {
            return newFixedLengthResponse(Response.Status.OK, "application/json", hub.handleAppVersionJson()).apply {
                addHeader("Cache-Control", "no-store")
            }
        }
        if (uri == "/api/app/download") {
            return hub.handleAppDownload()
        }
        if (uri == "/api/qr") {
            val type = session.parameters["type"]?.firstOrNull()
            val room = session.parameters["room"]?.firstOrNull()
            val targetUrl = when {
                type == "apk" -> "${hub.buildBaseLanUrl()}/api/app/download"
                !room.isNullOrBlank() -> "${hub.buildBaseLanUrl()}/?room=${hub.cleanRoomId(room)}"
                else -> hub.buildBaseLanUrl()
            }
            val svg = ClassroomSupport.generateQrSvg(targetUrl, 240)
            return newFixedLengthResponse(Response.Status.OK, "image/svg+xml; charset=utf-8", svg).apply {
                addHeader("Cache-Control", "no-store")
            }
        }
        if (uri.startsWith("/api/rooms/") && uri.endsWith("/attendance.csv")) {
            val roomId = uri.removePrefix("/api/rooms/").removeSuffix("/attendance.csv")
            val token = session.parameters["hostToken"]?.firstOrNull() ?: ""
            return hub.handleAttendanceCsv(roomId, token)
        }
        if (uri == "/api/files" && session.method == Method.POST) return hub.handleFileUpload(session)
        if (uri.startsWith("/api/files/")) {
            val fileId = uri.removePrefix("/api/files/").substringBefore('/')
            return if (session.method == Method.DELETE) {
                hub.handleFileDelete(
                    fileId,
                    session.parameters["senderId"]?.firstOrNull() ?: "",
                    session.parameters["hostToken"]?.firstOrNull() ?: ""
                )
            } else hub.handleFileDownload(fileId)
        }

        val cleanPath = if (uri == "/") "index.html" else uri.removePrefix("/")
        if (cleanPath.contains("..")) return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "Forbidden")

        return try {
            val bytes = assets.open("public/$cleanPath").use { it.readBytes() }
            val mime = when {
                cleanPath.endsWith(".html") -> "text/html; charset=utf-8"
                cleanPath.endsWith(".css") -> "text/css; charset=utf-8"
                cleanPath.endsWith(".js") -> "application/javascript; charset=utf-8"
                cleanPath.endsWith(".svg") -> "image/svg+xml"
                cleanPath.endsWith(".webmanifest") -> "application/manifest+json"
                cleanPath.endsWith(".png") -> "image/png"
                else -> "application/octet-stream"
            }
            newFixedLengthResponse(Response.Status.OK, mime, bytes.inputStream(), bytes.size.toLong()).apply {
                addHeader("Cache-Control", "no-store")
            }
        } catch (_: IOException) {
            newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Not found")
        }
    }
}
