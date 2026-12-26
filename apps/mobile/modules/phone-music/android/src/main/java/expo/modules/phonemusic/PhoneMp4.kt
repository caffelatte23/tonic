package expo.modules.phonemusic

import android.app.Activity
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.media.MediaMetadataRetriever
import android.os.Build
import android.provider.MediaStore
import android.provider.MediaStore.Video.Media
import expo.modules.kotlin.Promise
import java.io.File
import kotlin.concurrent.thread
import org.json.JSONObject

private const val WRITE_MP4 = 0x4d34

private data class Candidate(val volume: String, val id: Long, val path: String, val name: String) {
  val uri = ContentUris.withAppendedId(Media.getContentUri(volume), id)
  val target = name.dropLast(4) + ".m4a"

  fun eligible(context: Context): Boolean = runCatching {
    val resolver = context.contentResolver
    resolver.query(uri, arrayOf(Media.DISPLAY_NAME, Media.RELATIVE_PATH), null, null, null)?.use {
      check(it.moveToFirst() && it.getString(0) == name && it.getString(1) == path)
    } ?: return false
    resolver.query(MediaStore.Files.getContentUri(volume), arrayOf(Media._ID),
      "${Media.RELATIVE_PATH} = ? AND ${Media.DISPLAY_NAME} = ? COLLATE NOCASE",
      arrayOf(path, target), null)?.use { check(!it.moveToFirst()) } ?: return false
    MediaMetadataRetriever().use {
      it.setDataSource(context, uri)
      it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes" &&
        it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == null
    }
  }.getOrDefault(false)

  fun rename(context: Context): Boolean {
    if (!eligible(context)) return false
    val resolver = context.contentResolver
    val file = MediaStore.Files.getContentUri(volume, id)
    fun readName() = runCatching {
      resolver.query(file, arrayOf(Media.DISPLAY_NAME, Media.RELATIVE_PATH), null, null, null)?.use {
        if (it.moveToFirst() && it.getString(1) == path) it.getString(0) else null
      }
    }.getOrNull()
    // Android appends .mp4 again if the MIME type stays video/mp4.
    fun update(displayName: String, mime: String, previous: String?) = runCatching {
      val values = ContentValues().apply {
        put(Media.DISPLAY_NAME, displayName)
        put(Media.MIME_TYPE, mime)
      }
      val selection = "${Media.RELATIVE_PATH} = ?"
      if (previous == null) resolver.update(file, values, selection, arrayOf(path)) == 1
      else resolver.update(file, values, "$selection AND ${Media.DISPLAY_NAME} = ?", arrayOf(path, previous)) == 1
    }.getOrDefault(false)
    if (!update(target, "audio/mp4", name)) return false
    val confirmed = readName()
    if (confirmed != target) {
      check(update(name, "video/mp4", confirmed) && readName() == name)
      return false
    }
    val entry = JSONObject().put("volume", volume).put("relativePath", path)
      .put("oldName", name).put("newName", confirmed)
    File(context.filesDir, "mp4-renames.jsonl").appendText("$entry\n")
    return true
  }
}

class PhoneMp4 {
  @Volatile private var candidates = emptyMap<String, Candidate>()
  @Volatile private var pending: ((Boolean) -> Unit)? = null

  fun find(context: Context, folders: List<String>?): List<Map<String, String>> {
    if (Build.VERSION.SDK_INT < 30) return emptyList()
    val found = mutableListOf<Candidate>()
    for (volume in MediaStore.getExternalVolumeNames(context)) {
      val paths = folders?.filter { it.startsWith("$volume/") }?.map { it.substringAfter('/') }
      if (paths?.isEmpty() == true) continue
      val scope = paths?.joinToString(" OR ", " AND (", ")") {
        "instr(${Media.RELATIVE_PATH}, ?) = 1"
      } ?: ""
      val selection = "${Media.DISPLAY_NAME} LIKE '%.mp4' AND " +
        "(${Media.WIDTH} IS NULL OR ${Media.WIDTH} = 0) AND " +
        "(${Media.HEIGHT} IS NULL OR ${Media.HEIGHT} = 0)" + scope
      val columns = arrayOf(Media._ID, Media.RELATIVE_PATH, Media.DISPLAY_NAME)
      val cursor = context.contentResolver.query(Media.getContentUri(volume), columns,
        selection, paths?.toTypedArray(), null)
      requireNotNull(cursor).use {
        while (it.moveToNext()) {
          val path = it.getString(1) ?: continue
          found.add(Candidate(volume, it.getLong(0), path, it.getString(2)))
        }
      }
    }
    candidates = found.associateBy { it.uri.toString() }
    return found.map { mapOf("uri" to it.uri.toString(), "volume" to it.volume, "relativePath" to it.path) }
  }

  fun request(activity: Activity, uris: List<String>, promise: Promise) {
    check(Build.VERSION.SDK_INT >= 30)
    finish(WRITE_MP4, Activity.RESULT_CANCELED)
    val context = activity.applicationContext
    val batch = uris.distinct().mapNotNull(candidates::get).filter { it.eligible(context) }
    if (batch.isEmpty()) return promise.resolve(0)
    val intent = MediaStore.createWriteRequest(context.contentResolver, batch.map { it.uri })
    pending = { approved ->
      if (!approved) promise.resolve(0)
      else thread {
        try {
          promise.resolve(batch.count { it.rename(context) })
        } catch (error: Exception) {
          promise.reject("MP4_RENAME", "Could not complete rename", error)
        }
      }
    }
    activity.runOnUiThread {
      try {
        activity.startIntentSenderForResult(intent.intentSender, WRITE_MP4, null, 0, 0, 0)
      } catch (error: Exception) {
        pending = null
        promise.reject("MP4_REQUEST", "Cannot request write access", error)
      }
    }
  }

  fun finish(code: Int, result: Int) {
    if (code != WRITE_MP4) return
    val complete = pending
    pending = null
    complete?.invoke(result == Activity.RESULT_OK)
  }
}
