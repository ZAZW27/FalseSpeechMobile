package com.falsespeechmobile

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
    handleNotificationStartIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleNotificationStartIntent(intent)
  }

  private fun handleNotificationStartIntent(intent: Intent?) {
    if (intent?.action == FalseSpeechListeningService.ACTION_NOTIF_START) {
      // Clear action so configuration changes / activity recreations don't re-trigger
      intent.action = Intent.ACTION_MAIN
      // Wait briefly until MainActivity is focused and Android finishes collapsing the notification shade
      Handler(Looper.getMainLooper()).postDelayed({
        FalseSpeechListeningService.onNotificationCommand?.invoke("start")
      }, 350L)
    }
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "FalseSpeechMobile"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
