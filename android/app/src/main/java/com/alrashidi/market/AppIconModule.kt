package com.alrashidi.market

import android.content.ComponentName
import android.content.pm.PackageManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AppIconModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName(): String = "AppIconModule"

  private val aliases = mapOf(
    "default" to "com.alrashidi.market.MainActivityDefault",
    "ramadan" to "com.alrashidi.market.MainActivityRamadan",
    "eid_fitr" to "com.alrashidi.market.MainActivityEidFitr",
    "eid_adha" to "com.alrashidi.market.MainActivityEidAdha"
  )

  @ReactMethod
  fun getAppIcon(promise: Promise) {
    try {
      val pm = reactApplicationContext.packageManager
      val pkg = reactApplicationContext.packageName
      for ((key, cls) in aliases) {
        val state = pm.getComponentEnabledSetting(ComponentName(pkg, cls))
        if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
          promise.resolve(key)
          return
        }
      }
      promise.resolve("default")
    } catch (e: Exception) {
      promise.resolve("default")
    }
  }

  @ReactMethod
  fun setAppIcon(iconKey: String, promise: Promise) {
    try {
      val targetKey = if (aliases.containsKey(iconKey)) iconKey else "default"
      val pm = reactApplicationContext.packageManager
      val pkg = reactApplicationContext.packageName
      val targetCls = aliases[targetKey]!!

      if (pm.getComponentEnabledSetting(ComponentName(pkg, targetCls)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
        promise.resolve(targetKey)
        return
      }

      // Enable target first so launcher always has an active entry
      pm.setComponentEnabledSetting(
        ComponentName(pkg, targetCls),
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP
      )

      for ((key, cls) in aliases) {
        if (key != targetKey) {
          pm.setComponentEnabledSetting(
            ComponentName(pkg, cls),
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP
          )
        }
      }
      promise.resolve(targetKey)
    } catch (e: Exception) {
      promise.reject("APP_ICON_ERROR", e.message, e)
    }
  }
}
