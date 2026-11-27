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
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class FalseSpeechListeningService : Service() {

  companion object {
    const val CHANNEL_ID = "falsespeech_live_channel"
    const val NOTIFICATION_ID = 7860

    const val ACTION_START_MIC = "com.falsespeechmobile.action.START_MIC"
    const val ACTION_START_PROJECTION = "com.falsespeechmobile.action.START_PROJECTION"
    const val ACTION_UPDATE = "com.falsespeechmobile.action.UPDATE"
    const val ACTION_STOP = "com.falsespeechmobile.action.STOP"

    const val EXTRA_TITLE = "extra_title"
    const val EXTRA_BODY = "extra_body"
    const val EXTRA_RESULT_CODE = "extra_result_code"
    const val EXTRA_RESULT_DATA = "extra_result_data"

    @Volatile
    var activeProjection: MediaProjection? = null

    @Volatile
    var onProjectionReady: ((MediaProjection?) -> Unit)? = null
  }

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        try {
          activeProjection?.stop()
        } catch (_: Exception) {}
        activeProjection = null
        onProjectionReady = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        return START_NOT_STICKY
      }

      ACTION_UPDATE -> {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "False Speech • Live"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Listening for speech..."
        val notification = buildNotification(title, body)
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, notification)
      }

      ACTION_START_PROJECTION -> {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "False Speech • System Audio"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Capturing device playback audio..."
        val notification = buildNotification(title, body)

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
        cb?.invoke(projection)
      }

      ACTION_START_MIC, null -> {
        val title = intent?.getStringExtra(EXTRA_TITLE) ?: "False Speech • Microphone"
        val body = intent?.getStringExtra(EXTRA_BODY) ?: "Listening via microphone..."
        val notification = buildNotification(title, body)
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
    return START_STICKY
  }

  override fun onDestroy() {
    try {
      activeProjection?.stop()
    } catch (_: Exception) {}
    activeProjection = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "False Speech Live Detection",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Shows live AI speech detection verdicts and percentages while listening."
        setShowBadge(false)
      }
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.createNotificationChannel(channel)
    }
  }

  private fun buildNotification(title: String, body: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags)

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentIntent(pendingIntent)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .build()
  }
}
