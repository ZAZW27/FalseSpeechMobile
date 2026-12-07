package com.falsespeechmobile

import android.Manifest
import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.Window
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * Transparent overlay activity shown right over the user's Home Screen (or current app)
 * when START is tapped on the Home Screen Widget or Notification Banner.
 * Asks Internal (System Audio) vs External (Microphone) on the spot without pulling
 * the full MainActivity to the foreground.
 */
class QuickCaptureActivity : AppCompatActivity() {

  companion object {
    const val ACTION_QUICK_PICK = "com.falsespeechmobile.action.QUICK_PICK"
    const val EXTRA_FROM_JS = "extra_from_js"
    const val EXTRA_DEFAULT_MODE = "extra_default_mode"
    private const val REQ_RECORD_AUDIO = 7871
    private const val REQ_MEDIA_PROJECTION = 7872
  }

  private var fromJs: Boolean = false
  private var defaultMode: String = "system"
  private var chosenMode: String? = null
  private var resultDelivered: Boolean = false
  private var dialog: Dialog? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    fromJs = intent?.getBooleanExtra(EXTRA_FROM_JS, false) == true
    defaultMode = intent?.getStringExtra(EXTRA_DEFAULT_MODE) ?: "system"

    if (!fromJs && FalseSpeechListeningService.isCurrentlyListening) {
      resultDelivered = true
      finish()
      return
    }

    // Ensure RN host is booted in background if launched from a banner after process death
    if (!fromJs) {
      try {
        (application as? MainApplication)?.reactHost?.start()
      } catch (_: Exception) {}
    }

    showSourcePickerDialog()
  }

  private fun dp(value: Int): Int {
    return TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics
    ).toInt()
  }

  private fun roundedDrawable(fillHex: String, strokeHex: String? = null, radiusDp: Int = 14): GradientDrawable {
    return GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(radiusDp).toFloat()
      setColor(Color.parseColor(fillHex))
      if (strokeHex != null) {
        setStroke(dp(1), Color.parseColor(strokeHex))
      }
    }
  }

  private fun showSourcePickerDialog() {
    val d = Dialog(this)
    d.requestWindowFeature(Window.FEATURE_NO_TITLE)
    d.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    d.setCanceledOnTouchOutside(true)

    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = roundedDrawable("#202734", "#36415A", 20)
      setPadding(dp(20), dp(20), dp(20), dp(16))
      minimumWidth = dp(300)
    }

    val titleView = TextView(this).apply {
      text = "False Speech"
      setTextColor(Color.parseColor("#F1F5F9"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
      setTypeface(null, Typeface.BOLD)
    }

    val subtitleView = TextView(this).apply {
      text = "Select audio source to start listening:"
      setTextColor(Color.parseColor("#94A3B8"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setPadding(0, dp(4), 0, dp(16))
    }

    val systemPrimary = defaultMode != "mic"
    val systemBtn = buildChoiceButton(
      title = "Internal Audio (System)",
      subtitle = "YouTube, WhatsApp, Zoom & media playback",
      highlighted = systemPrimary
    ) {
      d.setOnCancelListener(null)
      d.dismiss()
      proceedWithMode("system")
    }

    val spacer = LinearLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        dp(10)
      )
    }

    val micBtn = buildChoiceButton(
      title = "External Audio (Microphone)",
      subtitle = "Surrounding voice & speakerphone audio",
      highlighted = !systemPrimary
    ) {
      d.setOnCancelListener(null)
      d.dismiss()
      proceedWithMode("mic")
    }

    val cancelBtn = TextView(this).apply {
      text = "Cancel"
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#94A3B8"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(12), dp(14), dp(12), dp(6))
      setOnClickListener {
        d.dismiss()
        cancelAndFinish("Cancelled")
      }
    }

    container.addView(titleView)
    container.addView(subtitleView)
    container.addView(systemBtn)
    container.addView(spacer)
    container.addView(micBtn)
    container.addView(cancelBtn)

    d.setContentView(container)
    d.setOnCancelListener {
      cancelAndFinish("Cancelled")
    }
    dialog = d
    d.show()
  }

  private fun buildChoiceButton(
    title: String,
    subtitle: String,
    highlighted: Boolean,
    onClick: () -> Unit
  ): LinearLayout {
    val bg = if (highlighted) {
      roundedDrawable("#B7D894", null, 14)
    } else {
      roundedDrawable("#2B3548", "#36415A", 14)
    }
    val titleColor = if (highlighted) Color.parseColor("#202734") else Color.parseColor("#F1F5F9")
    val subColor = if (highlighted) Color.parseColor("#2B3548") else Color.parseColor("#94A3B8")

    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = bg
      setPadding(dp(16), dp(13), dp(16), dp(13))
      isClickable = true
      isFocusable = true
      setOnClickListener { onClick() }

      addView(TextView(this@QuickCaptureActivity).apply {
        text = title
        setTextColor(titleColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setTypeface(null, Typeface.BOLD)
      })
      addView(TextView(this@QuickCaptureActivity).apply {
        text = subtitle
        setTextColor(subColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        setPadding(0, dp(2), 0, 0)
      })
    }
  }

  private fun proceedWithMode(mode: String) {
    chosenMode = mode
    val hasMicPerm = ContextCompat.checkSelfPermission(
      this,
      Manifest.permission.RECORD_AUDIO
    ) == PackageManager.PERMISSION_GRANTED

    if (!hasMicPerm) {
      ActivityCompat.requestPermissions(
        this,
        arrayOf(Manifest.permission.RECORD_AUDIO),
        REQ_RECORD_AUDIO
      )
      return
    }

    continueAfterMicPermission(mode)
  }

  private fun continueAfterMicPermission(mode: String) {
    if (mode == "system" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      try {
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        @Suppress("DEPRECATION")
        startActivityForResult(mgr.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION)
      } catch (e: Exception) {
        cancelAndFinish(e.message ?: "Could not open system audio permission dialog.")
      }
    } else {
      deliverSuccess("mic", Activity.RESULT_OK, null)
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != REQ_RECORD_AUDIO) return
    val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
    val mode = chosenMode ?: "mic"
    if (granted) {
      continueAfterMicPermission(mode)
    } else {
      cancelAndFinish("Audio recording permission was denied.")
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != REQ_MEDIA_PROJECTION) return
    if (resultCode == Activity.RESULT_OK && data != null) {
      deliverSuccess("system", resultCode, data)
    } else {
      cancelAndFinish("System audio capture permission was denied.")
    }
  }

  private fun deliverSuccess(mode: String, resultCode: Int, resultData: Intent?) {
    if (resultDelivered) return
    resultDelivered = true
    if (fromJs) {
      FalseSpeechAudioModule.deliverQuickCaptureResult(mode, resultCode, resultData)
    } else {
      FalseSpeechAudioModule.deliverBannerQuickStart(applicationContext, mode, resultCode, resultData)
    }
    // Keep translucent activity alive briefly (120ms) so Android 14 sees a foreground activity
    // while startForegroundService() binds the microphone/mediaProjection service.
    Handler(Looper.getMainLooper()).postDelayed({
      if (!isFinishing && !isDestroyed) {
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
      }
    }, 120L)
  }

  private fun cancelAndFinish(reason: String) {
    if (resultDelivered) return
    resultDelivered = true
    if (fromJs) {
      FalseSpeechAudioModule.deliverQuickCaptureCancelled(reason)
    }
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  override fun onDestroy() {
    try {
      dialog?.dismiss()
    } catch (_: Exception) {}
    dialog = null
    if (!resultDelivered && fromJs) {
      resultDelivered = true
      FalseSpeechAudioModule.deliverQuickCaptureCancelled("Cancelled")
    }
    super.onDestroy()
  }
}
