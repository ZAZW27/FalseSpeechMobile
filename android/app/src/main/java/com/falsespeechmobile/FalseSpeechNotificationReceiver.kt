package com.falsespeechmobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class FalseSpeechNotificationReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return

    when (action) {
      FalseSpeechListeningService.ACTION_NOTIF_STOP -> {
        // Immediately stop native audio capture + foreground service in-process
        // (guaranteed to work on Android 12+/14/HyperOS even from background)
        FalseSpeechAudioModule.forceStopActiveRecorder(context)
        FalseSpeechListeningService.stopListeningSafely(context, dismissNotification = false)

        // Notify JS listeningController so WebSocket closes and App UI + Widget sync to IDLE
        FalseSpeechListeningService.onNotificationCommand?.invoke("stop")
      }

      FalseSpeechListeningService.ACTION_NOTIF_CHUNK_DEC -> {
        val next = (FalseSpeechListeningService.lastChunkSeconds - 1).coerceIn(1, 15)
        FalseSpeechListeningService.lastChunkSeconds = next
        FalseSpeechAudioModule.activeInstance?.setChunkSeconds(next)
        if (!FalseSpeechListeningService.isCurrentlyListening) {
          FalseSpeechListeningService.postPausedBanner(context)
        } else {
          FalseSpeechListeningService.updateActiveBanner(
            context,
            "False Speech • Listening",
            "Chunk scale set to ${next}s...",
            next
          )
        }
        FalseSpeechListeningService.onNotificationCommand?.invoke("chunk_set:$next")
      }

      FalseSpeechListeningService.ACTION_NOTIF_CHUNK_INC -> {
        val next = (FalseSpeechListeningService.lastChunkSeconds + 1).coerceIn(1, 15)
        FalseSpeechListeningService.lastChunkSeconds = next
        FalseSpeechAudioModule.activeInstance?.setChunkSeconds(next)
        if (!FalseSpeechListeningService.isCurrentlyListening) {
          FalseSpeechListeningService.postPausedBanner(context)
        } else {
          FalseSpeechListeningService.updateActiveBanner(
            context,
            "False Speech • Listening",
            "Chunk scale set to ${next}s...",
            next
          )
        }
        FalseSpeechListeningService.onNotificationCommand?.invoke("chunk_set:$next")
      }
    }
  }
}
