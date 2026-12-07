package com.falsespeechmobile

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat

class FalseSpeechListeningService : Service() {

  companion object {
    const val CHANNEL_ID = "falsespeech_live_channel"
    const val ALERT_CHANNEL_ID = "falsespeech_ai_alert_channel"
    const val NOTIFICATION_ID = 7860
    const val ALERT_NOTIFICATION_ID = 7861

    const val ACTION_START_MIC = "com.falsespeechmobile.action.START_MIC"
    const val ACTION_START_PROJECTION = "com.falsespeechmobile.action.START_PROJECTION"
    const val ACTION_UPDATE = "com.falsespeechmobile.action.UPDATE"
    const val ACTION_AI_ALERT = "com.falsespeechmobile.action.AI_ALERT"
    const val ACTION_STOP = "com.falsespeechmobile.action.STOP"
    const val ACTION_NOTIF_START = "com.falsespeechmobile.action.NOTIF_START"
    const val ACTION_NOTIF_STOP = "com.falsespeechmobile.action.NOTIF_STOP"
    const val ACTION_NOTIF_CHUNK_DEC = "com.falsespeechmobile.action.NOTIF_CHUNK_DEC"
    const val ACTION_NOTIF_CHUNK_INC = "com.falsespeechmobile.action.NOTIF_CHUNK_INC"

    const val EXTRA_TITLE = "extra_title"
    const val EXTRA_BODY = "extra_body"
    const val EXTRA_CHUNK_SECONDS = "extra_chunk_seconds"
    const val EXTRA_RESULT_CODE = "extra_result_code"
    const val EXTRA_RESULT_DATA = "extra_result_data"

    // Exact FalseSpeech palette matching src/theme.ts & FalseSpeechWidget.tsx
    private const val THEME_FAKE = "#FF96A1"       // colors.fake / danger
    private const val THEME_REAL = "#B7D894"       // colors.real / brandGreen
    private const val THEME_UNCERTAIN = "#E0F8C7"  // colors.secondary
    private const val THEME_SLATE = "#94A3B8"      // colors.textSubtle
    private const val THEME_TEXT = "#F1F5F9"       // colors.text
    private const val THEME_DARK = "#202734"       // colors.textOnAccent

    @Volatile
    var lastChunkSeconds: Int = 10

    @Volatile
    var lastCaptureMode: String = "system"

    @Volatile
    var isCurrentlyListening: Boolean = false

    @Volatile
    var hasPostedBanner: Boolean = false

    @Volatile
    var activeProjection: MediaProjection? = null

    @Volatile
    var activeInstance: FalseSpeechListeningService? = null

    @Volatile
    var onProjectionReady: ((MediaProjection?) -> Unit)? = null

    @Volatile
    var onNotificationCommand: ((String) -> Unit)? = null

    fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val liveChannel = NotificationChannel(
          CHANNEL_ID,
          "False Speech Live Detection",
          NotificationManager.IMPORTANCE_LOW
        ).apply {
          description = "Shows interactive AI speech detection controls and live status."
          setShowBadge(false)
        }
        manager.createNotificationChannel(liveChannel)

        val alertChannel = NotificationChannel(
          ALERT_CHANNEL_ID,
          "False Speech AI Voice Alerts",
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          description = "Pop-up heads-up alert banner whenever an AI synthetic voice is detected."
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 220, 120, 220)
          setShowBadge(true)
        }
        manager.createNotificationChannel(alertChannel)
      }
    }

    /**
     * Safely updates the live notification via NotificationManager directly
     * (never calls startService() from background, avoiding Android 12+/14 HyperOS blocks).
     */
    fun updateActiveBanner(context: Context, title: String, body: String, chunkSec: Int) {
      ensureChannels(context)
      val clamped = chunkSec.coerceIn(1, 15)
      lastChunkSeconds = clamped
      hasPostedBanner = true
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val notif = buildBannerNotificationStatic(
        context = context,
        title = title,
        body = body,
        isListening = isCurrentlyListening,
        channelId = CHANNEL_ID,
        highPriority = false
      )
      manager.notify(NOTIFICATION_ID, notif)
    }

    fun showAiAlertDirect(context: Context, title: String, body: String) {
      ensureChannels(context)
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val notif = buildBannerNotificationStatic(
        context = context,
        title = title,
        body = body,
        isListening = isCurrentlyListening,
        channelId = ALERT_CHANNEL_ID,
        highPriority = true
      )
      manager.notify(ALERT_NOTIFICATION_ID, notif)
    }

    fun postPausedBanner(context: Context) {
      ensureChannels(context)
      hasPostedBanner = true
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val notif = buildBannerNotificationStatic(
        context = context,
        title = "False Speech • Paused",
        body = "Listening stopped. Tap Start to resume.",
        isListening = false,
        channelId = CHANNEL_ID,
        highPriority = false
      )
      manager.notify(NOTIFICATION_ID, notif)
    }

    fun dismissAllNotifications(context: Context) {
      hasPostedBanner = false
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(NOTIFICATION_ID)
      manager.cancel(ALERT_NOTIFICATION_ID)
    }

    /**
     * Safely stops the foreground service and MediaProjection from ANY state (foreground or background)
     * without ever throwing BackgroundServiceStartNotAllowedException on Android 12+/14/HyperOS.
     */
    fun stopListeningSafely(context: Context, dismissNotification: Boolean = false) {
      val wasListeningOrPosted = isCurrentlyListening || hasPostedBanner || activeInstance != null
      isCurrentlyListening = false
      onProjectionReady = null
      try {
        activeProjection?.stop()
      } catch (_: Exception) {}
      activeProjection = null

      val svc = activeInstance
      if (svc != null) {
        svc.detachAndStopSelf(dismissNotification)
      } else {
        try {
          context.stopService(Intent(context, FalseSpeechListeningService::class.java))
        } catch (_: Exception) {}
      }

      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(ALERT_NOTIFICATION_ID)
      if (dismissNotification) {
        hasPostedBanner = false
        manager.cancel(NOTIFICATION_ID)
      } else if (wasListeningOrPosted) {
        postPausedBanner(context)
      }
    }

    private fun broadcastActionPendingIntent(
      context: Context,
      actionName: String,
      requestCode: Int
    ): PendingIntent {
      val intent = Intent(context, FalseSpeechNotificationReceiver::class.java).apply {
        action = actionName
      }
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      return PendingIntent.getBroadcast(context, requestCode, intent, flags)
    }

    /**
     * Launches transparent QuickCaptureActivity right over the Home Screen / current app
     * instead of pulling the full MainActivity to the front.
     */
    private fun quickStartActivityPendingIntent(context: Context): PendingIntent {
      val intent = Intent(context, QuickCaptureActivity::class.java).apply {
        action = ACTION_NOTIF_START
        putExtra(QuickCaptureActivity.EXTRA_FROM_JS, false)
        putExtra(QuickCaptureActivity.EXTRA_DEFAULT_MODE, lastCaptureMode)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      return PendingIntent.getActivity(context, 204, intent, flags)
    }

    private fun detectBannerColorsStatic(title: String, isListening: Boolean): Pair<Int, Int> {
      val upper = title.uppercase()
      return when {
        upper.contains("FAKE") || upper.contains("AI VOICE DETECTED") ->
          Pair(Color.parseColor(THEME_FAKE), Color.parseColor(THEME_FAKE))
        upper.contains("REAL") || upper.contains("HUMAN") ->
          Pair(Color.parseColor(THEME_REAL), Color.parseColor(THEME_REAL))
        upper.contains("UNCERTAIN") ->
          Pair(Color.parseColor(THEME_UNCERTAIN), Color.parseColor(THEME_UNCERTAIN))
        isListening ->
          Pair(Color.parseColor(THEME_REAL), Color.parseColor(THEME_TEXT))
        else ->
          Pair(Color.parseColor(THEME_SLATE), Color.parseColor(THEME_TEXT))
      }
    }

    fun buildBannerNotificationStatic(
      context: Context,
      title: String,
      body: String,
      isListening: Boolean,
      channelId: String,
      highPriority: Boolean
    ): Notification {
      val openIntent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pendingIntent =
        PendingIntent.getActivity(context, if (highPriority) 1 else 0, openIntent, pendingFlags)

      val (accentColor, titleColor) = detectBannerColorsStatic(title, isListening)

      val remoteViews = RemoteViews(context.packageName, R.layout.notification_falsespeech).apply {
        setTextViewText(R.id.notif_title, title)
        setTextColor(R.id.notif_title, titleColor)
        setTextViewText(R.id.notif_body, body)
        setTextViewText(R.id.notif_chunk_badge, "${lastChunkSeconds}s")
        setInt(R.id.notif_accent_bar, "setBackgroundColor", accentColor)

        setOnClickPendingIntent(
          R.id.notif_btn_dec,
          broadcastActionPendingIntent(context, ACTION_NOTIF_CHUNK_DEC, 201)
        )
        setOnClickPendingIntent(
          R.id.notif_btn_inc,
          broadcastActionPendingIntent(context, ACTION_NOTIF_CHUNK_INC, 203)
        )

        if (isListening) {
          setTextViewText(R.id.notif_btn_toggle, "Stop")
          setTextColor(R.id.notif_btn_toggle, Color.parseColor(THEME_DARK))
          setInt(R.id.notif_btn_toggle, "setBackgroundResource", R.drawable.notif_btn_stop)
          setOnClickPendingIntent(
            R.id.notif_btn_toggle,
            broadcastActionPendingIntent(context, ACTION_NOTIF_STOP, 202)
          )
        } else {
          setTextViewText(R.id.notif_btn_toggle, "Start")
          setTextColor(R.id.notif_btn_toggle, Color.parseColor(THEME_DARK))
          setInt(R.id.notif_btn_toggle, "setBackgroundResource", R.drawable.notif_btn_start)
          setOnClickPendingIntent(
            R.id.notif_btn_toggle,
            quickStartActivityPendingIntent(context)
          )
        }
      }

      val builder = NotificationCompat.Builder(context, channelId)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(title)
        .setContentText(body)
        .setColor(accentColor)
        .setCustomContentView(remoteViews)
        .setCustomBigContentView(remoteViews)
        .setCustomHeadsUpContentView(remoteViews)
        .setContentIntent(pendingIntent)

      if (highPriority) {
        builder
          .setAutoCancel(true)
          .setCategory(NotificationCompat.CATEGORY_ALARM)
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setDefaults(NotificationCompat.DEFAULT_ALL)
      } else {
        builder
          .setOngoing(isListening)
          .setOnlyAlertOnce(true)
          .setPriority(NotificationCompat.PRIORITY_LOW)
      }

      return builder.build()
    }
  }

  override fun onCreate() {
    super.onCreate()
    activeInstance = this
    ensureChannels(this)
  }

  fun detachAndStopSelf(removeNotification: Boolean) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(if (removeNotification) STOP_FOREGROUND_REMOVE else STOP_FOREGROUND_DETACH)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(removeNotification)
      }
    } catch (_: Exception) {}
    stopSelf()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Prevent Android/HyperOS from creating a ghost foreground service on null restart intents
    if (intent == null || intent.action == null) {
      isCurrentlyListening = false
      stopSelf()
      return START_NOT_STICKY
    }

    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    when (intent.action) {
      ACTION_STOP -> {
        stopListeningSafely(this, dismissNotification = false)
        return START_NOT_STICKY
      }

      ACTION_UPDATE -> {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "False Speech • Live"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Listening for speech..."
        val chunkSec = intent.getIntExtra(EXTRA_CHUNK_SECONDS, lastChunkSeconds)
        updateActiveBanner(this, title, body, chunkSec)
      }

      ACTION_AI_ALERT -> {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "AI Voice Detected (FAKE)"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Synthetic speech detected in live audio."
        showAiAlertDirect(this, title, body)
      }

      ACTION_START_PROJECTION -> {
        isCurrentlyListening = true
        hasPostedBanner = true
        lastCaptureMode = "system"
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "False Speech • System Audio"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Capturing device playback audio..."
        val notification = buildBannerNotificationStatic(
          context = this,
          title = title,
          body = body,
          isListening = true,
          channelId = CHANNEL_ID,
          highPriority = false
        )

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
          )
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }

        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        // Release any stale projection cleanly before acquiring a new one (Android 14 requirement)
        try {
          activeProjection?.stop()
        } catch (_: Exception) {}
        activeProjection = null

        val projection = if (resultCode == Activity.RESULT_OK && resultData != null) {
          try {
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mgr.getMediaProjection(resultCode, resultData)
          } catch (_: Exception) {
            null
          }
        } else {
          null
        }

        activeProjection = projection
        val cb = onProjectionReady
        onProjectionReady = null
        if (projection == null) {
          // Never leave a zombie foreground service alive if projection acquisition failed
          stopListeningSafely(this, dismissNotification = false)
        }
        cb?.invoke(projection)
      }

      ACTION_START_MIC -> {
        isCurrentlyListening = true
        hasPostedBanner = true
        lastCaptureMode = "mic"
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "False Speech • Microphone"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Listening via microphone..."
        val notification = buildBannerNotificationStatic(
          context = this,
          title = title,
          body = body,
          isListening = true,
          channelId = CHANNEL_ID,
          highPriority = false
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
          )
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }
      }
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    if (activeInstance === this) {
      activeInstance = null
    }
    isCurrentlyListening = false
    try {
      activeProjection?.stop()
    } catch (_: Exception) {}
    activeProjection = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
