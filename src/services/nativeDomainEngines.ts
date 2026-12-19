import { AndroidProject, GeneratedFile } from '../types/factory';

export type DomainEngineId =
  | 'waveform'
  | 'video-processor'
  | 'pdf-engine'
  | 'game-engine'
  | 'image-editor';

export interface DomainEngineDescriptor {
  id: DomainEngineId;
  label: string;
  relativePath: string; // relative to app/src/main/java/<pkgPath>/
  description: string;
}

function projectText(project: AndroidProject): string {
  return [
    project.domainCategory || '',
    project.name,
    project.summary,
    ...project.features,
  ]
    .join(' ')
    .toLowerCase();
}

export function detectRequiredDomainEngines(project: AndroidProject): DomainEngineId[] {
  const cat = (project.domainCategory || '').toLowerCase();
  const txt = projectText(project);
  const engines = new Set<DomainEngineId>();

  if (
    cat === 'audio-editor' ||
    cat === 'music-player' ||
    (project.plugins.includes('media3') && /\b(mp3|audio|waveform|cut|trim|join|ringtone|music)\b/.test(txt))
  ) {
    engines.add('waveform');
  }

  if (
    cat === 'video-editor' ||
    cat === 'video-player' ||
    /\b(video|mp4|movie|reel|vlog|subtitle|muxer)\b/.test(txt)
  ) {
    engines.add('video-processor');
  }

  if (
    cat === 'pdf-editor' ||
    /\b(pdf|document reader|merge pdf|split pdf|ebook)\b/.test(txt)
  ) {
    engines.add('pdf-engine');
  }

  if (
    cat === 'game-studio' ||
    /\b(game|arcade|puzzle|runner|platformer|shooter|score)\b/.test(txt)
  ) {
    engines.add('game-engine');
  }

  if (
    cat === 'image-editor' ||
    /\b(photo editor|image editor|crop photo|filter|collage|gallery editor)\b/.test(txt)
  ) {
    engines.add('image-editor');
  }

  return Array.from(engines);
}

export function getDomainEngineDescriptors(project: AndroidProject): DomainEngineDescriptor[] {
  const catalog: Record<DomainEngineId, DomainEngineDescriptor> = {
    waveform: {
      id: 'waveform',
      label: 'Audio Waveform Engine & Scrub View',
      relativePath: 'media/WaveformView.kt',
      description: 'Chunked MediaExtractor/MediaCodec PCM RMS peak extractor + interactive trim-range WaveformView.',
    },
    'video-processor': {
      id: 'video-processor',
      label: 'Native Video Processor (MediaExtractor + MediaMuxer)',
      relativePath: 'media/VideoProcessorHelper.kt',
      description: 'Lossless keyframe-aligned video trimming, metadata reading, and frame thumbnail extraction.',
    },
    'pdf-engine': {
      id: 'pdf-engine',
      label: 'Native PDF Renderer & Exporter',
      relativePath: 'document/PdfDocumentHelper.kt',
      description: 'PdfRenderer page rendering with OOM-safe scaling and PdfDocument text/image PDF export.',
    },
    'game-engine': {
      id: 'game-engine',
      label: 'Canvas 60fps Game Loop & Physics Engine',
      relativePath: 'game/GameEngineView.kt',
      description: 'Dedicated SurfaceView loop with delta-time clamp, touch input, AABB collision, score, pause & restart.',
    },
    'image-editor': {
      id: 'image-editor',
      label: 'Bitmap Image Editor Engine',
      relativePath: 'media/ImageEditorHelper.kt',
      description: 'OOM-safe sampled decoding, crop, rotate, grayscale/sepia/brightness ColorMatrix filters, and URI export.',
    },
  };
  return detectRequiredDomainEngines(project).map((id) => catalog[id]);
}

function generateWaveformViewKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Chunked audio waveform extractor using Android MediaExtractor + MediaCodec.
 * Streams decoded PCM samples in bounded chunks so large MP3 files never load wholly into heap.
 */
object WaveformExtractor {

    /**
     * Pure JVM-testable helper: normalize raw RMS values into 0f..1f display bars.
     */
    fun normalizePeaks(rawPeaks: FloatArray): FloatArray {
        if (rawPeaks.isEmpty()) return FloatArray(0)
        var maxVal = 0f
        for (v in rawPeaks) {
            if (v.isFinite() && v > maxVal) maxVal = v
        }
        if (maxVal <= 1e-6f) return FloatArray(rawPeaks.size)
        return FloatArray(rawPeaks.size) { i ->
            val v = rawPeaks[i]
            if (v.isFinite() && v > 0f) (v / maxVal).coerceIn(0f, 1f) else 0f
        }
    }

    /**
     * Pure JVM-testable helper: compute RMS amplitude per bar from signed 16-bit PCM samples.
     */
    fun computeRmsPeaks(pcmSamples: ShortArray, barCount: Int): FloatArray {
        if (pcmSamples.isEmpty() || barCount <= 0) return FloatArray(0)
        val bucketSize = max(1, pcmSamples.size / barCount)
        val raw = FloatArray(barCount)
        for (b in 0 until barCount) {
            val start = b * bucketSize
            if (start >= pcmSamples.size) break
            val end = min(pcmSamples.size, start + bucketSize)
            var sumSq = 0.0
            for (i in start until end) {
                val sample = pcmSamples[i].toDouble() / 32768.0
                sumSq += sample * sample
            }
            val count = max(1, end - start)
            raw[b] = sqrt(sumSq / count).toFloat()
        }
        return normalizePeaks(raw)
    }

    /**
     * Background-thread extractor returning normalized bars + durationMs.
     * Call off the main UI thread (e.g. inside Executors.newSingleThreadExecutor()).
     */
    fun extractPeaks(context: Context, audioUri: Uri, barCount: Int = 96): Pair<FloatArray, Long> {
        val safeBars = barCount.coerceIn(16, 256)
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            extractor.setDataSource(context, audioUri, null)
            var audioTrackIndex = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val tf = extractor.getTrackFormat(i)
                val mime = tf.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    audioTrackIndex = i
                    format = tf
                    break
                }
            }
            if (audioTrackIndex < 0 || format == null) {
                return FloatArray(safeBars) to 0L
            }
            extractor.selectTrack(audioTrackIndex)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: return FloatArray(safeBars) to 0L
            val durationUs = if (format.containsKey(MediaFormat.KEY_DURATION)) {
                format.getLong(MediaFormat.KEY_DURATION)
            } else 0L
            val durationMs = max(0L, durationUs / 1000L)

            val bucketEnergy = DoubleArray(safeBars)
            val bucketCounts = LongArray(safeBars)

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()

            val info = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            val maxSamplesPerSecondGuard = 0

            while (!outputDone) {
                if (!inputDone) {
                    val inIdx = codec.dequeueInputBuffer(5000L)
                    if (inIdx >= 0) {
                        val inBuf = codec.getInputBuffer(inIdx)
                        if (inBuf != null) {
                            val sampleSize = extractor.readSampleData(inBuf, 0)
                            if (sampleSize < 0) {
                                codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                codec.queueInputBuffer(inIdx, 0, sampleSize, extractor.sampleTime, 0)
                                extractor.advance()
                            }
                        }
                    }
                }

                val outIdx = codec.dequeueOutputBuffer(info, 5000L)
                if (outIdx >= 0) {
                    val outBuf = codec.getOutputBuffer(outIdx)
                    if (outBuf != null && info.size > 0) {
                        val barIdx = if (durationUs > 0L) {
                            ((info.presentationTimeUs.toDouble() / durationUs.toDouble()) * safeBars)
                                .toInt()
                                .coerceIn(0, safeBars - 1)
                        } else maxSamplesPerSecondGuard

                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        val shortBuf = outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                        val remaining = shortBuf.remaining()
                        val stride = max(1, remaining / 64)
                        var i = 0
                        while (i < remaining) {
                            val amp = abs(shortBuf.get(i).toDouble()) / 32768.0
                            bucketEnergy[barIdx] += amp * amp
                            bucketCounts[barIdx] += 1L
                            i += stride
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true
                    }
                }
            }

            val raw = FloatArray(safeBars) { idx ->
                val count = bucketCounts[idx]
                if (count > 0L) sqrt(bucketEnergy[idx] / count).toFloat() else 0f
            }
            return normalizePeaks(raw) to durationMs
        } catch (_: Exception) {
            return FloatArray(safeBars) to 0L
        } finally {
            try {
                codec?.stop()
            } catch (_: Exception) {
            }
            try {
                codec?.release()
            } catch (_: Exception) {
            }
            try {
                extractor.release()
            } catch (_: Exception) {
            }
        }
    }
}

/**
 * Interactive Waveform View with highlighted trim region and touch-to-seek playhead.
 */
class WaveformView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var peaks: FloatArray = FloatArray(0)
    private var durationMs: Long = 0L
    private var positionMs: Long = 0L
    private var trimStartMs: Long = 0L
    private var trimEndMs: Long = 0L

    var onSeekRequested: ((Long) -> Unit)? = null

    private val activeBarPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0D9488")
        strokeCap = Paint.Cap.ROUND
    }
    private val mutedBarPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        alpha = 110
        strokeCap = Paint.Cap.ROUND
    }
    private val regionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#14B8A6")
        alpha = 36
    }
    private val playheadPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F59E0B")
        strokeWidth = 4f
    }

    fun setWaveform(newPeaks: FloatArray, totalDurationMs: Long) {
        peaks = WaveformExtractor.normalizePeaks(newPeaks)
        durationMs = max(0L, totalDurationMs)
        if (trimEndMs <= 0L || trimEndMs > durationMs) {
            trimEndMs = durationMs
        }
        invalidate()
    }

    fun setTrimRange(startMs: Long, endMs: Long) {
        trimStartMs = startMs.coerceIn(0L, max(0L, durationMs))
        trimEndMs = if (endMs > trimStartMs) endMs.coerceAtMost(durationMs) else durationMs
        invalidate()
    }

    fun setPositionMs(currentMs: Long) {
        positionMs = currentMs.coerceIn(0L, max(0L, durationMs))
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val midY = h / 2f
        val safeDur = if (durationMs > 0L) durationMs.toFloat() else 1f
        val startX = (trimStartMs / safeDur).coerceIn(0f, 1f) * w
        val endX = (trimEndMs / safeDur).coerceIn(0f, 1f) * w

        if (endX > startX) {
            canvas.drawRect(startX, 0f, endX, h, regionPaint)
        }

        if (peaks.isEmpty()) {
            canvas.drawLine(0f, midY, w, midY, mutedBarPaint.apply { strokeWidth = 3f })
            return
        }

        val step = w / peaks.size.toFloat()
        val barWidth = max(2f, step * 0.55f)
        activeBarPaint.strokeWidth = barWidth
        mutedBarPaint.strokeWidth = barWidth

        for (i in peaks.indices) {
            val x = i * step + step / 2f
            val barH = max(6f, peaks[i] * (h * 0.85f))
            val paint = if (x in startX..endX) activeBarPaint else mutedBarPaint
            canvas.drawLine(x, midY - barH / 2f, x, midY + barH / 2f, paint)
        }

        if (durationMs > 0L) {
            val headX = (positionMs / safeDur).coerceIn(0f, 1f) * w
            canvas.drawLine(headX, 0f, headX, h, playheadPaint)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (durationMs <= 0L) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
                val fraction = (event.x / max(1f, width.toFloat())).coerceIn(0f, 1f)
                val targetMs = (fraction * durationMs).toLong()
                positionMs = targetMs
                onSeekRequested?.invoke(targetMs)
                invalidate()
                if (event.actionMasked == MotionEvent.ACTION_UP) performClick()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }
}
`;
}

function generateVideoProcessorHelperKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.net.Uri
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.max

data class VideoMetadata(
    val durationMs: Long,
    val width: Int,
    val height: Int,
    val rotationDegrees: Int,
    val mimeType: String
)

data class VideoTrimResult(
    val samplesCopied: Long,
    val bytesWritten: Long,
    val durationMs: Long
)

/**
 * Native lossless video trimmer using MediaExtractor + MediaMuxer (no re-encoding overhead).
 * Run all I/O methods on a background thread.
 */
object VideoProcessorHelper {

    /**
     * Pure JVM-testable helper validating trim start/end timestamps.
     */
    fun isValidVideoTrimRange(startMs: Long, endMs: Long, durationMs: Long): Boolean {
        if (startMs < 0L || endMs <= startMs) return false
        if (durationMs > 0L && endMs > durationMs) return false
        return true
    }

    fun readMetadata(context: Context, videoUri: Uri): VideoMetadata {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, videoUri)
            val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val mime = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE) ?: "video/mp4"
            VideoMetadata(durationMs, width, height, rotation, mime)
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }
    }

    fun extractFrameAt(context: Context, videoUri: Uri, timeMs: Long): Bitmap? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, videoUri)
            retriever.getFrameAtTime(max(0L, timeMs) * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        } catch (_: Exception) {
            null
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Lossless keyframe-aligned MP4 trim writing into a user-selected SAF output URI.
     */
    fun trimVideoUri(
        context: Context,
        sourceUri: Uri,
        outputUri: Uri,
        startMs: Long,
        endMs: Long
    ): VideoTrimResult {
        require(startMs >= 0L && endMs > startMs) { "Invalid video trim range." }

        val tempFile = File.createTempFile("nice_trim_", ".mp4", context.cacheDir)
        val extractor = MediaExtractor()
        var muxer: MediaMuxer? = null

        try {
            extractor.setDataSource(context, sourceUri, null)
            muxer = MediaMuxer(tempFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            val trackIndexMap = mutableMapOf<Int, Int>()
            var maxBufferSize = 1024 * 1024
            var rotation = 0

            for (i in 0 until extractor.trackCount) {
                val format = extractor.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("video/") || mime.startsWith("audio/")) {
                    extractor.selectTrack(i)
                    val dstIdx = muxer.addTrack(format)
                    trackIndexMap[i] = dstIdx
                    if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                        maxBufferSize = max(maxBufferSize, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE))
                    }
                    if (mime.startsWith("video/") && format.containsKey(MediaFormat.KEY_ROTATION)) {
                        rotation = format.getInteger(MediaFormat.KEY_ROTATION)
                    }
                }
            }

            check(trackIndexMap.isNotEmpty()) { "No video or audio tracks found in selected file." }
            if (rotation != 0) muxer.setOrientationHint(rotation)
            muxer.start()

            val startUs = startMs * 1000L
            val endUs = endMs * 1000L
            extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)

            val buffer = ByteBuffer.allocateDirect(maxBufferSize)
            val info = MediaCodec.BufferInfo()
            var samplesCopied = 0L

            while (true) {
                val sampleSize = extractor.readSampleData(buffer, 0)
                if (sampleSize < 0) break
                val sampleTimeUs = extractor.sampleTime
                if (sampleTimeUs > endUs) break

                val srcTrack = extractor.sampleTrackIndex
                val dstTrack = trackIndexMap[srcTrack]
                if (dstTrack != null && sampleTimeUs >= startUs) {
                    info.offset = 0
                    info.size = sampleSize
                    info.presentationTimeUs = sampleTimeUs - startUs
                    info.flags = extractor.sampleFlags
                    muxer.writeSampleData(dstTrack, buffer, info)
                    samplesCopied += 1L
                }
                extractor.advance()
            }

            muxer.stop()
            muxer.release()
            muxer = null

            val outBytes = tempFile.length()
            context.contentResolver.openOutputStream(outputUri)?.use { out ->
                tempFile.inputStream().use { inp -> inp.copyTo(out, 64 * 1024) }
            } ?: error("Cannot open output URI for writing.")

            return VideoTrimResult(samplesCopied, outBytes, endMs - startMs)
        } finally {
            try {
                muxer?.release()
            } catch (_: Exception) {
            }
            try {
                extractor.release()
            } catch (_: Exception) {
            }
            if (tempFile.exists()) tempFile.delete()
        }
    }
}
`;
}

function generatePdfDocumentHelperKt(pkg: string): string {
  return `package ${pkg}.document

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native Android PDF reader (PdfRenderer) and exporter (PdfDocument).
 * Handles OOM-safe page scaling and writes directly to user-selected SAF URIs.
 */
object PdfDocumentHelper {

    /**
     * Pure JVM-testable helper: scale page dimensions to fit within maxWidthPx preserving aspect ratio.
     */
    fun calculateScaledDimensions(srcWidth: Int, srcHeight: Int, maxWidthPx: Int): Pair<Int, Int> {
        if (srcWidth <= 0 || srcHeight <= 0 || maxWidthPx <= 0) return 1 to 1
        val targetW = maxWidthPx.coerceAtLeast(1)
        val scale = targetW.toFloat() / srcWidth.toFloat()
        val targetH = max(1, (srcHeight * scale).roundToInt())
        return targetW to targetH
    }

    fun getPageCount(context: Context, pdfUri: Uri): Int {
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        return try {
            pfd = context.contentResolver.openFileDescriptor(pdfUri, "r") ?: return 0
            renderer = PdfRenderer(pfd)
            renderer.pageCount
        } finally {
            try {
                renderer?.close()
            } catch (_: Exception) {
            }
            try {
                pfd?.close()
            } catch (_: Exception) {
            }
        }
    }

    fun renderPageBitmap(context: Context, pdfUri: Uri, pageIndex: Int, maxWidthPx: Int = 1280): Bitmap? {
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        var page: PdfRenderer.Page? = null
        return try {
            pfd = context.contentResolver.openFileDescriptor(pdfUri, "r") ?: return null
            renderer = PdfRenderer(pfd)
            if (pageIndex !in 0 until renderer.pageCount) return null
            page = renderer.openPage(pageIndex)
            val (w, h) = calculateScaledDimensions(page.width, page.height, maxWidthPx)
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            Canvas(bitmap).drawColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            bitmap
        } finally {
            try {
                page?.close()
            } catch (_: Exception) {
            }
            try {
                renderer?.close()
            } catch (_: Exception) {
            }
            try {
                pfd?.close()
            } catch (_: Exception) {
            }
        }
    }

    fun exportTextToPdfUri(
        context: Context,
        outputUri: Uri,
        title: String,
        lines: List<String>
    ): Int {
        val doc = PdfDocument()
        try {
            val pageW = 595 // A4 points
            val pageH = 842
            val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.BLACK
                textSize = 18f
                isFakeBoldText = true
            }
            val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.DKGRAY
                textSize = 12f
            }

            val linesPerPage = 38
            val chunks = if (lines.isEmpty()) listOf(emptyList()) else lines.chunked(linesPerPage)
            chunks.forEachIndexed { idx, chunk ->
                val pageInfo = PdfDocument.PageInfo.Builder(pageW, pageH, idx + 1).create()
                val page = doc.startPage(pageInfo)
                val canvas = page.canvas
                canvas.drawColor(Color.WHITE)
                var y = 48f
                if (idx == 0) {
                    canvas.drawText(title.take(80), 40f, y, titlePaint)
                    y += 30f
                }
                for (line in chunk) {
                    canvas.drawText(line.take(96), 40f, y, bodyPaint)
                    y += 18f
                }
                doc.finishPage(page)
            }

            context.contentResolver.openOutputStream(outputUri)?.use { out ->
                doc.writeTo(out)
            } ?: error("Cannot open output URI for PDF export.")
            return chunks.size
        } finally {
            doc.close()
        }
    }

    fun mergeImagesToPdfUri(
        context: Context,
        outputUri: Uri,
        images: List<Bitmap>
    ): Int {
        require(images.isNotEmpty()) { "Provide at least one image to build a PDF." }
        val doc = PdfDocument()
        try {
            images.forEachIndexed { idx, bmp ->
                val pageInfo = PdfDocument.PageInfo.Builder(bmp.width, bmp.height, idx + 1).create()
                val page = doc.startPage(pageInfo)
                page.canvas.drawColor(Color.WHITE)
                page.canvas.drawBitmap(bmp, 0f, 0f, null)
                doc.finishPage(page)
            }
            context.contentResolver.openOutputStream(outputUri)?.use { out ->
                doc.writeTo(out)
            } ?: error("Cannot open output URI for image PDF export.")
            return images.size
        } finally {
            doc.close()
        }
    }
}
`;
}

function generateGameEngineViewKt(pkg: string): string {
  return `package ${pkg}.game

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import kotlin.math.max
import kotlin.random.Random

/**
 * Self-contained 60fps Canvas game loop with touch steering, obstacle spawning,
 * AABB collision detection, live score, pause/resume, and tap-to-restart.
 */
class GameEngineView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : SurfaceView(context, attrs, defStyleAttr), SurfaceHolder.Callback, Runnable {

    companion object {
        /**
         * Pure JVM-testable helper: axis-aligned bounding box collision detection.
         */
        fun checkAabbOverlap(
            ax: Float, ay: Float, aw: Float, ah: Float,
            bx: Float, by: Float, bw: Float, bh: Float
        ): Boolean {
            return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by
        }
    }

    private data class Obstacle(var x: Float, var y: Float, val w: Float, val h: Float, val speed: Float)

    @Volatile
    private var running = false
    @Volatile
    private var paused = false
    private var gameThread: Thread? = null

    private var playerX = 0f
    private var playerSize = 72f
    private val obstacles = mutableListOf<Obstacle>()
    private var spawnTimer = 0f
    private var score = 0
    private var highScore = 0
    private var gameOver = false

    var onScoreChanged: ((Int, Int) -> Unit)? = null

    private val bgPaint = Paint().apply { color = Color.parseColor("#0F172A") }
    private val playerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#14B8A6") }
    private val obstaclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#F43F5E") }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 42f
        isFakeBoldText = true
    }

    init {
        holder.addCallback(this)
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if (playerX <= 0f && width > 0) {
            playerX = width / 2f - playerSize / 2f
        }
        resumeLoop()
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        playerX = playerX.coerceIn(0f, max(0f, width - playerSize))
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        pauseLoop()
    }

    fun resumeLoop() {
        if (running) return
        running = true
        paused = false
        gameThread = Thread(this, "GameEngineLoop").also { it.start() }
    }

    fun pauseLoop() {
        running = false
        try {
            gameThread?.join(500L)
        } catch (_: InterruptedException) {
        }
        gameThread = null
    }

    fun setPaused(shouldPause: Boolean) {
        paused = shouldPause
    }

    fun resetGame() {
        synchronized(obstacles) {
            obstacles.clear()
        }
        score = 0
        spawnTimer = 0f
        gameOver = false
        playerX = max(0f, width / 2f - playerSize / 2f)
        onScoreChanged?.invoke(score, highScore)
    }

    override fun run() {
        var lastTimeNs = System.nanoTime()
        while (running) {
            val now = System.nanoTime()
            val dt = ((now - lastTimeNs) / 1_000_000_000f).coerceIn(0.001f, 0.05f)
            lastTimeNs = now

            if (!paused && !gameOver && width > 0 && height > 0) {
                update(dt)
            }
            renderFrame()

            try {
                Thread.sleep(16L)
            } catch (_: InterruptedException) {
                break
            }
        }
    }

    private fun update(dt: Float) {
        val w = width.toFloat()
        val h = height.toFloat()
        val playerY = h - playerSize * 2f

        spawnTimer += dt
        if (spawnTimer >= 0.75f) {
            spawnTimer = 0f
            val ow = 56f + Random.nextFloat() * 48f
            val ox = Random.nextFloat() * max(1f, w - ow)
            val speed = 260f + score * 6f
            synchronized(obstacles) {
                obstacles.add(Obstacle(ox, -ow, ow, 48f, speed))
            }
        }

        synchronized(obstacles) {
            val it = obstacles.iterator()
            while (it.hasNext()) {
                val o = it.next()
                o.y += o.speed * dt
                if (checkAabbOverlap(playerX, playerY, playerSize, playerSize, o.x, o.y, o.w, o.h)) {
                    gameOver = true
                    if (score > highScore) highScore = score
                    post { onScoreChanged?.invoke(score, highScore) }
                    break
                }
                if (o.y > h) {
                    it.remove()
                    score += 1
                    if (score > highScore) highScore = score
                    val s = score
                    val hs = highScore
                    post { onScoreChanged?.invoke(s, hs) }
                }
            }
        }
    }

    private fun renderFrame() {
        val canvas: Canvas = holder.lockCanvas() ?: return
        try {
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), bgPaint)
            val playerY = height - playerSize * 2f
            canvas.drawRoundRect(playerX, playerY, playerX + playerSize, playerY + playerSize, 16f, 16f, playerPaint)

            synchronized(obstacles) {
                for (o in obstacles) {
                    canvas.drawRoundRect(o.x, o.y, o.x + o.w, o.y + o.h, 12f, 12f, obstaclePaint)
                }
            }

            canvas.drawText("Score: $score  Best: $highScore", 32f, 64f, textPaint)
            if (gameOver) {
                canvas.drawText("Game Over — Tap to Restart", 32f, height / 2f, textPaint)
            }
        } finally {
            holder.unlockCanvasAndPost(canvas)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (gameOver) {
                    resetGame()
                    return true
                }
                playerX = (event.x - playerSize / 2f).coerceIn(0f, max(0f, width - playerSize))
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                playerX = (event.x - playerSize / 2f).coerceIn(0f, max(0f, width - playerSize))
                return true
            }
            MotionEvent.ACTION_UP -> {
                performClick()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }
}
`;
}

function generateImageEditorHelperKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import kotlin.math.max
import kotlin.math.min

/**
 * Native Bitmap image editor supporting OOM-safe decoding, crop, rotate,
 * ColorMatrix filters (grayscale, sepia, brightness), and SAF export.
 */
object ImageEditorHelper {

    /**
     * Pure JVM-testable helper: compute power-of-two inSampleSize to avoid OutOfMemoryError.
     */
    fun computeSampleSize(srcWidth: Int, srcHeight: Int, maxDimPx: Int): Int {
        if (srcWidth <= 0 || srcHeight <= 0 || maxDimPx <= 0) return 1
        var sample = 1
        val largest = max(srcWidth, srcHeight)
        while ((largest / sample) > maxDimPx) {
            sample *= 2
        }
        return sample
    }

    fun decodeSampledBitmap(context: Context, imageUri: Uri, maxDimPx: Int = 2048): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(imageUri)?.use { inp ->
            BitmapFactory.decodeStream(inp, null, bounds)
        }
        val opts = BitmapFactory.Options().apply {
            inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx)
        }
        return context.contentResolver.openInputStream(imageUri)?.use { inp ->
            BitmapFactory.decodeStream(inp, null, opts)
        }
    }

    fun rotateBitmap(source: Bitmap, degrees: Float): Bitmap {
        val matrix = Matrix().apply { postRotate(degrees) }
        return Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
    }

    fun cropBitmap(source: Bitmap, left: Int, top: Int, width: Int, height: Int): Bitmap {
        val safeLeft = left.coerceIn(0, max(0, source.width - 1))
        val safeTop = top.coerceIn(0, max(0, source.height - 1))
        val safeW = min(width.coerceAtLeast(1), source.width - safeLeft)
        val safeH = min(height.coerceAtLeast(1), source.height - safeTop)
        return Bitmap.createBitmap(source, safeLeft, safeTop, safeW, safeH)
    }

    fun applyFilter(source: Bitmap, mode: String): Bitmap {
        val out = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val cm = ColorMatrix()
        when (mode.lowercase()) {
            "grayscale" -> cm.setSaturation(0f)
            "sepia" -> {
                cm.setSaturation(0f)
                val sepia = ColorMatrix()
                sepia.setScale(1f, 0.92f, 0.72f, 1f)
                cm.postConcat(sepia)
            }
            "bright" -> cm.set(
                floatArrayOf(
                    1.15f, 0f, 0f, 0f, 18f,
                    0f, 1.15f, 0f, 0f, 18f,
                    0f, 0f, 1.15f, 0f, 18f,
                    0f, 0f, 0f, 1f, 0f
                )
            )
            else -> cm.reset()
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { colorFilter = ColorMatrixColorFilter(cm) }
        canvas.drawBitmap(source, 0f, 0f, paint)
        return out
    }

    fun saveBitmapToUri(
        context: Context,
        bitmap: Bitmap,
        outputUri: Uri,
        format: Bitmap.CompressFormat = Bitmap.CompressFormat.JPEG,
        quality: Int = 92
    ): Boolean {
        val safeQuality = quality.coerceIn(10, 100)
        return context.contentResolver.openOutputStream(outputUri)?.use { out ->
            bitmap.compress(format, safeQuality, out)
        } ?: false
    }
}
`;
}

export function generateDomainEngineFiles(project: AndroidProject, pkgPath: string): GeneratedFile[] {
  if (project.language !== 'kotlin') return [];
  const engineIds = detectRequiredDomainEngines(project);
  const pkg = project.packageName;
  const out: GeneratedFile[] = [];

  for (const id of engineIds) {
    if (id === 'waveform') {
      out.push({
        path: `app/src/main/java/${pkgPath}/media/WaveformView.kt`,
        language: 'kotlin',
        content: generateWaveformViewKt(pkg),
      });
    } else if (id === 'video-processor') {
      out.push({
        path: `app/src/main/java/${pkgPath}/media/VideoProcessorHelper.kt`,
        language: 'kotlin',
        content: generateVideoProcessorHelperKt(pkg),
      });
    } else if (id === 'pdf-engine') {
      out.push({
        path: `app/src/main/java/${pkgPath}/document/PdfDocumentHelper.kt`,
        language: 'kotlin',
        content: generatePdfDocumentHelperKt(pkg),
      });
    } else if (id === 'game-engine') {
      out.push({
        path: `app/src/main/java/${pkgPath}/game/GameEngineView.kt`,
        language: 'kotlin',
        content: generateGameEngineViewKt(pkg),
      });
    } else if (id === 'image-editor') {
      out.push({
        path: `app/src/main/java/${pkgPath}/media/ImageEditorHelper.kt`,
        language: 'kotlin',
        content: generateImageEditorHelperKt(pkg),
      });
    }
  }
  return out;
}

export function getDomainEngineJUnitImports(project: AndroidProject): string[] {
  if (project.language !== 'kotlin') return [];
  const pkg = project.packageName;
  const ids = detectRequiredDomainEngines(project);
  const imports: string[] = [];
  if (ids.includes('waveform')) imports.push(`import ${pkg}.media.WaveformExtractor`);
  if (ids.includes('video-processor')) imports.push(`import ${pkg}.media.VideoProcessorHelper`);
  if (ids.includes('pdf-engine')) imports.push(`import ${pkg}.document.PdfDocumentHelper`);
  if (ids.includes('game-engine')) imports.push(`import ${pkg}.game.GameEngineView`);
  if (ids.includes('image-editor')) imports.push(`import ${pkg}.media.ImageEditorHelper`);
  return imports;
}

export function getDomainEngineJUnitTests(project: AndroidProject): string {
  if (project.language !== 'kotlin') return '';
  const ids = detectRequiredDomainEngines(project);
  const blocks: string[] = [];

  if (ids.includes('waveform')) {
    blocks.push(`
    @Test
    fun waveformRmsNormalizationWorks() {
        val pcm = shortArrayOf(0, 16384, -16384, 32767, 0, -32767, 0, 8192)
        val peaks = WaveformExtractor.computeRmsPeaks(pcm, 4)
        assertEquals(4, peaks.size)
        assertTrue(peaks.all { it in 0f..1f })
        assertTrue(peaks.maxOrNull() ?: 0f >= 0.99f)
    }`);
  }
  if (ids.includes('video-processor')) {
    blocks.push(`
    @Test
    fun videoTrimRangeValidationWorks() {
        assertTrue(VideoProcessorHelper.isValidVideoTrimRange(1000L, 5000L, 10000L))
        assertFalse(VideoProcessorHelper.isValidVideoTrimRange(5000L, 5000L, 10000L))
        assertFalse(VideoProcessorHelper.isValidVideoTrimRange(0L, 12000L, 10000L))
    }`);
  }
  if (ids.includes('pdf-engine')) {
    blocks.push(`
    @Test
    fun pdfPageScalingPreservesAspectRatio() {
        val (w, h) = PdfDocumentHelper.calculateScaledDimensions(600, 800, 1200)
        assertEquals(1200, w)
        assertEquals(1600, h)
    }`);
  }
  if (ids.includes('game-engine')) {
    blocks.push(`
    @Test
    fun gameAabbCollisionDetectsOverlap() {
        assertTrue(GameEngineView.checkAabbOverlap(0f, 0f, 50f, 50f, 25f, 25f, 50f, 50f))
        assertFalse(GameEngineView.checkAabbOverlap(0f, 0f, 20f, 20f, 30f, 30f, 20f, 20f))
    }`);
  }
  if (ids.includes('image-editor')) {
    blocks.push(`
    @Test
    fun imageEditorSampleSizePreventsOom() {
        assertEquals(1, ImageEditorHelper.computeSampleSize(800, 600, 1024))
        assertEquals(4, ImageEditorHelper.computeSampleSize(4000, 3000, 1024))
    }`);
  }
  return blocks.join('\n');
}
