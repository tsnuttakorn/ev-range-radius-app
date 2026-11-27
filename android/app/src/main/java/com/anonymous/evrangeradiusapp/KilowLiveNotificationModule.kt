package com.anonymous.evrangeradiusapp

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class KilowLiveNotificationModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val CHANNEL_ID = "kilow_live_trip"
    private const val CHANNEL_NAME = "Kilow Live Trip & Range"
    private const val NOTIFICATION_ID = 4201
  }

  override fun getName(): String = "KilowLiveNotification"

  private fun ensureChannel(manager: NotificationManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val existing = manager.getNotificationChannel(CHANNEL_ID)
      if (existing == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          CHANNEL_NAME,
          NotificationManager.IMPORTANCE_LOW
        ).apply {
          description = "Live EV range, battery status, and charging stops"
          setShowBadge(false)
          enableVibration(false)
          setSound(null, null)
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  @ReactMethod
  fun showOrUpdate(title: String, subtitle: String, progressPercent: Int, accentHex: String?) {
    val context = reactApplicationContext
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    ensureChannel(manager)

    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pendingIntent = if (launchIntent != null) {
      PendingIntent.getActivity(
        context,
        0,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    } else {
      null
    }

    val clampedProgress = progressPercent.coerceIn(0, 100)
    val accentColor = try {
      if (!accentHex.isNullOrBlank()) Color.parseColor(accentHex) else Color.parseColor("#0042CC")
    } catch (_: IllegalArgumentException) {
      Color.parseColor("#0042CC")
    }

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher_monochrome)
      .setContentTitle(title)
      .setContentText(subtitle)
      .setStyle(NotificationCompat.BigTextStyle().bigText(subtitle))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setColor(accentColor)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setProgress(100, clampedProgress, false)

    if (pendingIntent != null) {
      builder.setContentIntent(pendingIntent)
    }

    try {
      manager.notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
      // POST_NOTIFICATIONS not granted yet on Android 13+
    }
  }

  @ReactMethod
  fun dismiss() {
    val manager =
      reactApplicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    manager.cancel(NOTIFICATION_ID)
  }
}
