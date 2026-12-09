package android.os

object Build {
  object VERSION { var SDK_INT = 33 }
  object VERSION_CODES { const val M = 23 }
}

class Bundle {
  fun putFloat(key: String, value: Float) {}
}
