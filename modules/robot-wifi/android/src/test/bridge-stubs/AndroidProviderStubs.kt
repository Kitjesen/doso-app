package android.provider

object Settings {
  const val ACTION_WIFI_SETTINGS = "android.settings.WIFI_SETTINGS"

  object Panel {
    const val ACTION_WIFI = "android.settings.panel.action.WIFI"
  }

  object Secure {
    const val LOCATION_MODE = "location_mode"
    const val LOCATION_MODE_OFF = 0
    var modeValue: Int = 3

    fun getInt(resolver: Any?, name: String, def: Int): Int = modeValue
  }
}
