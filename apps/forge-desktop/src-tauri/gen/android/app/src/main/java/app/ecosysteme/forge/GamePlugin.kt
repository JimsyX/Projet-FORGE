package app.ecosysteme.forge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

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

/** Une nouvelle version à remettre à un jeu installé : son application, et le .zip à lui donner (16-2). */
@InvokeArg
class GameParcel {
  lateinit var app: String
  lateinit var path: String
}

/**
 * ▶ Jouer un jeu web dans Forge installé sur Android (15-1e) : ouvre l'écran du jeu.
 *
 * Ce greffon n'est appelé que par le backend Rust (`web_game::open`, `web_game::send`). La page web ne peut pas l'appeler :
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

  /**
   * « Mettre à jour le jeu » : le jeu installé reçoit le droit de lire ce fichier, et lui seul. Il demande à la
   * personne, puis répond ; Android lui dit, lui, que c'est bien Forge qui envoie.
   */
  @Command
  fun send(invoke: Invoke) {
    val parcel = invoke.parseArgs(GameParcel::class.java)
    val file = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(parcel.path))
    val intent = Intent("app.ecosysteme.forge.action.UPDATE_GAME")
      .setPackage(parcel.app)
      .setDataAndType(file, "application/zip")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    activity.runOnUiThread {
      try {
        startActivityForResult(invoke, intent, "sent")
      } catch (e: ActivityNotFoundException) {
        invoke.resolve(JSObject().put("state", "absent"))
      }
    }
  }

  @ActivityCallback
  fun sent(invoke: Invoke, result: ActivityResult) {
    invoke.resolve(JSObject().put("state", if (result.resultCode == Activity.RESULT_OK) "done" else "refused"))
  }
}
