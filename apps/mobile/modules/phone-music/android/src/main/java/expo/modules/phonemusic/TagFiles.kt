package expo.modules.phonemusic

import android.content.ContentUris
import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaScannerConnection
import android.net.Uri
import android.provider.MediaStore.Audio.Media
import android.system.Os
import java.io.*
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject

private fun digest() = MessageDigest.getInstance("SHA-256")
private fun MessageDigest.hex() = digest().joinToString("") { "%02x".format(it) }

private fun audio(file: File): List<String> {
  val reader = MediaExtractor()
  try {
    reader.setDataSource(file.path)
    val hash = digest()
    val formats = (0 until reader.trackCount).map { i ->
      val format = reader.getTrackFormat(i)
      val mime = requireNotNull(format.getString(MediaFormat.KEY_MIME))
      if (mime.startsWith("audio/")) reader.selectTrack(i)
      listOf(MediaFormat.KEY_MIME, MediaFormat.KEY_SAMPLE_RATE, MediaFormat.KEY_CHANNEL_COUNT,
        MediaFormat.KEY_PCM_ENCODING, MediaFormat.KEY_WIDTH, MediaFormat.KEY_HEIGHT).map {
        if (it == MediaFormat.KEY_MIME) mime else if (format.containsKey(it)) format.getInteger(it).toString() else "-"
      }.joinToString()
    }
    check(reader.sampleTrackIndex >= 0)
    var data = ByteBuffer.allocate(65536)
    val header = ByteBuffer.allocate(8)
    while (reader.sampleTrackIndex >= 0) {
      val size = Math.toIntExact(reader.sampleSize)
      if (size > data.capacity()) data = ByteBuffer.allocate(size)
      data.clear()
      check(reader.readSampleData(data, 0) == size)
      header.clear()
      hash.update(header.putInt(reader.sampleTrackIndex).putInt(size).array())
      data.position(0)
      data.limit(size)
      hash.update(data)
      if (!reader.advance()) break
    }
    return formats + hash.hex()
  } finally {
    reader.release()
  }
}

internal fun matchesChunk(data: ByteArray, n: Int, left: ByteArray, oldBytes: Int,
                          right: ByteArray, newBytes: Int): Boolean {
  for (i in 0 until n) {
    if (data[i] != (if (i < oldBytes) left[i] else 0.toByte()) &&
        (i >= newBytes || data[i] != right[i])) return false
  }
  return true
}

internal fun classify(length: Long, oldSize: Long, newSize: Long, hash: String?,
                      oldHash: String, newHash: String, mixture: () -> Boolean): String = when {
  hash == null -> "missing"
  length == oldSize && hash == oldHash -> "old"
  length == newSize && hash == newHash -> "new"
  length in minOf(oldSize,newSize)..maxOf(oldSize,newSize) && mixture() -> "partial"
  else -> "changed"
}

internal class TagFiles(private val context: Context) {
  private val resolver = context.contentResolver
  private val old = File(context.noBackupFilesDir, "tag-old")
  val copy = File(context.noBackupFilesDir, "tag-new")

  fun cleanup() {
    old.delete()
    copy.delete()
  }

  private fun identity(row: JSONObject): Pair<Uri, String>? {
    val volume = row.getString("volume")
    val collection = Media.getContentUri(volume)
    val columns = arrayOf(Media._ID, Media.DATA, Media.SIZE, Media.DATE_MODIFIED,
      Media.RELATIVE_PATH, Media.DISPLAY_NAME)
    val folder = row.getString("relativePath")
    val name = row.getString("fileName")
    val where = "${Media.RELATIVE_PATH} = ? AND ${Media.DISPLAY_NAME} = ?"
    resolver.query(collection, columns, where, arrayOf(folder, name), null)?.use {
      if (!it.moveToFirst() || it.count != 1 || it.getString(4) != folder || it.getString(5) != name) return null
      val uri = ContentUris.withAppendedId(collection, it.getLong(0))
      val path = File(it.getString(1)).canonicalPath
      require(path.startsWith("/storage/") && !path.contains("/Android/", true))
      if (row.has("dateModified")) {
        check(uri.toString() == row.getString("uri") && it.getLong(2) == row.getLong("size") &&
          it.getLong(3) > 0 && it.getLong(3) == row.getLong("dateModified")) { "FILE_CHANGED" }
      }
      return uri to path
    }
    return null
  }

  fun prepare(json: String): String {
    val row = JSONObject(json)
    val uri = requireNotNull(identity(row)) { "FILE_CHANGED" }.first
    val hash = digest()
    requireNotNull(resolver.openInputStream(uri)).use { input ->
      FileOutputStream(old).use {
        java.security.DigestInputStream(input, hash).copyTo(it, 65536)
        it.fd.sync()
      }
    }
    check(old.length() == row.getLong("size")) { "FILE_CHANGED" }
    old.copyTo(copy, overwrite = true)
    return hash.hex()
  }

  private fun hash(fd: FileDescriptor, visit: (ByteArray, Int, Long) -> Unit = { _, _, _ -> }): String {
    val hash = digest()
    val buffer = ByteArray(65536)
    var pos = 0L
    while (true) {
      val n = Os.pread(fd, buffer, 0, buffer.size, pos)
      if (n == 0) break
      hash.update(buffer, 0, n)
      visit(buffer, n, pos)
      pos += n
    }
    check(pos == Os.fstat(fd).st_size)
    return hash.hex()
  }

  fun verify(): String {
    RandomAccessFile(copy, "rw").use { it.fd.sync() }
    check(audio(old) == audio(copy))
    return FileInputStream(copy).use { hash(it.fd) }
  }

  private fun state(fd: FileDescriptor, row: JSONObject): String {
    val length = Os.fstat(fd).st_size
    val a = row.getLong("oldSize")
    val b = row.getLong("newSize")
    val before = row.getString("oldHash")
    val after = row.getString("newHash")
    val actual = hash(fd)
    return classify(length, a, b, actual, before, after) {
      var matches = true
      DataInputStream(old.inputStream().buffered()).use { left ->
        DataInputStream(copy.inputStream().buffered()).use { right ->
          val l = ByteArray(65536)
          val r = ByteArray(65536)
          hash(fd) { data, n, start ->
            val oldBytes = (a - start).coerceIn(0L, n.toLong()).toInt()
            val newBytes = (b - start).coerceIn(0L, n.toLong()).toInt()
            left.readFully(l, 0, oldBytes)
            right.readFully(r, 0, newBytes)
            if (!matchesChunk(data, n, l, oldBytes, r, newBytes)) matches = false
          } == actual && matches
        }
      }
    }
  }

  fun inspect(json: String): Map<String,String>? {
    val row = JSONObject(json)
    val uri = identity(row)?.first ?: return null
    return resolver.openFileDescriptor(uri, "r")?.use {
      mapOf("uri" to uri.toString(), "state" to state(it.fileDescriptor, row))
    }
  }

  private fun replace(fd: FileDescriptor, file: File, expected: String) {
    RandomAccessFile(file, "r").use { input ->
      val buffer = ByteArray(65536)
      fun write(start: Long, end: Long) {
        var pos = start
        input.seek(start)
        while (pos < end) {
          val n = minOf(buffer.size.toLong(), end - pos).toInt()
          input.readFully(buffer, 0, n)
          var offset = 0
          while (offset < n) {
            val wrote = Os.pwrite(fd, buffer, offset, n-offset, pos)
            check(wrote > 0)
            offset += wrote
            pos += wrote
          }
        }
      }
      val end = input.length()
      val split = minOf(Os.fstat(fd).st_size, end)
      write(split, end)
      write(0, split)
      Os.ftruncate(fd, end)
      Os.fsync(fd)
      check(hash(fd) == expected)
    }
  }

  fun commit(json: String, uri: Uri, expected: String) {
    val row = JSONObject(json)
    check(identity(row)?.first == uri) { "FILE_CHANGED" }
    val before = row.getString("oldHash")
    val after = row.getString("newHash")
    check(FileInputStream(old).use { hash(it.fd) } == before)
    check(FileInputStream(copy).use { hash(it.fd) } == after)
    requireNotNull(resolver.openFileDescriptor(uri, "rw")).use {
      val fd = it.fileDescriptor
      check(expected in listOf("old","partial") && state(fd, row) == expected) { "FILE_CHANGED" }
      try {
        replace(fd, copy, after)
      } catch (error: Exception) {
        replace(fd, old, before)
        throw error
      }
    }
  }

  fun rescan(json: String): String {
    val row = JSONObject(json)
    val (_, path) = requireNotNull(identity(row))
    val done = CountDownLatch(1)
    var scanned: Uri? = null
    MediaScannerConnection.scanFile(context, arrayOf(path), null) { _, result ->
      scanned = result
      done.countDown()
    }
    check(done.await(30, TimeUnit.SECONDS) && scanned != null)
    val refreshed = requireNotNull(identity(row)).first
    check(ContentUris.parseId(scanned!!) == ContentUris.parseId(refreshed))
    check(requireNotNull(resolver.openFileDescriptor(refreshed,"r")).use {
      hash(it.fileDescriptor) == row.getString("newHash")
    })
    return refreshed.toString()
  }
}
