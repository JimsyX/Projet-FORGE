package app.ecosysteme.forge

import android.annotation.SuppressLint
import android.app.ActivityManager.TaskDescription
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

private const val TAG = "ForgeJeu"
/** Les lignes de la page recopiées dans le journal d'Android (lues par la vérification sur émulateur). */
private const val LOG_PREFIX = "forge-lecteur:"
/** Le temps laissé au jeu pour garder sa partie quand on le ferme. */
private const val LEAVE_MS = 1200L
private const val LOOK_MS = 60L

/**
 * L'écran d'un jeu web dans Forge installé (15-1e).
 *
 * Le code du jeu vient d'ailleurs : il ne doit rien pouvoir demander à Forge. Tauri donne son pont à tous les
 * cadres de sa page ; cet écran est donc un simple navigateur, **sans pont**, qui ne reçoit que deux pages
 * (`jeu.html`, et la boîte fermée où tourne le jeu). Toute autre adresse est refusée, Internet compris.
 *
 * Il a l'adresse de Forge : c'est ainsi que `jeu.html` (écrite par Forge) retrouve le jeu et sa progression
 * dans l'armoire de l'appareil. Le jeu, lui, est dans un cadre isolé, sans adresse : il ne voit pas cette armoire.
 */
class GameActivity : ComponentActivity() {
  companion object {
    /** Ce que Forge vient de demander d'ouvrir. Perdu si Android arrête l'application : l'écran se ferme alors. */
    var opening: GameOpening? = null
  }

  private lateinit var web: WebView
  private var leaving = false

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(saved: Bundle?) {
    super.onCreate(saved)
    val game = opening
    if (game == null) {
      finish()
      return
    }
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    @Suppress("DEPRECATION")
    setTaskDescription(TaskDescription(game.name))

    web = WebView(this)
    web.setBackgroundColor(Color.BLACK)
    web.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setSupportZoom(false)
      // Un appui sur une manette ne compte pas comme un geste : le son serait refusé (14n-3).
      mediaPlaybackRequiresUserGesture = false
    }
    web.webViewClient = OnlyItsPages(game)
    web.webChromeClient = Journal()

    val root = FrameLayout(this)
    root.setBackgroundColor(Color.BLACK)
    root.addView(web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    fillScreen(root)
    setContentView(root)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = leave()
    })
    web.requestFocus()
    lookForGamepads()
    web.loadUrl("${game.origin}/jeu.html?projet=${game.project}")
  }

  /** Tout l'écran, jusqu'à la caméra : un jeu web ne sait pas l'éviter, il est donc placé à côté. */
  private fun fillScreen(root: FrameLayout) {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    if (Build.VERSION.SDK_INT >= 28) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) {
          WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        } else {
          WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
      }
    }
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val edges = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemBars())
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(edges.left, edges.top, edges.right, maxOf(edges.bottom, keyboard.bottom))
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWindowFocusChanged(focus: Boolean) {
    super.onWindowFocusChanged(focus)
    if (!focus) return
    // Barres du système cachées ; un glissement du bord les montre un instant.
    WindowCompat.getInsetsController(window, window.decorView).apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
  }

  /** « Retour » : le jeu garde sa partie, puis l'écran se ferme et Forge réapparaît. */
  private fun leave() {
    if (leaving) return
    leaving = true
    web.evaluateJavascript("window.ecoFermer && window.ecoFermer()", null)
    val until = SystemClock.uptimeMillis() + LEAVE_MS
    fun look() {
      if (isFinishing || isDestroyed) return
      web.evaluateJavascript("document.documentElement.dataset.ferme || ''") { answer ->
        if (answer == "\"oui\"") Log.i(TAG, "jeu web fermé, partie gardée")
        if (answer == "\"oui\"" || SystemClock.uptimeMillis() > until) finish() else web.postDelayed({ look() }, LOOK_MS)
      }
    }
    look()
    // Un jeu bloqué dans un calcul sans fin ne répond plus : l'écran se ferme quand même.
    web.postDelayed({ finish() }, LEAVE_MS * 2)
  }

  /** La WebView ne cherche les manettes qu'au premier geste de manette : un geste vide le fait dès l'ouverture (14n-3). */
  private fun lookForGamepads() {
    val now = SystemClock.uptimeMillis()
    val rest = MotionEvent.obtain(now, now, MotionEvent.ACTION_MOVE, 0f, 0f, 0)
    rest.source = InputDevice.SOURCE_JOYSTICK
    web.onGenericMotionEvent(rest)
    rest.recycle()
  }

  /** Un bouton de manette que la page n'a pas pris deviendrait une autre touche (B : « retour ») : il s'arrête ici. */
  @SuppressLint("RestrictedApi")
  override fun dispatchKeyEvent(event: KeyEvent): Boolean = super.dispatchKeyEvent(event) || KeyEvent.isGamepadButton(event.keyCode)

  /** L'écran passe derrière : le jeu est dit caché, il se tait, et sa partie est gardée. */
  override fun onPause() {
    if (::web.isInitialized) web.onPause()
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    if (::web.isInitialized) web.onResume()
  }

  override fun onDestroy() {
    if (::web.isInitialized) {
      (web.parent as? FrameLayout)?.removeView(web)
      web.destroy()
    }
    super.onDestroy()
  }

  /** Ne sert que les deux pages données par Forge ; tout le reste (Internet compris) est refusé. */
  private class OnlyItsPages(private val game: GameOpening) : WebViewClient() {
    private fun pageAt(request: WebResourceRequest): GamePage? {
      val url = request.url
      if ("${url.scheme}://${url.authority}" != game.origin) return null
      return game.pages.firstOrNull { it.path == url.path }
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
      val page = if (request.method == "GET") pageAt(request) else null
      if (page == null) return WebResourceResponse("text/plain", "utf-8", 403, "Refuse", emptyMap(), ByteArray(0).inputStream())
      val headers = mapOf("Content-Security-Policy" to page.rule, "Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff")
      return WebResourceResponse("text/html", "utf-8", 200, "OK", headers, page.text.toByteArray().inputStream())
    }

    /** Aucun départ vers une autre adresse. */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = pageAt(request) == null

    /** Le navigateur s'est arrêté (plus de mémoire) : l'écran du jeu se ferme, Forge reste. */
    override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
      Log.w(TAG, "le navigateur du jeu s'est arrêté")
      (view.context as? GameActivity)?.finish()
      return true
    }
  }

  /** Au journal d'Android : seulement les lignes du lecteur et les erreurs. */
  private class Journal : WebChromeClient() {
    override fun onConsoleMessage(message: ConsoleMessage): Boolean {
      val text = message.message() ?: return true
      if (text.startsWith(LOG_PREFIX)) Log.i(TAG, text) else if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.w(TAG, text)
      return true
    }
  }
}
