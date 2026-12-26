package expo.modules.phonemusic

import android.app.Activity
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract as Docs
import android.provider.DocumentsContract.Document
import android.provider.MediaStore
import android.provider.MediaStore.Video.Media
import expo.modules.kotlin.Promise
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.json.JSONObject

private const val PICK_FOLDER = 0x4d34
private const val STORAGE = "com.android.externalstorage.documents"
private const val ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

internal fun folderId(volume: String, path: String): String {
  val root = if (volume == "external_primary") "primary" else volume.uppercase()
  return root + ":" + path.trim('/')
}

internal fun commonFolder(paths: List<String>): String =
  paths.map { it.trim('/').split('/') }.reduce { a, b ->
    a.take(a.zip(b).takeWhile { (left, right) -> left == right }.size)
  }.joinToString("/")

internal fun inside(folder: String, tree: String): Boolean =
  folder == tree || folder.startsWith(if (tree.substringAfter(':').isEmpty()) tree else "$tree/")

private fun ContentResolver.children(tree: Uri, parent: String): Map<String, String> {
  val uri = Docs.buildChildDocumentsUriUsingTree(tree, parent)
  val columns = arrayOf(Document.COLUMN_DISPLAY_NAME, Document.COLUMN_DOCUMENT_ID)
  return requireNotNull(query(uri, columns, null, null, null)).use { cursor ->
    check(!cursor.extras.getBoolean(Docs.EXTRA_LOADING))
    buildMap {
      while (cursor.moveToNext()) put(cursor.getString(0), cursor.getString(1))
    }
  }
}

private data class Candidate(val volume: String, val id: Long, val path: String, val name: String, val source: String) {
  val uri = ContentUris.withAppendedId(Media.getContentUri(volume), id)
  val target = name.dropLast(4) + ".m4a"

  fun rename(context: Context, tree: Uri): String? {
    val resolver = context.contentResolver
    val root = Docs.getTreeDocumentId(tree)
    val folder = folderId(volume, path)
    if (!inside(folder, root)) return null
    val document = runCatching {
      var parent = root
      for (part in folder.removePrefix(root).split('/').filter(String::isNotEmpty)) {
        parent = resolver.children(tree, parent)[part] ?: return null
      }
      val files = resolver.children(tree, parent)
      if (files.keys.any { it.equals(target, ignoreCase = true) }) return null
      val file = Docs.buildDocumentUriUsingTree(tree, files[name] ?: return null)
      MediaMetadataRetriever().use {
        it.setDataSource(context, file)
        if (it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) != "yes" ||
          it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != null) return null
      }
      Docs.renameDocument(resolver, file, target)
    }.getOrNull() ?: return null

    fun readName(file: Uri) = runCatching {
      resolver.query(file, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
    }.getOrNull()
    val confirmed = readName(document)
    if (confirmed != target) {
      val restored = Docs.renameDocument(resolver, document, name)
      check(restored != null && readName(restored) == name)
      return null
    }
    val entry = JSONObject().put("volume", volume).put("relativePath", path)
      .put("oldName", name).put("newName", confirmed)
    File(context.filesDir, "mp4-renames.jsonl").appendText("$entry\n")
    return File(File(source).parentFile, confirmed).path
  }
}

class PhoneMp4 {
  @Volatile private var candidates = emptyMap<String, Candidate>()
  @Volatile private var pending: ((Uri?) -> Unit)? = null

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
      val columns = arrayOf(Media._ID, Media.RELATIVE_PATH, Media.DISPLAY_NAME, Media.DATA)
      val cursor = context.contentResolver.query(Media.getContentUri(volume), columns,
        selection, paths?.toTypedArray(), null)
      requireNotNull(cursor).use {
        while (it.moveToNext()) {
          val path = it.getString(1) ?: continue
          found.add(Candidate(volume, it.getLong(0), path, it.getString(2), it.getString(3) ?: continue))
        }
      }
    }
    candidates = found.associateBy { it.uri.toString() }
    return found.map { mapOf("uri" to it.uri.toString(), "volume" to it.volume, "relativePath" to it.path) }
  }

  fun request(activity: Activity, uris: List<String>, promise: Promise) {
    check(Build.VERSION.SDK_INT >= 30)
    finish(PICK_FOLDER, Activity.RESULT_CANCELED, null)
    val context = activity.applicationContext
    val resolver = context.contentResolver
    val batch = uris.distinct().mapNotNull(candidates::get)
    if (batch.isEmpty()) return promise.resolve(0)
    val volume = batch.first().volume
    require(batch.all { it.volume == volume })
    val folder = folderId(volume, commonFolder(batch.map { it.path }))
    val held = resolver.persistedUriPermissions.firstOrNull {
      it.isReadPermission && it.isWritePermission && it.uri.authority == STORAGE &&
        Docs.isTreeUri(it.uri) && inside(folder, Docs.getTreeDocumentId(it.uri))
    }?.uri
    pending = { tree ->
      if (tree == null || tree.authority != STORAGE || !Docs.isTreeUri(tree)) promise.resolve(0)
      else thread {
        try {
          if (held == null) resolver.takePersistableUriPermission(tree, ACCESS)
          val paths = batch.mapNotNull { it.rename(context, tree) }
          if (paths.isNotEmpty()) {
            // Let the library refresh see the new audio rows even on slower cards.
            val scanned = CountDownLatch(paths.size)
            MediaScannerConnection.scanFile(context, paths.toTypedArray(), null) { _, _ -> scanned.countDown() }
            scanned.await(30, TimeUnit.SECONDS)
          }
          promise.resolve(paths.size)
        } catch (error: Exception) {
          promise.reject("MP4_RENAME", "Could not complete rename", error)
        }
      }
    }
    if (held != null) return finish(PICK_FOLDER, Activity.RESULT_OK, held)
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
      putExtra(Docs.EXTRA_INITIAL_URI, Docs.buildDocumentUri(STORAGE, folder))
      addFlags(ACCESS or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
    }
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(intent, PICK_FOLDER)
      } catch (error: Exception) {
        pending = null
        promise.reject("MP4_REQUEST", "Cannot request folder access", error)
      }
    }
  }

  fun finish(code: Int, result: Int, tree: Uri?) {
    if (code != PICK_FOLDER) return
    val complete = pending
    pending = null
    complete?.invoke(if (result == Activity.RESULT_OK) tree else null)
  }
}
