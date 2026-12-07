package expo.modules.mediacapture

import android.app.Activity
import android.content.ClipData
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Size
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

internal data class MediaGalleryEntry(
  val id: String,
  val uri: String,
  val thumbnailUri: String?,
  val kind: String, // "photo" | "video"
  val fileName: String,
  val mimeType: String,
  val sizeBytes: Long,
  val width: Int,
  val height: Int,
  val durationMs: Long,
  val createdAtMs: Long,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "id" to id,
    "uri" to uri,
    "thumbnailUri" to thumbnailUri,
    "kind" to kind,
    "fileName" to fileName,
    "mimeType" to mimeType,
    "sizeBytes" to sizeBytes,
    "width" to width,
    "height" to height,
    "durationMs" to durationMs,
    "createdAtMs" to createdAtMs,
  )
}

internal object AndroidMediaGallery {
  private const val MAX_ITEMS_PER_KIND = 120
  private const val MAX_SYNC_VIDEO_THUMBS = 8
  private const val THUMB_CACHE_DIR = "doso-media-thumbs"

  fun listMedia(context: Context, kindFilter: String?): List<MediaGalleryEntry> {
    val includePhotos = kindFilter == null || kindFilter == "all" || kindFilter == "photo"
    val includeVideos = kindFilter == null || kindFilter == "all" || kindFilter == "video"
    val photoEntries = ArrayList<MediaGalleryEntry>()
    val videoEntries = ArrayList<MediaGalleryEntry>()
    val seenKeys = HashSet<String>()

    // Query photos and videos into independent buckets up to MAX_ITEMS_PER_KIND each so
    // older photos never starve newly recorded videos before sorting or merging.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      if (includePhotos) {
        queryMediaStoreImages(context, photoEntries, seenKeys, MAX_ITEMS_PER_KIND)
      }
      if (includeVideos) {
        queryMediaStoreVideos(context, videoEntries, seenKeys, MAX_ITEMS_PER_KIND)
      }
    }

    // Also include legacy/app-dir media so older Android devices or fallback writes remain visible.
    if (includePhotos) {
      scanAppDir(
        context = context,
        dir = File(context.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "DOSO"),
        kind = "photo",
        entries = photoEntries,
        seenKeys = seenKeys,
      )
    }
    if (includeVideos) {
      scanAppDir(
        context = context,
        dir = File(context.getExternalFilesDir(Environment.DIRECTORY_MOVIES), "DOSO"),
        kind = "video",
        entries = videoEntries,
        seenKeys = seenKeys,
      )
    }

    photoEntries.sortByDescending { it.createdAtMs }
    videoEntries.sortByDescending { it.createdAtMs }
    val cappedPhotos = if (photoEntries.size > MAX_ITEMS_PER_KIND) photoEntries.subList(0, MAX_ITEMS_PER_KIND) else photoEntries
    val cappedVideos = if (videoEntries.size > MAX_ITEMS_PER_KIND) videoEntries.subList(0, MAX_ITEMS_PER_KIND) else videoEntries

    val merged = ArrayList<MediaGalleryEntry>(cappedPhotos.size + cappedVideos.size)
    merged.addAll(cappedPhotos)
    merged.addAll(cappedVideos)
    merged.sortByDescending { it.createdAtMs }

    // Populate video thumbnails only for the final sorted items (reusing disk cache for all,
    // generating at most MAX_SYNC_VIDEO_THUMBS fresh frames so listing stays fast).
    var generatedCount = 0
    return merged.map { entry ->
      if (entry.kind != "video" || entry.thumbnailUri != null) {
        entry
      } else {
        val uri = try { Uri.parse(entry.uri) } catch (_: Throwable) { null }
        val thumbName = videoThumbCacheFileName(entry.uri, entry.sizeBytes, entry.createdAtMs, entry.durationMs)
        val cached = findCachedVideoThumbnail(context, thumbName)
        if (cached != null) {
          entry.copy(thumbnailUri = cached)
        } else if (uri != null && generatedCount < MAX_SYNC_VIDEO_THUMBS) {
          generatedCount += 1
          entry.copy(thumbnailUri = ensureVideoThumbnail(context, uri, entry.uri, thumbName))
        } else {
          entry
        }
      }
    }
  }

  private fun queryMediaStoreImages(
    context: Context,
    out: MutableList<MediaGalleryEntry>,
    seenKeys: MutableSet<String>,
    limit: Int,
  ) {
    val projection = arrayOf(
      MediaStore.Images.Media._ID,
      MediaStore.Images.Media.DISPLAY_NAME,
      MediaStore.Images.Media.MIME_TYPE,
      MediaStore.Images.Media.SIZE,
      MediaStore.Images.Media.WIDTH,
      MediaStore.Images.Media.HEIGHT,
      MediaStore.Images.Media.DATE_ADDED,
      MediaStore.Images.Media.DATE_MODIFIED,
      MediaStore.Images.Media.RELATIVE_PATH,
    )
    val selection =
      "(${MediaStore.Images.Media.RELATIVE_PATH} IN (?, ?) OR ${MediaStore.Images.Media.DISPLAY_NAME} LIKE ?) AND ${MediaStore.Images.Media.IS_PENDING} = 0"
    val selectionArgs = arrayOf("Pictures/DOSO", "Pictures/DOSO/", "DOSO_SNAP_%")
    val sortOrder = "${MediaStore.Images.Media.DATE_ADDED} DESC"

    try {
      context.contentResolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        projection,
        selection,
        selectionArgs,
        sortOrder,
      )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
        val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE)
        val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
        val widthCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.WIDTH)
        val heightCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.HEIGHT)
        val addedCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
        val modCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED)
        val relCol = cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)

        while (cursor.moveToNext() && out.size < limit) {
          val rowId = cursor.getLong(idCol)
          val name = cursor.getString(nameCol) ?: continue
          val relPath = if (relCol >= 0) cursor.getString(relCol).orEmpty() else ""
          if (!isOwnedMediaStoreFields("image", relPath, name)) continue
          val size = cursor.getLong(sizeCol)
          if (size <= 0L) continue
          val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, rowId)
          val uriStr = uri.toString()
          if (!seenKeys.add("photo:$name:$size")) continue
          val addedSec = cursor.getLong(addedCol)
          val modSec = cursor.getLong(modCol)
          val tsMs = maxOf(addedSec, modSec) * 1000L
          out.add(
            MediaGalleryEntry(
              id = "photo-$rowId",
              uri = uriStr,
              thumbnailUri = uriStr,
              kind = "photo",
              fileName = name,
              mimeType = cursor.getString(mimeCol) ?: "image/jpeg",
              sizeBytes = size,
              width = cursor.getInt(widthCol),
              height = cursor.getInt(heightCol),
              durationMs = 0L,
              createdAtMs = tsMs,
            )
          )
        }
      }
    } catch (_: Throwable) {
      // Ignore query failures on restricted devices; fallback directory scan still runs.
    }
  }

  private fun queryMediaStoreVideos(
    context: Context,
    out: MutableList<MediaGalleryEntry>,
    seenKeys: MutableSet<String>,
    limit: Int,
  ) {
    val projection = arrayOf(
      MediaStore.Video.Media._ID,
      MediaStore.Video.Media.DISPLAY_NAME,
      MediaStore.Video.Media.MIME_TYPE,
      MediaStore.Video.Media.SIZE,
      MediaStore.Video.Media.WIDTH,
      MediaStore.Video.Media.HEIGHT,
      MediaStore.Video.Media.DURATION,
      MediaStore.Video.Media.DATE_ADDED,
      MediaStore.Video.Media.DATE_MODIFIED,
      MediaStore.Video.Media.RELATIVE_PATH,
    )
    val selection =
      "(${MediaStore.Video.Media.RELATIVE_PATH} IN (?, ?) OR ${MediaStore.Video.Media.DISPLAY_NAME} LIKE ?) AND ${MediaStore.Video.Media.IS_PENDING} = 0"
    val selectionArgs = arrayOf("Movies/DOSO", "Movies/DOSO/", "DOSO_REC_%")
    val sortOrder = "${MediaStore.Video.Media.DATE_ADDED} DESC"

    try {
      context.contentResolver.query(
        MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
        projection,
        selection,
        selectionArgs,
        sortOrder,
      )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME)
        val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.MIME_TYPE)
        val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE)
        val widthCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.WIDTH)
        val heightCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.HEIGHT)
        val durationCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
        val addedCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_ADDED)
        val modCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_MODIFIED)
        val relCol = cursor.getColumnIndex(MediaStore.Video.Media.RELATIVE_PATH)

        while (cursor.moveToNext() && out.size < limit) {
          val rowId = cursor.getLong(idCol)
          val name = cursor.getString(nameCol) ?: continue
          val relPath = if (relCol >= 0) cursor.getString(relCol).orEmpty() else ""
          if (!isOwnedMediaStoreFields("video", relPath, name)) continue
          val size = cursor.getLong(sizeCol)
          if (size <= 0L) continue
          val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, rowId)
          val uriStr = uri.toString()
          if (!seenKeys.add("video:$name:$size")) continue
          val addedSec = cursor.getLong(addedCol)
          val modSec = cursor.getLong(modCol)
          val tsMs = maxOf(addedSec, modSec) * 1000L
          out.add(
            MediaGalleryEntry(
              id = "video-$rowId",
              uri = uriStr,
              thumbnailUri = null,
              kind = "video",
              fileName = name,
              mimeType = cursor.getString(mimeCol) ?: "video/mp4",
              sizeBytes = size,
              width = cursor.getInt(widthCol),
              height = cursor.getInt(heightCol),
              durationMs = cursor.getLong(durationCol).coerceAtLeast(0L),
              createdAtMs = tsMs,
            )
          )
        }
      }
    } catch (_: Throwable) {
      // Ignore query failures on restricted devices.
    }
  }

  private fun scanAppDir(
    context: Context,
    dir: File,
    kind: String,
    entries: MutableList<MediaGalleryEntry>,
    seenKeys: MutableSet<String>,
  ) {
    if (!dir.exists() || !dir.isDirectory) return
    val files = dir.listFiles()?.sortedByDescending { it.lastModified() } ?: return
    var added = 0
    for (file in files) {
      if (added >= MAX_ITEMS_PER_KIND) break
      if (!file.isFile || file.length() <= 0L) continue
      val lower = file.name.lowercase()
      val matches = if (kind == "photo") {
        lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png")
      } else {
        lower.endsWith(".mp4") || lower.endsWith(".webm")
      }
      if (!matches) continue
      if (!seenKeys.add("$kind:${file.name}:${file.length()}")) continue
      val uri = Uri.fromFile(file)
      val uriStr = uri.toString()
      val thumbUri = if (kind == "photo") uriStr else null
      var durationMs = 0L
      if (kind == "video") {
        val retriever = MediaMetadataRetriever()
        try {
          retriever.setDataSource(file.absolutePath)
          durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        } catch (_: Throwable) {
        } finally {
          try { retriever.release() } catch (_: Throwable) {}
        }
      }
      entries.add(
        MediaGalleryEntry(
          id = "$kind-file-${sha1Short(file.absolutePath)}",
          uri = uriStr,
          thumbnailUri = thumbUri,
          kind = kind,
          fileName = file.name,
          mimeType = if (kind == "photo") "image/jpeg" else "video/mp4",
          sizeBytes = file.length(),
          width = 0,
          height = 0,
          durationMs = durationMs,
          createdAtMs = file.lastModified(),
        )
      )
      added += 1
    }
  }

  private fun videoThumbCacheFileName(uri: String, sizeBytes: Long, modifiedAtMs: Long, durationMs: Long): String {
    val uriHash = sha1Short(uri)
    val revHash = sha1Short("$sizeBytes:$modifiedAtMs:$durationMs")
    return "${uriHash}_${revHash}.jpg"
  }

  private fun deleteCachedThumbnailsForUri(context: Context, rawUri: String, keepFileName: String? = null) {
    try {
      val cacheDir = File(context.cacheDir, THUMB_CACHE_DIR)
      if (!cacheDir.isDirectory) return
      val uriHash = sha1Short(rawUri)
      val prefix = "${uriHash}_"
      val legacyName = "${uriHash}.jpg"
      cacheDir.listFiles()?.forEach { file ->
        val name = file.name
        if ((name.startsWith(prefix) || name == legacyName) && name != keepFileName) {
          file.delete()
        }
      }
    } catch (_: Throwable) {}
  }

  private fun findCachedVideoThumbnail(context: Context, thumbFileName: String): String? {
    val cacheDir = File(context.cacheDir, THUMB_CACHE_DIR)
    val thumbFile = File(cacheDir, thumbFileName)
    return if (thumbFile.isFile && thumbFile.length() > 0L) Uri.fromFile(thumbFile).toString() else null
  }

  private fun ensureVideoThumbnail(context: Context, uri: Uri, rawUri: String, thumbFileName: String): String? {
    val cacheDir = File(context.cacheDir, THUMB_CACHE_DIR)
    if (!cacheDir.exists()) cacheDir.mkdirs()
    val thumbFile = File(cacheDir, thumbFileName)
    if (thumbFile.exists() && thumbFile.length() > 0L) {
      return Uri.fromFile(thumbFile).toString()
    }

    var bitmap: Bitmap? = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && uri.scheme == "content") {
      bitmap = try {
        context.contentResolver.loadThumbnail(uri, Size(480, 270), null)
      } catch (_: Throwable) {
        null
      }
    }
    if (bitmap == null) {
      val retriever = MediaMetadataRetriever()
      try {
        if (uri.scheme == "file" && uri.path != null) {
          retriever.setDataSource(uri.path)
        } else {
          retriever.setDataSource(context, uri)
        }
        bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
          retriever.getScaledFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 480, 270)
        } else {
          retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        }
      } catch (_: Throwable) {
        bitmap = null
      } finally {
        try { retriever.release() } catch (_: Throwable) {}
      }
    }
    val ready = bitmap ?: return null
    val tmpFile = File(cacheDir, "${thumbFile.name}.tmp")
    return try {
      FileOutputStream(tmpFile).use { output ->
        ready.compress(Bitmap.CompressFormat.JPEG, 78, output)
        output.flush()
      }
      if (!tmpFile.renameTo(thumbFile)) {
        if (thumbFile.exists()) thumbFile.delete()
        if (!tmpFile.renameTo(thumbFile)) {
          tmpFile.delete()
          return null
        }
      }
      deleteCachedThumbnailsForUri(context, rawUri, keepFileName = thumbFileName)
      Uri.fromFile(thumbFile).toString()
    } catch (_: Throwable) {
      tmpFile.delete()
      thumbFile.delete()
      null
    } finally {
      ready.recycle()
    }
  }

  private fun isWithinAllowedMediaDir(context: Context, file: File): Boolean {
    val canonicalPath = try { file.canonicalPath } catch (_: Throwable) { return false }
    val allowedRoots = listOfNotNull(
      context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.let { File(it, "DOSO") },
      context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)?.let { File(it, "DOSO") },
    ).mapNotNull { root ->
      try {
        root.canonicalPath.trimEnd(File.separatorChar) + File.separator
      } catch (_: Throwable) {
        null
      }
    }
    return allowedRoots.any { prefix -> canonicalPath.startsWith(prefix) }
  }

  private fun isSingleMediaStoreItemUri(uri: Uri): String? {
    if (uri.scheme != "content" || uri.authority != MediaStore.AUTHORITY) return null
    val segments = uri.pathSegments ?: return null
    // Require exact single-row MediaStore item URI: /<volume>/<images|video>/media/<positive_id>
    if (segments.size != 4 || segments[2] != "media") return null
    val itemId = segments[3].toLongOrNull() ?: return null
    if (itemId <= 0L) return null
    return when (segments[1]) {
      "images" -> "image"
      "video" -> "video"
      else -> null
    }
  }

  private fun isOwnedMediaStoreFields(kind: String, relPath: String, displayName: String): Boolean {
    val normalizedRel = relPath.replace('\\', '/').trim('/')
    val exactDir = when (kind) {
      "image" -> normalizedRel.equals("Pictures/DOSO", ignoreCase = true)
      "video" -> normalizedRel.equals("Movies/DOSO", ignoreCase = true)
      else -> false
    }
    val exactPrefix = when (kind) {
      "image" -> displayName.startsWith("DOSO_SNAP_")
      "video" -> displayName.startsWith("DOSO_REC_")
      else -> false
    }
    return exactDir || exactPrefix
  }

  private fun isOwnedMediaStoreRow(context: Context, uri: Uri): Boolean {
    val kind = isSingleMediaStoreItemUri(uri) ?: return false
    val projection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.RELATIVE_PATH)
    } else {
      arrayOf(MediaStore.MediaColumns.DISPLAY_NAME)
    }
    return try {
      context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
        if (cursor.count != 1 || !cursor.moveToFirst()) return false
        val nameIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
        val displayName = if (nameIdx >= 0) cursor.getString(nameIdx).orEmpty() else ""
        val relPath = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val relIdx = cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
          if (relIdx >= 0) cursor.getString(relIdx).orEmpty() else ""
        } else {
          ""
        }
        isOwnedMediaStoreFields(kind, relPath, displayName)
      } ?: false
    } catch (_: Throwable) {
      false
    }
  }

  fun deleteMedia(context: Context, uriStrings: List<String>): Map<String, Any> {
    var deletedCount = 0
    val failed = ArrayList<String>()

    for (raw in uriStrings) {
      val uri = try { Uri.parse(raw) } catch (_: Throwable) { null }
      if (uri == null) {
        failed.add(raw)
        continue
      }
      var ok = false
      if (uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY) {
        if (isOwnedMediaStoreRow(context, uri)) {
          try {
            val removed = context.contentResolver.delete(uri, null, null)
            ok = removed > 0
          } catch (_: Throwable) {
            ok = false
          }
        }
      } else if (uri.scheme == "file" && uri.path != null) {
        try {
          val file = File(uri.path!!).canonicalFile
          if (isWithinAllowedMediaDir(context, file)) {
            ok = !file.exists() || file.delete()
          }
        } catch (_: Throwable) {
          ok = false
        }
      }
      if (ok) {
        deletedCount += 1
        deleteCachedThumbnailsForUri(context, raw)
      } else {
        failed.add(raw)
      }
    }
    return mapOf(
      "deletedCount" to deletedCount,
      "failedUris" to failed,
    )
  }

  fun shareMedia(context: Context, activity: Activity?, uriString: String, mimeType: String?): Boolean {
    val uri = parseSafeShareUri(context, uriString) ?: return false
    val resolvedMime = mimeType?.takeIf { it.isNotBlank() }
      ?: context.contentResolver.getType(uri)
      ?: if (uriString.lowercase().endsWith(".mp4")) "video/mp4" else "image/jpeg"

    val sendIntent = Intent(Intent.ACTION_SEND).apply {
      type = resolvedMime
      putExtra(Intent.EXTRA_STREAM, uri)
      clipData = ClipData.newRawUri("DOSO", uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(sendIntent, "分享")
    return try {
      if (activity != null) {
        activity.startActivity(chooser)
      } else {
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)
      }
      true
    } catch (_: android.content.ActivityNotFoundException) {
      false
    }
  }

  fun openMediaExternally(context: Context, activity: Activity?, uriString: String, mimeType: String?): Boolean {
    val uri = parseSafeShareUri(context, uriString) ?: return false
    val resolvedMime = mimeType?.takeIf { it.isNotBlank() }
      ?: context.contentResolver.getType(uri)
      ?: if (uriString.lowercase().endsWith(".mp4")) "video/mp4" else "image/jpeg"

    val viewIntent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, resolvedMime)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    return try {
      if (activity != null) {
        activity.startActivity(viewIntent)
      } else {
        viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(viewIntent)
      }
      true
    } catch (_: android.content.ActivityNotFoundException) {
      false
    }
  }

  private fun parseSafeShareUri(context: Context, uriString: String): Uri? {
    val uri = try { Uri.parse(uriString) } catch (_: Throwable) { return null }
    if (uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY) {
      return if (isOwnedMediaStoreRow(context, uri)) uri else null
    }
    if (uri.scheme == "file" && uri.path != null) {
      val file = try { File(uri.path!!).canonicalFile } catch (_: Throwable) { return null }
      if (!file.isFile || !isWithinAllowedMediaDir(context, file)) return null
      return try {
        val providerCls = Class.forName("androidx.core.content.FileProvider")
        val method = providerCls.getMethod("getUriForFile", Context::class.java, String::class.java, File::class.java)
        method.invoke(null, context, "${context.packageName}.mediaprovider", file) as? Uri
      } catch (_: Throwable) {
        null
      }
    }
    return null
  }

  private fun sha1Short(input: String): String {
    val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
    return digest.take(8).joinToString("") { "%02x".format(it) }
  }
}
