package expo.modules.kotlin.modules

import expo.modules.kotlin.functions.Queues
import java.util.concurrent.CopyOnWriteArrayList

class AppContext {
  var reactContext: android.content.Context? = android.content.Context()
}

open class Module {
  val appContext = AppContext()
  val sentEvents = CopyOnWriteArrayList<Pair<String, Map<String, Any?>>>()

  open fun definition() = ModuleDefinition {}

  fun sendEvent(name: String, body: Map<String, Any?>) {
    sentEvents.add(name to body)
  }
}

class AsyncComponent {
  fun runOnQueue(queue: Queues) = this
}

class Definition {
  val functions = mutableMapOf<String, Any>()
  val events = mutableListOf<String>()
  var moduleName: String? = null
  var destroy: (() -> Unit)? = null

  fun Name(name: String) {
    moduleName = name
  }

  fun Events(vararg names: String) {
    events.addAll(names)
  }

  fun <T : Any> AsyncFunction(name: String, body: T): AsyncComponent {
    functions[name] = body
    return AsyncComponent()
  }

  fun OnDestroy(body: () -> Unit) {
    destroy = body
  }
}

fun ModuleDefinition(body: Definition.() -> Unit) = Definition().apply(body)
