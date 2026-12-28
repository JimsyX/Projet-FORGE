package app.ecosysteme.forge

import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.ExperimentalApi
import com.google.ai.edge.litertlm.ExperimentalFlags
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import java.util.concurrent.CompletableFuture

/** Un message : `system`, `user` ou `assistant`. */
data class Said(val role: String, val content: String)

/** Où est le modèle, et quelle puce calcule. */
data class Setup(val model: String, val cache: String, val gpu: Boolean, val contextTokens: Int)

/** Comment une réponse s'est terminée, et ce qu'elle a coûté. */
class Answer(
  /** `stop` : finie ; `length` : longueur permise atteinte ; `stopped` : arrêtée à ta demande ; `left` : Forge quitté. */
  val end: String,
  /** Temps de chargement du modèle ; 0 s'il était déjà en mémoire. */
  val loadMs: Long,
  val firstMs: Long,
  val inputTokens: Int,
  val outputTokens: Int,
  val readPerSecond: Double,
  val writePerSecond: Double,
)

/** Une réponse demandée. L'arrêter marche à tout moment, même pendant que le modèle se charge. */
class Job {
  private var reason: String? = null
  private var running: Conversation? = null

  @Synchronized
  fun stop(why: String) {
    if (reason == null) reason = why
    running?.cancelProcess()
  }

  @get:Synchronized
  val stopped: String?
    get() = reason

  /** Lance la réponse, sauf si l'arrêt est déjà demandé. */
  @Synchronized
  fun start(conversation: Conversation, go: () -> Unit): Boolean {
    if (reason != null) return false
    running = conversation
    go()
    return true
  }

  @Synchronized
  fun done() {
    running = null
  }
}

/**
 * L'IA du téléphone (ADR-171) : LiteRT-LM, le moteur libre de Google, et un seul modèle à la fois.
 *
 * - Le modèle reste en mémoire entre deux messages ; `close` la rend.
 * - Tant que la conversation continue, le moteur garde ce qu'il a déjà lu : seul le nouveau message est lu.
 * - Rien ici ne touche au réseau ni au journal du téléphone.
 *
 * Tout est appelé depuis un seul fil (`BrainPlugin`), sauf `Job.stop`.
 */
@OptIn(ExperimentalApi::class)
class Brain {
  private class Talk(val conversation: Conversation, val said: List<Said>)

  private var engine: Engine? = null
  private var setup: Setup? = null
  private var talk: Talk? = null

  fun answer(job: Job, wanted: Setup, messages: List<Said>, maxTokens: Int, onText: (String) -> Unit): Answer {
    require(messages.lastOrNull()?.role == "user") { "la conversation doit finir par ton message" }
    val loadMs = open(wanted)
    val asked = System.nanoTime()
    val conversation = follow(messages)
    // Oubliée tant que la réponse n'est pas finie : une réponse coupée laisse le moteur au milieu d'une phrase.
    talk = null
    val text = StringBuilder()
    var first = 0L
    var reason: String? = null
    val finished = CompletableFuture<Throwable?>()
    val callback =
      object : MessageCallback {
        override fun onMessage(message: Message) {
          reason = message.finishReason ?: reason
          val delta = message.contents.contents.filterIsInstance<Content.Text>().joinToString("") { it.text }
          if (delta.isEmpty()) return
          if (first == 0L) first = System.nanoTime()
          text.append(delta)
          onText(delta)
        }

        override fun onDone() {
          finished.complete(null)
        }

        override fun onError(throwable: Throwable) {
          finished.complete(throwable)
        }
      }
    try {
      val started = job.start(conversation) { conversation.sendMessageStream(readable(messages.last().content), callback, maxOutputToken = maxTokens) }
      val problem = if (started) finished.get() else null
      job.done()
      val stopped = job.stopped
      if (stopped == null && problem != null) throw problem
      val info = if (started && problem == null) conversation.getBenchmarkInfo() else null
      val end = stopped ?: if (reason == "max_tokens" || (info?.lastDecodeTokenCount ?: 0) >= maxTokens) "length" else "stop"
      if (end == "stop") talk = Talk(conversation, messages + Said("assistant", text.toString()))
      return Answer(
        end,
        loadMs,
        if (first == 0L) 0 else (first - asked) / 1_000_000,
        info?.lastPrefillTokenCount ?: 0,
        info?.lastDecodeTokenCount ?: 0,
        info?.lastPrefillTokensPerSecond ?: 0.0,
        info?.lastDecodeTokensPerSecond ?: 0.0,
      )
    } finally {
      job.done()
      if (talk == null) conversation.close()
    }
  }

  /** Rend la mémoire. Le prochain message rechargera le modèle. */
  fun close() {
    talk?.conversation?.close()
    talk = null
    engine?.close()
    engine = null
    setup = null
  }

  /** Charge le modèle s'il ne l'est pas déjà, et renvoie le temps pris. */
  private fun open(wanted: Setup): Long {
    if (setup == wanted) return 0
    close()
    val started = System.nanoTime()
    // Compte les mots lus et écrits et leur vitesse : c'est ce que montre « Mesurer la vitesse ».
    ExperimentalFlags.enableBenchmark = true
    val next =
      Engine(
        EngineConfig(
          modelPath = wanted.model,
          backend = if (wanted.gpu) Backend.GPU() else Backend.CPU(),
          maxNumTokens = wanted.contextTokens,
          cacheDir = wanted.cache,
        )
      )
    next.initialize()
    engine = next
    setup = wanted
    return (System.nanoTime() - started) / 1_000_000
  }

  /** La conversation en cours si ce message en est la suite, sinon une nouvelle, qui relira tout. */
  private fun follow(messages: List<Said>): Conversation {
    val before = messages.dropLast(1)
    talk?.let {
      if (continues(it.said, before)) return it.conversation
      it.conversation.close()
      talk = null
    }
    val system = before.filter { it.role == "system" }.joinToString("\n\n") { it.content }
    return engine!!.createConversation(
      ConversationConfig(
        systemInstruction = if (system.isEmpty()) null else Contents.of(readable(system)),
        initialMessages = before.filter { it.role != "system" }.map { if (it.role == "assistant") Message.model(readable(it.content)) else Message.user(readable(it.content)) },
      )
    )
  }

  companion object {
    /**
     * Le texte sans ses émojis. LiteRT-LM 0.21 les lit mal (en Java, un émoji fait deux caractères), et ferme
     * alors toute l'application au lieu de le dire. Rien d'autre n'est perdu : accents, ’, «, → et … passent.
     */
    fun readable(text: String): String {
      val kept = text.filterNot(Char::isSurrogate)
      return if (kept.isBlank() && text.isNotBlank()) "(un émoji)" else kept
    }

    /**
     * Ce que le moteur a déjà lu est-il le début de cette conversation ? La page garde les réponses sans leurs
     * espaces de fin, et tes messages sans le rappel que Forge ajoute après une ligne vide.
     */
    fun continues(read: List<Said>, before: List<Said>): Boolean =
      read.size == before.size &&
        read.zip(before).all { (a, b) ->
          a.role == b.role && (a.content.trim() == b.content.trim() || (a.role == "user" && a.content.startsWith(b.content + "\n\n")))
        }
  }
}
