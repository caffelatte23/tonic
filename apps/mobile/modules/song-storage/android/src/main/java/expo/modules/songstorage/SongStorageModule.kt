package expo.modules.songstorage

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.StatFs
import android.os.storage.StorageManager
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class SongStorageModule : Module() {
  private val context: Context
    get() = checkNotNull(appContext.reactContext)

  private fun sdDirectory(): File? =
    context.getExternalFilesDirs(null).getOrNull(1)?.takeIf {
      Environment.getExternalStorageState(it) == Environment.MEDIA_MOUNTED &&
        Environment.isExternalStorageRemovable(it) && it.isDirectory && it.canRead() && it.canWrite()
    }

  override fun definition() = ModuleDefinition {
    Name("SongStorage")

    Function("sdVolume") {
      runCatching {
        val dir = sdDirectory() ?: return@runCatching null
        val manager = context.getSystemService(StorageManager::class.java)
        val uuid = manager?.getStorageVolume(dir)?.uuid ?: return@runCatching null
        val stats = StatFs(dir.path)
        mapOf(
          "id" to uuid,
          "uri" to Uri.fromFile(dir).toString(),
          "freeBytes" to stats.availableBytes,
          "totalBytes" to stats.totalBytes
        )
      }.getOrNull()
    }

    AsyncFunction("publish") { partUri: String, finalUri: String ->
      val part = checkedFile(partUri)
      val final = checkedFile(finalUri)
      val directory = checkNotNull(final.parentFile)
      require(part == final || (part.parentFile == directory && part.name == "${final.name}.part"))
      // Make the verified bytes and the new directory entry durable before SQLite can point to them.
      sync(part, OsConstants.O_RDWR)
      if (part != final) Os.rename(part.path, final.path)
      val directoryFlags = OsConstants.O_RDONLY // OsConstants has no O_DIRECTORY; Linux opens a directory read-only for fsync
      sync(directory, directoryFlags)
      sync(checkNotNull(directory.parentFile), directoryFlags)
    }
  }

  private fun checkedFile(uri: String): File {
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file")
    val file = File(checkNotNull(parsed.path)).canonicalFile
    val directory = checkNotNull(file.parentFile)
    require(directory.name == "songs" || directory.name == "covers")
    require(directory.parentFile in listOfNotNull(context.filesDir.canonicalFile, sdDirectory()?.canonicalFile))
    require(file.isFile || !file.exists())
    return file
  }

  private fun sync(file: File, flags: Int) {
    val fd = Os.open(file.path, flags, 0)
    try {
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }
}
