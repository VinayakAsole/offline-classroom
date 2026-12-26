package com.offlineclassroom.v2

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.GeneralName
import org.bouncycastle.asn1.x509.GeneralNames
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.math.BigInteger
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Date
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocketFactory

data class LanScanResult(
    val ips: List<String>,
    val hasCellularClat: Boolean
)

object ClassroomSupport {

    fun scanLanIps(): LanScanResult {
        val ips = mutableListOf<String>()
        var hasCellularClat = false
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return LanScanResult(emptyList(), false)
            for (iface in interfaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (addr in iface.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("169.254.")) continue
                        if (ip.startsWith("192.0.0.")) {
                            hasCellularClat = true
                            continue
                        }
                        ips.add(ip)
                    }
                }
            }
        } catch (_: Exception) {
        }
        val sorted = ips.distinct().sortedBy {
            when {
                it.startsWith("192.168.43.") -> 0
                it.startsWith("192.168.49.") -> 1
                it.startsWith("192.168.") -> 2
                it.startsWith("10.") -> 3
                else -> 4
            }
        }
        return LanScanResult(sorted, hasCellularClat)
    }

    fun isPrivateLanHost(host: String?): Boolean {
        if (host.isNullOrBlank()) return false
        val h = host.lowercase()
        if (h == "localhost" || h == "127.0.0.1") return true
        if (h.startsWith("192.168.") || h.startsWith("10.")) return true
        if (h.startsWith("172.")) {
            val second = h.split(".").getOrNull(1)?.toIntOrNull() ?: return false
            return second in 16..31
        }
        return false
    }

    fun sanitizeFileName(raw: String?): String {
        val base = (raw ?: "file").substringAfterLast('/').substringAfterLast('\\')
        val clean = base.replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1f]"), "_").trim().take(120)
        return clean.ifEmpty { "classroom-file" }
    }

    fun csvCell(value: String?): String {
        var s = (value ?: "").replace(Regex("\\r?\\n"), " ")
        if (s.isNotEmpty() && "=+-@\t".contains(s[0])) s = "'$s"
        return "\"${s.replace("\"", "\"\"")}\""
    }

    fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun certFingerprintShort(cert: X509Certificate?): String {
        if (cert == null) return "unknown"
        val md = MessageDigest.getInstance("SHA-256")
        val digest = md.digest(cert.encoded)
        return digest.take(8).joinToString(":") { "%02X".format(it) }
    }

    data class InstalledApkInfo(val file: File, val versionCode: Long, val versionName: String, val size: Long, val sha256: String)

    @Suppress("DEPRECATION")
    fun getInstalledApkInfo(context: Context): InstalledApkInfo? {
        return try {
            val file = File(context.applicationInfo.sourceDir)
            if (!file.exists()) return null
            val pkg = context.packageManager.getPackageInfo(context.packageName, 0)
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pkg.longVersionCode else pkg.versionCode.toLong()
            val name = pkg.versionName ?: "2.1"
            InstalledApkInfo(file, code, name, file.length(), sha256Hex(file))
        } catch (_: Exception) {
            null
        }
    }

    fun generateQrBitmap(content: String, size: Int = 512): Bitmap? {
        return try {
            val hints = mapOf(EncodeHintType.MARGIN to 1)
            val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, size, size, hints)
            val pixels = IntArray(size * size)
            for (y in 0 until size) {
                val offset = y * size
                for (x in 0 until size) {
                    pixels[offset + x] = if (matrix[x, y]) Color.parseColor("#0F172A") else Color.WHITE
                }
            }
            Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
        } catch (_: Exception) {
            null
        }
    }

    fun generateQrSvg(content: String, size: Int = 240): String {
        val hints = mapOf(EncodeHintType.MARGIN to 1)
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 0, 0, hints)
        val w = matrix.width
        val sb = StringBuilder()
        sb.append("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 $w $w" width="$size" height="$size" shape-rendering="crispEdges">""")
        sb.append("""<rect width="$w" height="$w" fill="#ffffff"/>""")
        sb.append("""<path fill="#0f172a" d="""")
        for (y in 0 until matrix.height) {
            for (x in 0 until w) {
                if (matrix[x, y]) sb.append("M$x,${y}h1v1h-1z")
            }
        }
        sb.append(""""/></svg>""")
        return sb.toString()
    }

    fun createSelfSignedSslFactory(lanIps: List<String>): SSLServerSocketFactory {
        val bcProvider = BouncyCastleProvider()
        val keyGen = KeyPairGenerator.getInstance("RSA")
        keyGen.initialize(2048, SecureRandom())
        val keyPair = keyGen.generateKeyPair()

        val now = System.currentTimeMillis()
        val notBefore = Date(now - 24L * 60 * 60 * 1000)
        val notAfter = Date(now + 365L * 24 * 60 * 60 * 1000)
        val serial = BigInteger(64, SecureRandom()).abs().add(BigInteger.ONE)
        val cn = lanIps.firstOrNull() ?: "localhost"
        val subject = X500Name("CN=$cn")

        val builder = JcaX509v3CertificateBuilder(subject, serial, notBefore, notAfter, subject, keyPair.public)
        builder.addExtension(Extension.basicConstraints, true, BasicConstraints(false))

        val names = mutableListOf(
            GeneralName(GeneralName.dNSName, "localhost"),
            GeneralName(GeneralName.iPAddress, "127.0.0.1")
        )
        lanIps.distinct().forEach { names.add(GeneralName(GeneralName.iPAddress, it)) }
        builder.addExtension(Extension.subjectAlternativeName, false, GeneralNames(names.toTypedArray()))

        val signer = JcaContentSignerBuilder("SHA256withRSA").setProvider(bcProvider).build(keyPair.private)
        val cert: X509Certificate = JcaX509CertificateConverter().setProvider(bcProvider).getCertificate(builder.build(signer))

        val password = "offline-classroom-v2".toCharArray()
        val keyStore = KeyStore.getInstance(KeyStore.getDefaultType())
        keyStore.load(null, null)
        keyStore.setKeyEntry("classroom", keyPair.private, password, arrayOf(cert))

        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
        kmf.init(keyStore, password)
        val sslContext = SSLContext.getInstance("TLS")
        sslContext.init(kmf.keyManagers, null, SecureRandom())
        return sslContext.serverSocketFactory
    }
}
