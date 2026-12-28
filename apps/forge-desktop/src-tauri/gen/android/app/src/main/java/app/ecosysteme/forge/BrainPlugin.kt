package app.ecosysteme.forge

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.view.WindowManager
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.LogSeverity
import java.io.File
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import org.json.JSONArray

@InvokeArg
class BrainMessage {
  lateinit var role: String
  lateinit var content: String
}

@InvokeArg
class BrainAsk {
  lateinit var id: String
  lateinit var model: String
  lateinit var cache: String
  var gpu = false
  var contextTokens = 0
  var maxTokens = 0
  lateinit var messages: Array<BrainMessage>
  lateinit var events: Channel
}

@InvokeArg
class BrainStop {
  lateinit var id: String
}

@InvokeArg
class BrainAwake {
  var on = false
}

/** Entre deux messages, le modèle reste prêt ce temps-là ; ensuite, sa mémoire est rendue au téléphone. */
private const val KEEP_MS = 3 * 60_000L

/**
 * L'IA du téléphone (ADR-170), côté Android : la mémoire et la place du téléphone, et les réponses de `Brain`.
 *
 * Ce greffon n'est appelé que par le backend Rust (`phone.rs`). La page web ne peut pas l'appeler : aucune
 * capacité ne lui en donne le droit (`capabilities/main.json`). Il n'écrit rien dans le journal du téléphone.
 *
 * Quand tu quittes Forge, la réponse s'arrête et le modèle sort de la mémoire : rien ne calcule derrière toi.
 */
@TauriPlugin
class BrainPlugin(private val activity: Activity) : Plugin(activity) {
  private val main = Handler(Looper.getMainLooper())

  // Un seul fil : les réponses passent l'une après l'autre, et l'écran ne se fige jamais.
  private val lane = Executors.newSingleThreadExecutor { work -> Thread(work, "forge-ia").apply { isDaemon = true } }
  private val brain by lazy {
    Engine.setNativeMinLogSeverity(LogSeverity.ERROR)
    Brain()
  }

  // Tout ce qui suit n'est touché que depuis le fil de l'écran.
  private val jobs = HashMap<String, Job>()
  private var visible = true
  private var downloading = false
  private val rest = Runnable { lane.execute { brain.close() } }

  /** Ce téléphone peut-il faire tourner une IA, et combien de place lui reste-t-il ? */
  @Command
  fun info(invoke: Invoke) {
    thread {
      try {
        val memory = ActivityManager.MemoryInfo()
        (activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
        // Un dossier que le téléphone n'envoie jamais dans sa copie de sauvegarde en ligne.
        val dir = File(activity.noBackupFilesDir, "ia").apply { mkdirs() }
        invoke.resolve(
          JSObject().apply {
            put("supported", Process.is64Bit())
            put("memoryMb", memory.totalMem / 1_000_000)
            put("usedMb", Debug.getPss() / 1000)
            put("freeBytes", dir.usableSpace)
            put("heat", heat())
            put("dir", dir.absolutePath)
            put("device", "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}")
          }
        )
      } catch (e: Exception) {
        invoke.reject(e.message ?: "téléphone illisible")
      }
    }
  }

  /** Lance une réponse. Le texte, puis la fin, arrivent par `events`, dans l'ordre. */
  @Command
  fun answer(invoke: Invoke) {
    val ask = invoke.parseArgs(BrainAsk::class.java)
    val job = Job()
    if (!visible) job.stop("left")
    jobs[ask.id] = job
    main.removeCallbacks(rest)
    screen()
    lane.execute {
      val end = event(ask.id)
      try {
        val setup = Setup(ask.model, ask.cache, ask.gpu, ask.contextTokens)
        val answer =
          brain.answer(job, setup, ask.messages.map { Said(it.role, it.content) }, ask.maxTokens) { text ->
            ask.events.send(event(ask.id).apply { put("text", letters(text)) })
          }
        end.put("end", answer.end)
        end.put("loadMs", answer.loadMs)
        end.put("firstMs", answer.firstMs)
        end.put("inputTokens", answer.inputTokens)
        end.put("outputTokens", answer.outputTokens)
        end.put("readPerSecond", answer.readPerSecond)
        end.put("writePerSecond", answer.writePerSecond)
      } catch (e: Throwable) {
        // Mémoire insuffisante, modèle illisible, puce refusée : on repart de zéro au prochain message.
        runCatching { brain.close() }
        end.put("error", letters((e.message ?: e.javaClass.simpleName).take(300)))
      }
      main.post {
        jobs.remove(ask.id)
        screen()
        if (jobs.isEmpty()) main.postDelayed(rest, KEEP_MS)
      }
      ask.events.send(end)
    }
    invoke.resolve()
  }

  @Command
  fun stop(invoke: Invoke) {
    jobs[invoke.parseArgs(BrainStop::class.java).id]?.stop("stopped")
    invoke.resolve()
  }

  /** Rend la mémoire tout de suite ; répond quand c'est fait (le fichier du modèle peut alors être supprimé). */
  @Command
  fun close(invoke: Invoke) {
    main.removeCallbacks(rest)
    lane.execute {
      runCatching { brain.close() }
      invoke.resolve()
    }
  }

  /** Garde l'écran allumé pendant un téléchargement : le téléphone endormi le couperait. */
  @Command
  fun awake(invoke: Invoke) {
    downloading = invoke.parseArgs(BrainAwake::class.java).on
    screen()
    invoke.resolve()
  }

  override fun onStop(activity: AppCompatActivity) {
    if (activity !== this.activity) return
    visible = false
    jobs.values.forEach { it.stop("left") }
    main.removeCallbacks(rest)
    lane.execute { runCatching { brain.close() } }
  }

  override fun onResume(activity: AppCompatActivity) {
    if (activity === this.activity) visible = true
  }

  private fun event(id: String) = JSObject().apply { put("id", id) }

  /** Tauri lit ces messages comme de l'UTF-8 ordinaire et s'arrête net sur un émoji : on envoie les numéros des lettres. */
  private fun letters(text: String) = JSONArray(text.map { it.code })

  private fun screen() {
    activity.runOnUiThread {
      val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      if (downloading || jobs.isNotEmpty()) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
    }
  }

  /** De 0 (normal) à 6 (le téléphone va s'éteindre) ; -1 si ce téléphone ne le dit pas. */
  private fun heat(): Int =
    if (Build.VERSION.SDK_INT >= 29) (activity.getSystemService(Context.POWER_SERVICE) as PowerManager).currentThermalStatus else -1
}
