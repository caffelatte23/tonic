package expo.modules.phonemusic

import android.content.ContentUris
import android.os.Build
import android.provider.MediaStore
import android.provider.MediaStore.Audio.Media
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise

class PhoneMusicModule : Module() {
  private val covers = PhoneCovers()
  private val mp4 = PhoneMp4()

  override fun definition() = ModuleDefinition {
    Name("PhoneMusic")

    AsyncFunction("findMp4") { folders: List<String>? ->
      mp4.find(requireNotNull(appContext.reactContext), folders)
    }

    AsyncFunction("renameMp4") { uris: List<String>, promise: Promise ->
      mp4.request(requireNotNull(appContext.currentActivity), uris, promise)
    }

    OnActivityResult { _, result ->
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
