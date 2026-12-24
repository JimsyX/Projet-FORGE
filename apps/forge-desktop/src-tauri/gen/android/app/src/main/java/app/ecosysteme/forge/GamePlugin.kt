package app.ecosysteme.forge

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

/** Une des deux pages de l'écran du jeu, avec la règle qui dit qui peut la montrer dans un cadre. */
@InvokeArg
class GamePage {
  lateinit var path: String
  lateinit var rule: String
  lateinit var text: String
}

@InvokeArg
class GameOpening {
  lateinit var origin: String
  lateinit var project: String
  lateinit var name: String
  lateinit var pages: Array<GamePage>
}

/**
 * ▶ Jouer un jeu web dans Forge installé sur Android (15-1e) : ouvre l'écran du jeu.
 *
 * Ce greffon n'est appelé que par le backend Rust (`web_game::open`). La page web ne peut pas l'appeler :
 * aucune capacité ne lui en donne le droit (`capabilities/main.json`).
 */
@TauriPlugin
class GamePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun open(invoke: Invoke) {
    val opening = invoke.parseArgs(GameOpening::class.java)
    activity.runOnUiThread {
      GameActivity.opening = opening
      activity.startActivity(Intent(activity, GameActivity::class.java))
      invoke.resolve()
    }
  }
}
