package com.digital5.screensecurity

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import androidx.core.view.doOnPreDraw
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ScreenSecurityModule : Module() {
  private var isProtected = true

  override fun definition() = ModuleDefinition {
    Name("D5ScreenSecurity")

    AsyncFunction("setProtectedAsync").SuspendBody { enabled: Boolean ->
      val activity = appContext.throwingActivity
      // setFlags schedules a window update. Commit a safe frame before releasing the
      // old screen or letting JS mount the next private screen.
      if (!enabled) awaitFrame(activity)
      applyTo(activity, enabled)
      isProtected = enabled
      if (enabled) awaitFrame(activity)
    }.runOnQueue(Queues.MAIN)

    // Expo may replay the initial resume on the JS thread. A recreated activity has a new window.
    OnActivityEntersForeground {
      appContext.mainQueue.launch(Dispatchers.Main.immediate) {
        appContext.currentActivity?.let { applyTo(it, isProtected) }
      }
    }
  }

  private suspend fun awaitFrame(activity: Activity) {
    val view = activity.window.decorView
    check(view.isAttachedToWindow)
    val frame = CompletableDeferred<Unit>()
    val listener = object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = Unit
      override fun onViewDetachedFromWindow(v: View) { frame.cancel() }
    }
    view.addOnAttachStateChangeListener(listener)
    try {
      if (Build.VERSION.SDK_INT >= 29 && view.isHardwareAccelerated) {
        view.viewTreeObserver.registerFrameCommitCallback { frame.complete(Unit) }
      } else {
        view.doOnPreDraw { it.postOnAnimation { frame.complete(Unit) } }
      }
      view.invalidate()
      frame.await()
      check(activity === appContext.currentActivity)
    } finally {
      view.removeOnAttachStateChangeListener(listener)
    }
  }

  private fun applyTo(activity: Activity, enabled: Boolean) {
    activity.window.setFlags(if (enabled) FLAG_SECURE else 0, FLAG_SECURE)
    if (Build.VERSION.SDK_INT >= 33) {
      activity.setRecentsScreenshotEnabled(!enabled)
    }
  }
}
