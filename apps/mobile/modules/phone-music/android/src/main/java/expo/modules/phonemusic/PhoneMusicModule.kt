package expo.modules.phonemusic

import android.app.Activity
import android.net.Uri
import java.io.File
import java.security.MessageDigest
import org.json.JSONArray
import android.content.ContentUris
import android.os.Build
import android.provider.MediaStore
import android.provider.MediaStore.Audio.Media
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise

class PhoneMusicModule : Module() {
  private var writing: Promise? = null
  private val tags get() = TagFiles(requireNotNull(appContext.reactContext))
  private var pendingTrash: Pair<Promise, List<String>>? = null

  private fun audioUri(value: String): Uri {
    val uri = Uri.parse(value)
    val volume = requireNotNull(uri.pathSegments.firstOrNull())
    require(volume.matches(Regex("[a-zA-Z0-9_-]+")))
    require(uri == ContentUris.withAppendedId(Media.getContentUri(volume), ContentUris.parseId(uri)))
    return uri
  }

  private val covers = PhoneCovers()
  private val mp4 = PhoneMp4()

  override fun definition() = ModuleDefinition {
    Name("PhoneMusic")

    AsyncFunction("allowEdit") { values: List<String>, promise: Promise ->
      require(Build.VERSION.SDK_INT >= 30)
      val activity = requireNotNull(appContext.currentActivity)
      val sender = MediaStore.createWriteRequest(activity.contentResolver, values.map(::audioUri)).intentSender
      activity.runOnUiThread {
        try {
          check(writing == null)
          activity.startIntentSenderForResult(sender, 48104, null, 0, 0, 0)
          writing = promise
        } catch (error: Exception) {
          promise.reject("WRITE_REQUEST", "Cannot request write", error)
        }
      }
    }
    AsyncFunction("prepareEdit") { json: String -> tags.prepare(json) }
    AsyncFunction("verifyEdit") { tags.verify() }
    AsyncFunction("inspectEdit") { json: String -> tags.inspect(json) }
    AsyncFunction("commitEdit") { json: String, uri: String, expected: String ->
      tags.commit(json, audioUri(uri), expected)
    }
    AsyncFunction("rescanEdit") { json: String -> tags.rescan(json) }
    AsyncFunction("cleanupEdit") { tags.cleanup() }

    Function("readCopy") { offset: Long, size: Int ->
      java.io.RandomAccessFile(tags.copy, "r").use {
        it.seek(offset)
        ByteArray(size).also { bytes -> it.readFully(bytes) }
      }
    }
    Function("writeCopy") { offset: Long, bytes: ByteArray ->
      java.io.RandomAccessFile(tags.copy, "rw").use {
        it.seek(offset)
        it.write(bytes)
      }
    }
    Function("truncateCopy") { size: Long ->
      java.io.RandomAccessFile(tags.copy, "rw").use { it.setLength(size) }
    }

    AsyncFunction("findMp4") { folders: List<String>? ->
      mp4.find(requireNotNull(appContext.reactContext), folders)
    }

    AsyncFunction("renameMp4") { uris: List<String>, promise: Promise ->
      mp4.request(requireNotNull(appContext.currentActivity), uris, promise)
    }

    AsyncFunction("sha256") { value: String ->
      val resolver = requireNotNull(appContext.reactContext).contentResolver
      val digest = MessageDigest.getInstance("SHA-256")
      requireNotNull(resolver.openInputStream(audioUri(value))).use { input ->
        val buffer = ByteArray(65536)
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          digest.update(buffer, 0, count)
        }
      }
      digest.digest().joinToString("") { "%02x".format(it) }
    }

    AsyncFunction("trash") { json: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < 30) {
        promise.resolve(emptyList<String>())
        return@AsyncFunction
      }
      val activity = requireNotNull(appContext.currentActivity)
      val resolver = activity.contentResolver
      val records = JSONArray(json)
      val safe = mutableListOf<Uri>()
      val columns = arrayOf(Media.SIZE, Media.DATE_MODIFIED, Media.DATA)
      for (i in 0 until records.length()) {
        val item = records.getJSONObject(i)
        val uri = audioUri(item.getString("uri"))
        resolver.query(uri, columns, null, null, null)?.use { row ->
          if (!row.moveToFirst() || row.isNull(0) || row.isNull(1) || row.isNull(2)) return@use
          val path = File(row.getString(2)).canonicalPath
          if (!path.startsWith("/storage/") || path.contains("/Android/", ignoreCase = true)) return@use
          if (!item.isNull("size") && row.getLong(0) == item.getLong("size") &&
              row.getLong(1) == item.getLong("dateModified") && item.getLong("dateModified") > 0)
            safe.add(uri)
        }
      }
      if (safe.isEmpty()) {
        promise.resolve(emptyList<String>())
        return@AsyncFunction
      }
      val sender = MediaStore.createTrashRequest(resolver, safe, true).intentSender
      activity.runOnUiThread {
        try {
          check(pendingTrash == null)
          activity.startIntentSenderForResult(sender, 48103, null, 0, 0, 0)
          pendingTrash = promise to safe.map { it.toString() }
        } catch (error: Exception) {
          promise.reject("TRASH_REQUEST", "Cannot request trash", error)
        }
      }
    }

    OnActivityResult { _, result ->
      if (result.requestCode == 48104) {
        val promise = writing
        writing = null
        promise?.resolve(result.resultCode == Activity.RESULT_OK)
      }
      if (result.requestCode == 48103) {
        val pending = pendingTrash
        pendingTrash = null
        pending?.let { (promise, uris) ->
          promise.resolve(if (result.resultCode == Activity.RESULT_OK) uris else emptyList<String>())
        }
      }
      mp4.finish(result.requestCode, result.resultCode, result.data?.data)
    }

    AsyncFunction("cover") { key: String ->
      covers.load(requireNotNull(appContext.reactContext), key)
    }

    AsyncFunction("clearCovers") {
      covers.replace(requireNotNull(appContext.reactContext), emptyMap())
    }

    AsyncFunction("read") { previous: String? ->
      val context = requireNotNull(appContext.reactContext)
      val volumes = if (Build.VERSION.SDK_INT >= 29)
        MediaStore.getExternalVolumeNames(context).sorted()
      else listOf("external")
      // Before Android 11 the version alone cannot detect individual file changes.
      val stamp = if (Build.VERSION.SDK_INT >= 30) volumes.joinToString("|") {
        "$it:${MediaStore.getVersion(context, it)}:${MediaStore.getGeneration(context, it)}"
      } else null
      if (stamp != null && stamp == previous) return@AsyncFunction null

      val sources = mutableMapOf<String, android.net.Uri>()
      // Before Q the external collection combines internal storage and removable cards.
      val roots = if (Build.VERSION.SDK_INT < 29)
        context.getExternalFilesDirs(null).mapIndexedNotNull { index, dir ->
          dir?.absolutePath?.substringBefore("/Android/")?.let { root ->
            root + "/" to if (index == 0) "external_primary" else root.substringAfterLast('/').lowercase()
          }
        } else emptyList()
      val songs = mutableListOf<Map<String, Any?>>()
      for (volume in volumes) {
        val uri = Media.getContentUri(volume)
        val cursor = context.contentResolver.query(uri, null, "${Media.IS_MUSIC} = 1", null, null)
        requireNotNull(cursor).use { rows ->
          val columns = rows.columnNames.withIndex().associate { it.value to it.index }
          fun tag(name: String) = columns[name]?.let { rows.getString(it) }
            ?.trim()?.takeUnless { it.isEmpty() || it == "<unknown>" }
          fun number(name: String) = tag(name)?.substringBefore('/')?.toIntOrNull()?.takeIf { it > 0 }
          while (rows.moveToNext()) {
            val duration = number(Media.DURATION) ?: continue
            val id = rows.getLong(rows.getColumnIndexOrThrow(Media._ID))
            val source = ContentUris.withAppendedId(uri, id)
            val modified = tag(Media.DATE_MODIFIED)?.toLongOrNull() ?: 0L
            val key = "$volume-$id-$modified"
            sources[key] = source
            val packed = number(Media.TRACK)
            val file = tag(Media.DISPLAY_NAME)
            val title = tag(Media.TITLE)
            val data = if (Build.VERSION.SDK_INT < 29) tag(Media.DATA) else null
            val root = roots.firstOrNull { data?.startsWith(it.first) == true }
            songs.add(mapOf(
              "id" to id.toString(),
              "volume" to (root?.second ?: volume),
              "fileName" to file,
              "uri" to source.toString(),
              "coverKey" to key,
              "dateModified" to modified,
              "relativePath" to if (data != null && root != null)
                data.removePrefix(root.first).substringBeforeLast('/', "")
              else columns[Media.RELATIVE_PATH]?.let { rows.getString(it) },
              "title" to (title ?: file ?: ""),
              "missingTitle" to (title == null),
              "artist" to tag(Media.ARTIST),
              "albumArtist" to tag(Media.ALBUM_ARTIST),
              "album" to tag(Media.ALBUM),
              "trackNo" to packed?.rem(1000)?.takeIf { it > 0 },
              "discNo" to (number(Media.DISC_NUMBER) ?: packed?.div(1000)?.takeIf { it > 0 }),
              "year" to number(Media.YEAR),
              "genre" to tag(Media.GENRE),
              "durationMs" to duration,
              "sampleRate" to number(Media.SAMPLERATE),
              "bitDepth" to number(Media.BITS_PER_SAMPLE),
              "size" to tag(Media.SIZE)?.toLongOrNull(),
              "format" to (file?.substringAfterLast('.', "")?.lowercase()?.ifEmpty { null }
                ?: tag(Media.MIME_TYPE) ?: "audio")
            ))
          }
        }
      }
      covers.replace(context, sources)
      mapOf("stamp" to stamp, "songs" to songs)
    }
  }
}
