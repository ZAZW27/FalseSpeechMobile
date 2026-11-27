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
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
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
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.min
import kotlin.math.sqrt

class FalseSpeechAudioModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val SAMPLE_RATE = 16000
    private const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
    private const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
    private const val BYTES_PER_SAMPLE = 2
    private const val SILENT_VOLUME_THRESHOLD = 2.0
    private const val REQ_MEDIA_PROJECTION = 7861
  }

  private val isRecording = AtomicBoolean(false)
  private val chunkSeconds = AtomicInteger(10)
  private var recordThread: Thread? = null
  private var audioRecord: AudioRecord? = null
  private var pendingProjectionPromise: Promise? = null
  private var pendingProjectionChunkSeconds: Int = 10

  private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?
    ) {
      if (requestCode != REQ_MEDIA_PROJECTION) return
      val promise = pendingProjectionPromise
      pendingProjectionPromise = null

      if (resultCode != Activity.RESULT_OK || data == null) {
        promise?.reject("PROJECTION_DENIED", "System audio capture permission was denied.")
        return
      }

      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise?.reject("UNSUPPORTED_OS", "System audio capture requires Android 10 or higher.")
        return
      }

      FalseSpeechListeningService.onProjectionReady = { projection ->
        if (projection == null) {
          promise?.reject("PROJECTION_ERROR", "Could not obtain MediaProjection session.")
        } else {
          startSystemAudioLoop(projection, pendingProjectionChunkSeconds, promise)
        }
      }

      val serviceIntent = Intent(reactContext, FalseSpeechListeningService::class.java).apply {
        action = FalseSpeechListeningService.ACTION_START_PROJECTION
        putExtra(FalseSpeechListeningService.EXTRA_RESULT_CODE, resultCode)
        putExtra(FalseSpeechListeningService.EXTRA_RESULT_DATA, data)
        putExtra(FalseSpeechListeningService.EXTRA_TITLE, "False Speech • System Audio")
        putExtra(
          FalseSpeechListeningService.EXTRA_BODY,
          "Capturing playback audio in ${pendingProjectionChunkSeconds}s chunks..."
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
      }
    }
  }

  init {
    reactContext.addActivityEventListener(activityEventListener)
  }

  override fun getName(): String = "FalseSpeechAudio"

  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

  @ReactMethod
  fun setChunkSeconds(seconds: Int) {
    chunkSeconds.set(seconds.coerceIn(1, 15))
  }

  @ReactMethod
  fun updateNotification(title: String, body: String) {
    if (!isRecording.get()) return
    val intent = Intent(reactContext, FalseSpeechListeningService::class.java).apply {
      action = FalseSpeechListeningService.ACTION_UPDATE
      putExtra(FalseSpeechListeningService.EXTRA_TITLE, title)
      putExtra(FalseSpeechListeningService.EXTRA_BODY, body)
    }
    try {
      reactContext.startService(intent)
    } catch (_: Exception) {}
  }

  @ReactMethod
  fun startRecording(seconds: Int, mode: String, promise: Promise) {
    val perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("PERMISSION_DENIED", "RECORD_AUDIO permission not granted")
      return
    }

    stopRecordingInternal()
    val clamped = seconds.coerceIn(1, 15)
    chunkSeconds.set(clamped)

    if (mode == "system" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val activity = reactContext.currentActivity
      if (activity == null) {
        // Fallback to microphone if invoked headless from Widget without an Activity
        startMicLoop(clamped, promise)
        return
      }
      pendingProjectionPromise = promise
      pendingProjectionChunkSeconds = clamped
      val mgr =
        reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      activity.startActivityForResult(mgr.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION)
      return
    }

    startMicLoop(clamped, promise)
  }

  @ReactMethod
  fun stopRecording(promise: Promise) {
    stopRecordingInternal()
    promise.resolve(true)
  }

  private fun startSystemAudioLoop(
    projection: MediaProjection,
    seconds: Int,
    promise: Promise?
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise?.reject("UNSUPPORTED_OS", "Android 10+ required")
      return
    }

    try {
      projection.registerCallback(
        object : MediaProjection.Callback() {
          override fun onStop() {
            stopRecordingInternal()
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
        return
      }

      launchCaptureThread(recorder, seconds)
      promise?.resolve(true)
    } catch (e: SecurityException) {
      promise?.reject("PERMISSION_DENIED", e.message)
    } catch (e: Exception) {
      promise?.reject("AUDIO_INIT_ERROR", e.message ?: "Failed to start system audio capture")
    }
  }

  private fun startMicLoop(seconds: Int, promise: Promise?) {
    val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
    if (minBuf == AudioRecord.ERROR || minBuf == AudioRecord.ERROR_BAD_VALUE) {
      promise?.reject("AUDIO_INIT_ERROR", "Unable to initialize AudioRecord buffer")
      return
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
    } catch (e: SecurityException) {
      promise?.reject("PERMISSION_DENIED", e.message)
      return
    } catch (e: Exception) {
      promise?.reject("AUDIO_INIT_ERROR", e.message)
      return
    }

    if (recorder.state != AudioRecord.STATE_INITIALIZED) {
      recorder.release()
      promise?.reject("AUDIO_INIT_ERROR", "AudioRecord failed to initialize")
      return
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
    promise?.resolve(true)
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

      try {
        while (isRecording.get()) {
          val read = recorder.read(readShorts, 0, readShorts.size)
          if (read <= 0) continue

          var sumSq = 0.0
          for (i in 0 until read) {
            val s = readShorts[i].toDouble()
            sumSq += s * s
          }
          val rms = sqrt(sumSq / read)
          // High-sensitivity visual gain so normal YouTube / speech volume animates cleanly
          val volume = min(100.0, (rms / 1200.0) * 100.0)
          if (volume > peakVolume) peakVolume = volume

          emitVolume(volume)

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
      }
    }.apply {
      name = "FalseSpeechAudioRecorder"
      start()
    }
  }

  private fun stopRecordingInternal() {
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

    val stopIntent = Intent(reactContext, FalseSpeechListeningService::class.java).apply {
      action = FalseSpeechListeningService.ACTION_STOP
    }
    try {
      reactContext.startService(stopIntent)
    } catch (_: Exception) {}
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
