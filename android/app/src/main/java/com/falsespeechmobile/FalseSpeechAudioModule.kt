package com.falsespeechmobile

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.min
import kotlin.math.sqrt

class FalseSpeechAudioModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  data class PendingBannerStart(
    val mode: String,
    val resultCode: Int,
    val resultData: Intent?
  )

  companion object {
    private const val SAMPLE_RATE = 16000
    private const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
    private const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
    private const val BYTES_PER_SAMPLE = 2
    private const val SILENT_VOLUME_THRESHOLD = 2.0
    private const val REQ_MEDIA_PROJECTION = 7861
    private const val REQ_PICK_AUDIO = 7862

    @Volatile
    var activeInstance: FalseSpeechAudioModule? = null

    @Volatile
    private var pendingBannerStart: PendingBannerStart? = null

    fun forceStopActiveRecorder(context: Context) {
      activeInstance?.stopRecordingInternal(sendStopService = false)
      FalseSpeechListeningService.stopListeningSafely(context, dismissNotification = false)
    }

    fun deliverQuickCaptureResult(mode: String, resultCode: Int, resultData: Intent?) {
      activeInstance?.handleQuickCaptureResult(mode, resultCode, resultData)
    }

    fun deliverQuickCaptureCancelled(reason: String) {
      activeInstance?.handleQuickCaptureCancelled(reason)
    }

    fun deliverBannerQuickStart(context: Context, mode: String, resultCode: Int, resultData: Intent?) {
      val inst = activeInstance
      if (inst != null && inst.reactContext.hasActiveReactInstance()) {
        inst.beginCaptureFromBanner(mode, resultCode, resultData)
      } else {
        // Store until JS ReactContext finishes cold-booting and calls consumePendingBannerStart()
        pendingBannerStart = PendingBannerStart(mode, resultCode, resultData)
      }
    }
  }

  private val isRecording = AtomicBoolean(false)
  private val chunkSeconds = AtomicInteger(10)
  private var recordThread: Thread? = null
  private var audioRecord: AudioRecord? = null
  private var pendingProjectionPromise: Promise? = null
  private var pendingProjectionChunkSeconds: Int = 10
  private var pendingQuickCapturePromise: Promise? = null
  private var pendingQuickCaptureChunkSeconds: Int = 10
  private var pendingPickAudioPromise: Promise? = null

  private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?
    ) {
      if (requestCode == REQ_PICK_AUDIO) {
        val promise = pendingPickAudioPromise
        pendingPickAudioPromise = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
          promise?.reject("PICK_CANCELLED", "Audio selection cancelled.")
          return
        }
        try {
          var displayName = "recording.wav"
          var fileSize = 0L
          reactContext.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
              val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
              val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
              if (nameIdx >= 0) displayName = cursor.getString(nameIdx) ?: displayName
              if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) fileSize = cursor.getLong(sizeIdx)
            }
          }
          val res = Arguments.createMap().apply {
            putString("uri", uri.toString())
            putString("name", displayName)
            putDouble("size", fileSize.toDouble())
          }
          promise?.resolve(res)
        } catch (e: Exception) {
          promise?.reject("PICK_ERROR", e.message ?: "Could not read selected file.")
        }
        return
      }

      if (requestCode != REQ_MEDIA_PROJECTION) return
      val promise = pendingProjectionPromise
      pendingProjectionPromise = null

      if (resultCode != Activity.RESULT_OK || data == null) {
        promise?.reject("PROJECTION_DENIED", "System audio capture permission was denied.")
        return
      }

      launchProjectionService(resultCode, data, pendingProjectionChunkSeconds, promise, null)
    }
  }

  init {
    activeInstance = this
    reactContext.addActivityEventListener(activityEventListener)
    FalseSpeechListeningService.onNotificationCommand = { command ->
      emitNotificationCommand(command)
    }
  }

  override fun invalidate() {
    if (activeInstance === this) {
      activeInstance = null
    }
    super.invalidate()
  }

  override fun getName(): String = "FalseSpeechAudio"

  private fun emitNotificationCommand(command: String) {
    try {
      if (!reactContext.hasActiveReactInstance()) return
      val params = Arguments.createMap().apply {
        putString("action", command)
      }
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("FalseSpeechNotificationAction", params)
    } catch (_: Exception) {}
  }

  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

  @ReactMethod
  fun getNativeState(promise: Promise) {
    val map = Arguments.createMap().apply {
      putBoolean("isRecording", isRecording.get())
      putBoolean("isServiceListening", FalseSpeechListeningService.isCurrentlyListening)
      putInt("chunkSeconds", FalseSpeechListeningService.lastChunkSeconds)
      putString("captureMode", FalseSpeechListeningService.lastCaptureMode)
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun consumePendingBannerStart(promise: Promise) {
    val pending = pendingBannerStart
    pendingBannerStart = null
    if (pending == null) {
      promise.resolve(null)
      return
    }
    val sec = FalseSpeechListeningService.lastChunkSeconds.coerceIn(1, 15)
    stopRecordingInternal(sendStopService = false)
    chunkSeconds.set(sec)
    if (pending.mode == "system" && pending.resultData != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      launchProjectionService(pending.resultCode, pending.resultData, sec, null) { ok ->
        if (ok) {
          val res = Arguments.createMap().apply { putString("mode", "system") }
          promise.resolve(res)
        } else {
          promise.resolve(null)
        }
      }
    } else {
      startMicLoop(sec, null)
      val res = Arguments.createMap().apply { putString("mode", "mic") }
      promise.resolve(res)
    }
  }

  @ReactMethod
  fun setChunkSeconds(seconds: Int) {
    val clamped = seconds.coerceIn(1, 15)
    chunkSeconds.set(clamped)
    FalseSpeechListeningService.lastChunkSeconds = clamped
    if (!isRecording.get() && FalseSpeechListeningService.hasPostedBanner) {
      FalseSpeechListeningService.postPausedBanner(reactContext)
    }
  }

  @ReactMethod
  fun updateNotification(title: String, body: String, chunkSec: Int) {
    val clamped = chunkSec.coerceIn(1, 15)
    FalseSpeechListeningService.lastChunkSeconds = clamped
    if (!isRecording.get() && !FalseSpeechListeningService.isCurrentlyListening) return
    FalseSpeechListeningService.updateActiveBanner(reactContext, title, body, clamped)
  }

  @ReactMethod
  fun dismissNotification() {
    FalseSpeechListeningService.stopListeningSafely(reactContext, dismissNotification = true)
  }

  @ReactMethod
  fun showAiAlertBanner(title: String, body: String) {
    FalseSpeechListeningService.showAiAlertDirect(reactContext, title, body)
  }

  /**
   * Launches the transparent QuickCaptureActivity right over the user's Home Screen
   * to pick Internal (System) vs External (Microphone) without opening MainActivity.
   */
  @ReactMethod
  fun startQuickCapture(seconds: Int, defaultMode: String, promise: Promise) {
    stopRecordingInternal(sendStopService = false)
    val clamped = seconds.coerceIn(1, 15)
    chunkSeconds.set(clamped)
    FalseSpeechListeningService.lastChunkSeconds = clamped

    pendingQuickCapturePromise?.reject("SUPERSEDED", "Replaced by a newer quick capture request.")
    pendingQuickCapturePromise = promise
    pendingQuickCaptureChunkSeconds = clamped

    val intent = Intent(reactContext, QuickCaptureActivity::class.java).apply {
      action = QuickCaptureActivity.ACTION_QUICK_PICK
      putExtra(QuickCaptureActivity.EXTRA_FROM_JS, true)
      putExtra(QuickCaptureActivity.EXTRA_DEFAULT_MODE, defaultMode)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    try {
      reactContext.startActivity(intent)
    } catch (e: Exception) {
      pendingQuickCapturePromise = null
      promise.reject("QUICK_CAPTURE_ERROR", e.message ?: "Could not open audio source picker.")
    }
  }

  private fun handleQuickCaptureCancelled(reason: String) {
    val promise = pendingQuickCapturePromise
    pendingQuickCapturePromise = null
    promise?.reject("CANCELLED", reason)
  }

  private fun handleQuickCaptureResult(mode: String, resultCode: Int, resultData: Intent?) {
    val promise = pendingQuickCapturePromise
    pendingQuickCapturePromise = null
    val sec = pendingQuickCaptureChunkSeconds

    if (mode == "system" && resultData != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      launchProjectionService(resultCode, resultData, sec, null) { ok ->
        if (ok) {
          val map = Arguments.createMap().apply { putString("mode", "system") }
          promise?.resolve(map)
        } else {
          promise?.reject("PROJECTION_ERROR", "Could not start system audio capture.")
        }
      }
    } else {
      val started = startMicLoopInternal(sec)
      if (started) {
        val map = Arguments.createMap().apply { putString("mode", "mic") }
        promise?.resolve(map)
      } else {
        promise?.reject("AUDIO_INIT_ERROR", "Could not start microphone capture.")
      }
    }
  }

  private fun beginCaptureFromBanner(mode: String, resultCode: Int, resultData: Intent?) {
    val sec = FalseSpeechListeningService.lastChunkSeconds.coerceIn(1, 15)
    stopRecordingInternal(sendStopService = false)
    chunkSeconds.set(sec)

    if (mode == "system" && resultData != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      launchProjectionService(resultCode, resultData, sec, null) { ok ->
        if (ok) {
          emitNotificationCommand("banner_started:system")
        }
      }
    } else {
      if (startMicLoopInternal(sec)) {
        emitNotificationCommand("banner_started:mic")
      }
    }
  }

  @ReactMethod
  fun startRecording(seconds: Int, mode: String, promise: Promise) {
    val perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("PERMISSION_DENIED", "RECORD_AUDIO permission not granted")
      return
    }

    stopRecordingInternal(sendStopService = false)
    val clamped = seconds.coerceIn(1, 15)
    chunkSeconds.set(clamped)
    FalseSpeechListeningService.lastChunkSeconds = clamped

    if (mode == "system" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val activity = reactContext.currentActivity
      if (activity == null) {
        // No visible activity: open transparent QuickCaptureActivity instead of silently falling back
        startQuickCapture(clamped, "system", promise)
        return
      }
      pendingProjectionPromise = promise
      pendingProjectionChunkSeconds = clamped
      val mgr =
        reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      activity.runOnUiThread {
        try {
          activity.startActivityForResult(mgr.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION)
        } catch (e: Exception) {
          pendingProjectionPromise = null
          promise.reject("PROJECTION_ERROR", e.message ?: "Could not open system audio permission dialog.")
        }
      }
      return
    }

    startMicLoop(clamped, promise)
  }

  @ReactMethod
  fun stopRecording(promise: Promise) {
    stopRecordingInternal(sendStopService = true)
    promise.resolve(true)
  }

  @ReactMethod
  fun pickAudioFile(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Cannot open file picker without an active screen.")
      return
    }
    pendingPickAudioPromise = promise
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = "*/*"
      putExtra(
        Intent.EXTRA_MIME_TYPES,
        arrayOf("audio/*", "video/mp4", "video/webm")
      )
    }
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(intent, REQ_PICK_AUDIO)
      } catch (e: Exception) {
        pendingPickAudioPromise = null
        promise.reject("PICK_ERROR", e.message ?: "Could not open audio file picker.")
      }
    }
  }

  @ReactMethod
  fun cleanupRecordedChunks() {
    try {
      val dir = File(reactContext.cacheDir, "recorded_chunks")
      if (dir.exists()) {
        dir.listFiles()?.forEach { it.delete() }
      }
    } catch (_: Exception) {}
  }

  @ReactMethod
  fun decodeAndChunkAudio(uriString: String, seconds: Int, promise: Promise) {
    val clampedSec = seconds.coerceIn(1, 15)
    Thread {
      var extractor: MediaExtractor? = null
      var codec: MediaCodec? = null
      try {
        val uri = Uri.parse(uriString)
        extractor = MediaExtractor()
        extractor.setDataSource(reactContext, uri, null)

        var audioTrackIndex = -1
        var inputFormat: MediaFormat? = null
        for (i in 0 until extractor.trackCount) {
          val fmt = extractor.getTrackFormat(i)
          val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
          if (mime.startsWith("audio/")) {
            audioTrackIndex = i
            inputFormat = fmt
            break
          }
        }
        if (audioTrackIndex < 0 || inputFormat == null) {
          promise.reject("NO_AUDIO_TRACK", "No audio track found in the selected file.")
          return@Thread
        }

        extractor.selectTrack(audioTrackIndex)
        val mime = inputFormat.getString(MediaFormat.KEY_MIME)!!
        var inSr = inputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        var inCh = inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)

        codec = MediaCodec.createDecoderByType(mime)
        codec.configure(inputFormat, null, null, 0)
        codec.start()

        val monoSamples = ByteArrayOutputStream()
        val bufferInfo = MediaCodec.BufferInfo()
        var sawInputEOS = false
        var sawOutputEOS = false

        while (!sawOutputEOS) {
          if (!sawInputEOS) {
            val inIdx = codec.dequeueInputBuffer(10_000)
            if (inIdx >= 0) {
              val inBuf = codec.getInputBuffer(inIdx)!!
              val sampleSize = extractor.readSampleData(inBuf, 0)
              if (sampleSize < 0) {
                codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                sawInputEOS = true
              } else {
                val pts = extractor.sampleTime
                codec.queueInputBuffer(inIdx, 0, sampleSize, pts, 0)
                extractor.advance()
              }
            }
          }

          val outIdx = codec.dequeueOutputBuffer(bufferInfo, 10_000)
          if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            val outFmt = codec.outputFormat
            if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
              inSr = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            }
            if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
              inCh = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            }
          } else if (outIdx >= 0) {
            val outBuf = codec.getOutputBuffer(outIdx)
            if (outBuf != null && bufferInfo.size > 0) {
              outBuf.position(bufferInfo.offset)
              outBuf.limit(bufferInfo.offset + bufferInfo.size)
              val raw = ByteArray(bufferInfo.size)
              outBuf.get(raw)

              val shortCount = raw.size / 2
              val frameCount = shortCount / maxOf(1, inCh)
              val bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)
              val monoBuf = ByteBuffer.allocate(frameCount * 2).order(ByteOrder.LITTLE_ENDIAN)
              for (f in 0 until frameCount) {
                var sum = 0
                for (c in 0 until inCh) {
                  sum += bb.short.toInt()
                }
                monoBuf.putShort((sum / maxOf(1, inCh)).coerceIn(-32768, 32767).toShort())
              }
              monoSamples.write(monoBuf.array())
            }
            codec.releaseOutputBuffer(outIdx, false)
            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
              sawOutputEOS = true
            }
          }
        }

        val rawMono = monoSamples.toByteArray()
        val inSamples = rawMono.size / 2
        if (inSamples < (inSr * 0.5).toInt()) {
          promise.reject("AUDIO_TOO_SHORT", "Audio file is too short to analyze.")
          return@Thread
        }

        // Resample to 16 kHz mono 16-bit PCM
        val inShorts = ShortArray(inSamples)
        ByteBuffer.wrap(rawMono).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(inShorts)

        val outSamples = if (inSr == SAMPLE_RATE) {
          inShorts
        } else {
          val outLen = maxOf(1, ((inSamples.toLong() * SAMPLE_RATE) / inSr).toInt())
          val resampled = ShortArray(outLen)
          val ratio = inSr.toDouble() / SAMPLE_RATE.toDouble()
          for (i in 0 until outLen) {
            val srcPos = i * ratio
            val idx = srcPos.toInt()
            val frac = srcPos - idx
            val s0 = inShorts[min(idx, inSamples - 1)].toDouble()
            val s1 = inShorts[min(idx + 1, inSamples - 1)].toDouble()
            resampled[i] = (s0 + (s1 - s0) * frac).toInt().coerceIn(-32768, 32767).toShort()
          }
          resampled
        }

        val outDir = File(reactContext.cacheDir, "recorded_chunks")
        if (!outDir.exists()) outDir.mkdirs()
        outDir.listFiles()?.forEach { it.delete() }

        val chunkSamples = clampedSec * SAMPLE_RATE
        val minTail = (0.5 * SAMPLE_RATE).toInt()
        val chunksArray = Arguments.createArray()
        var pos = 0
        var idx = 1

        while (pos < outSamples.size) {
          var end = min(outSamples.size, pos + chunkSamples)
          if (outSamples.size - end in 1 until minTail) {
            end = outSamples.size
          }
          val sliceLen = end - pos
          val pcmBytes = ByteArray(sliceLen * 2)
          val bb = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN)
          for (i in pos until end) {
            bb.putShort(outSamples[i])
          }
          val wavBytes = wrapPcmAsWav(pcmBytes)
          val outFile = File(outDir, "chunk_$idx.wav")
          FileOutputStream(outFile).use { it.write(wavBytes) }

          val chunkMap = Arguments.createMap().apply {
            putString("path", outFile.absolutePath)
            putInt("index", idx)
            putDouble("startS", pos.toDouble() / SAMPLE_RATE)
            putDouble("endS", end.toDouble() / SAMPLE_RATE)
          }
          chunksArray.pushMap(chunkMap)
          pos = end
          idx += 1
        }

        val result = Arguments.createMap().apply {
          putDouble("durationSeconds", outSamples.size.toDouble() / SAMPLE_RATE)
          putArray("chunks", chunksArray)
        }
        promise.resolve(result)
      } catch (e: Exception) {
        promise.reject("DECODE_ERROR", e.message ?: "Failed to decode audio file.")
      } finally {
        try { codec?.stop() } catch (_: Exception) {}
        try { codec?.release() } catch (_: Exception) {}
        try { extractor?.release() } catch (_: Exception) {}
      }
    }.apply {
      name = "FalseSpeechRecordedDecoder"
      start()
    }
  }

  private fun launchProjectionService(
    resultCode: Int,
    resultData: Intent,
    seconds: Int,
    promise: Promise?,
    onDone: ((Boolean) -> Unit)?
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise?.reject("UNSUPPORTED_OS", "System audio capture requires Android 10 or higher.")
      onDone?.invoke(false)
      return
    }

    FalseSpeechListeningService.onProjectionReady = { projection ->
      if (projection == null) {
        promise?.reject("PROJECTION_ERROR", "Could not obtain MediaProjection session.")
        onDone?.invoke(false)
      } else {
        val ok = startSystemAudioLoop(projection, seconds, promise)
        onDone?.invoke(ok)
      }
    }

    val serviceIntent = Intent(reactContext, FalseSpeechListeningService::class.java).apply {
      action = FalseSpeechListeningService.ACTION_START_PROJECTION
      putExtra(FalseSpeechListeningService.EXTRA_RESULT_CODE, resultCode)
      putExtra(FalseSpeechListeningService.EXTRA_RESULT_DATA, resultData)
      putExtra(FalseSpeechListeningService.EXTRA_TITLE, "False Speech • System Audio")
      putExtra(
        FalseSpeechListeningService.EXTRA_BODY,
        "Capturing playback audio in ${seconds}s chunks..."
      )
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.startForegroundService(serviceIntent)
      } else {
        reactContext.startService(serviceIntent)
      }
    } catch (e: Exception) {
      FalseSpeechListeningService.onProjectionReady = null
      promise?.reject("SERVICE_ERROR", e.message ?: "Could not start foreground service.")
      onDone?.invoke(false)
    }
  }

  private fun startSystemAudioLoop(
    projection: MediaProjection,
    seconds: Int,
    promise: Promise?
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise?.reject("UNSUPPORTED_OS", "Android 10+ required")
      return false
    }

    try {
      projection.registerCallback(
        object : MediaProjection.Callback() {
          override fun onStop() {
            val wasActive = isRecording.get()
            stopRecordingInternal(sendStopService = true)
            if (wasActive) {
              // Keep JS Dashboard & Home Screen Widget 100% synced if Android revokes projection
              emitNotificationCommand("stop")
            }
          }
        },
        Handler(Looper.getMainLooper())
      )

      val config = AudioPlaybackCaptureConfiguration.Builder(projection)
        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
        .addMatchingUsage(AudioAttributes.USAGE_GAME)
        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
        .build()

      val audioFormat = AudioFormat.Builder()
        .setEncoding(AUDIO_FORMAT)
        .setSampleRate(SAMPLE_RATE)
        .setChannelMask(CHANNEL_CONFIG)
        .build()

      val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
      val bufferSize = maxOf(minBuf * 2, SAMPLE_RATE / 5 * BYTES_PER_SAMPLE)

      val recorder = AudioRecord.Builder()
        .setAudioFormat(audioFormat)
        .setBufferSizeInBytes(bufferSize)
        .setAudioPlaybackCaptureConfig(config)
        .build()

      if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        recorder.release()
        promise?.reject("AUDIO_INIT_ERROR", "System AudioRecord failed to initialize")
        return false
      }

      launchCaptureThread(recorder, seconds)
      promise?.resolve(true)
      return true
    } catch (e: SecurityException) {
      promise?.reject("PERMISSION_DENIED", e.message)
      return false
    } catch (e: Exception) {
      promise?.reject("AUDIO_INIT_ERROR", e.message ?: "Failed to start system audio capture")
      return false
    }
  }

  private fun startMicLoopInternal(seconds: Int): Boolean {
    val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
    if (minBuf == AudioRecord.ERROR || minBuf == AudioRecord.ERROR_BAD_VALUE) {
      return false
    }
    val bufferSize = maxOf(minBuf * 2, SAMPLE_RATE / 5 * BYTES_PER_SAMPLE)
    val recorder = try {
      AudioRecord(
        MediaRecorder.AudioSource.MIC,
        SAMPLE_RATE,
        CHANNEL_CONFIG,
        AUDIO_FORMAT,
        bufferSize
      )
    } catch (_: Exception) {
      return false
    }

    if (recorder.state != AudioRecord.STATE_INITIALIZED) {
      recorder.release()
      return false
    }

    val serviceIntent = Intent(reactContext, FalseSpeechListeningService::class.java).apply {
      action = FalseSpeechListeningService.ACTION_START_MIC
      putExtra(FalseSpeechListeningService.EXTRA_TITLE, "False Speech • Microphone")
      putExtra(
        FalseSpeechListeningService.EXTRA_BODY,
        "Capturing microphone audio in ${seconds}s chunks..."
      )
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.startForegroundService(serviceIntent)
      } else {
        reactContext.startService(serviceIntent)
      }
    } catch (_: Exception) {}

    launchCaptureThread(recorder, seconds)
    return true
  }

  private fun startMicLoop(seconds: Int, promise: Promise?) {
    if (startMicLoopInternal(seconds)) {
      promise?.resolve(true)
    } else {
      promise?.reject("AUDIO_INIT_ERROR", "AudioRecord failed to initialize")
    }
  }

  private fun launchCaptureThread(recorder: AudioRecord, seconds: Int) {
    audioRecord = recorder
    chunkSeconds.set(seconds.coerceIn(1, 15))
    isRecording.set(true)
    recorder.startRecording()

    recordThread = Thread {
      val readShorts = ShortArray(1024) // ~64ms at 16 kHz
      val pcmStream = ByteArrayOutputStream()
      var peakVolume = 0.0
      var consecutiveReadErrors = 0
      var lastVolumeEmitAt = 0L

      try {
        while (isRecording.get()) {
          val read = recorder.read(readShorts, 0, readShorts.size)
          if (read <= 0) {
            if (
              read == AudioRecord.ERROR_DEAD_OBJECT ||
              read == AudioRecord.ERROR_INVALID_OPERATION
            ) {
              break
            }
            consecutiveReadErrors += 1
            if (consecutiveReadErrors > 10) {
              break
            }
            try {
              Thread.sleep(30)
            } catch (_: InterruptedException) {
              break
            }
            continue
          }
          consecutiveReadErrors = 0

          var sumSq = 0.0
          for (i in 0 until read) {
            val s = readShorts[i].toDouble()
            sumSq += s * s
          }
          val rms = sqrt(sumSq / read)
          val volume = min(100.0, (rms / 1200.0) * 100.0)
          if (volume > peakVolume) peakVolume = volume

          val nowMs = System.currentTimeMillis()
          if (nowMs - lastVolumeEmitAt >= 90L) {
            lastVolumeEmitAt = nowMs
            emitVolume(volume)
          }

          val byteBuf = ByteBuffer.allocate(read * 2).order(ByteOrder.LITTLE_ENDIAN)
          for (i in 0 until read) {
            byteBuf.putShort(readShorts[i])
          }
          pcmStream.write(byteBuf.array())

          val targetBytes = chunkSeconds.get() * SAMPLE_RATE * BYTES_PER_SAMPLE
          if (pcmStream.size() >= targetBytes) {
            val pcmBytes = pcmStream.toByteArray()
            pcmStream.reset()

            val chunkPeak = peakVolume
            peakVolume = 0.0

            val isSilent = chunkPeak < SILENT_VOLUME_THRESHOLD
            val wavBytes = wrapPcmAsWav(pcmBytes)
            val base64Wav = Base64.encodeToString(wavBytes, Base64.NO_WRAP)

            emitChunk(base64Wav, isSilent, chunkPeak)
          }
        }
      } catch (_: Exception) {
        // Thread stopped
      } finally {
        // If loop exited unexpectedly (e.g., audio hardware / focus lost on call), sync stop cleanly
        if (isRecording.getAndSet(false)) {
          try {
            audioRecord?.stop()
          } catch (_: Exception) {}
          try {
            audioRecord?.release()
          } catch (_: Exception) {}
          audioRecord = null
          FalseSpeechListeningService.stopListeningSafely(reactContext, dismissNotification = false)
          emitNotificationCommand("stop")
        }
      }
    }.apply {
      name = "FalseSpeechAudioRecorder"
      start()
    }
  }

  fun stopRecordingInternal(sendStopService: Boolean = true) {
    isRecording.set(false)
    try {
      audioRecord?.stop()
    } catch (_: Exception) {}
    try {
      audioRecord?.release()
    } catch (_: Exception) {}
    audioRecord = null

    try {
      recordThread?.join(300)
    } catch (_: Exception) {}
    recordThread = null

    if (sendStopService) {
      FalseSpeechListeningService.stopListeningSafely(reactContext, dismissNotification = false)
    } else {
      // Still release any stale MediaProjection handle before a fresh capture starts
      try {
        FalseSpeechListeningService.activeProjection?.stop()
      } catch (_: Exception) {}
      FalseSpeechListeningService.activeProjection = null
    }
  }

  private fun emitVolume(volume: Double) {
    if (!reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putDouble("volume", volume)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("FalseSpeechAudioVolume", map)
  }

  private fun emitChunk(base64Wav: String, isSilent: Boolean, avgVolume: Double) {
    if (!reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putString("base64Wav", base64Wav)
      putBoolean("isSilent", isSilent)
      putDouble("avgVolume", avgVolume)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("FalseSpeechAudioChunk", map)
  }

  private fun wrapPcmAsWav(pcm: ByteArray): ByteArray {
    val totalDataLen = pcm.size + 36
    val byteRate = SAMPLE_RATE * 1 * BYTES_PER_SAMPLE
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)

    header.put("RIFF".toByteArray(Charsets.US_ASCII))
    header.putInt(totalDataLen)
    header.put("WAVE".toByteArray(Charsets.US_ASCII))
    header.put("fmt ".toByteArray(Charsets.US_ASCII))
    header.putInt(16)
    header.putShort(1)
    header.putShort(1)
    header.putInt(SAMPLE_RATE)
    header.putInt(byteRate)
    header.putShort(BYTES_PER_SAMPLE.toShort())
    header.putShort(16)
    header.put("data".toByteArray(Charsets.US_ASCII))
    header.putInt(pcm.size)

    val out = ByteArray(44 + pcm.size)
    System.arraycopy(header.array(), 0, out, 0, 44)
    System.arraycopy(pcm, 0, out, 44, pcm.size)
    return out
  }
}
