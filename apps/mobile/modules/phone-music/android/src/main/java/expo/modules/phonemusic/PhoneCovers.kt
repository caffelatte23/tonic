package expo.modules.phonemusic

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.util.Size
import java.io.File
import java.io.IOException

private const val EDGE = 480

internal class PhoneCovers {
  private var sources: Map<String, Uri> = emptyMap()

  private fun directory(context: Context) = File(context.cacheDir, "phone-covers")

  @Synchronized
  fun replace(context: Context, current: Map<String, Uri>) {
    sources = current
    directory(context).listFiles()?.forEach {
      if (it.extension != "jpg" || it.nameWithoutExtension !in current) it.delete()
    }
  }

  @Synchronized
  fun load(context: Context, key: String): String? {
    val source = sources[key] ?: return null
    require('/' !in key)
    val dir = directory(context)
    val target = File(dir, "$key.jpg")
    if (!target.isFile) {
      val image = if (Build.VERSION.SDK_INT >= 29) {
        try {
          context.contentResolver.loadThumbnail(source, Size(EDGE, EDGE), null)
        } catch (_: IOException) {
          return null
        }
      } else embedded(context, source) ?: return null
      val longSide = maxOf(image.width, image.height)
      val small = if (longSide <= EDGE) image else Bitmap.createScaledBitmap(
        image, maxOf(1, image.width * EDGE / longSide), maxOf(1, image.height * EDGE / longSide), true
      ).also { image.recycle() }
      try {
        dir.mkdirs()
        val temp = File.createTempFile("art", ".tmp", dir)
        try {
          temp.outputStream().use {
            if (!small.compress(Bitmap.CompressFormat.JPEG, 88, it)) throw IOException()
          }
          if (!temp.renameTo(target)) throw IOException()
        } finally {
          temp.delete()
        }
      } finally {
        small.recycle()
      }
    }
    return Uri.fromFile(target).toString()
  }

  private fun embedded(context: Context, source: Uri): Bitmap? {
    val retriever = MediaMetadataRetriever()
    val data = try {
      retriever.setDataSource(context, source)
      retriever.embeddedPicture ?: return null
    } finally {
      retriever.release()
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(data, 0, data.size, options)
    options.inJustDecodeBounds = false
    options.inSampleSize = 1
    val side = maxOf(options.outWidth, options.outHeight)
    while (side / options.inSampleSize > EDGE * 2) options.inSampleSize *= 2
    return BitmapFactory.decodeByteArray(data, 0, data.size, options)
  }
}
