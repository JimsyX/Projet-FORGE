package app.forge.lecteur;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.content.res.AssetManager;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;

/**
 * Un jeu web rangé dans l'APK (15-2) : {@code assets/web/jeu.forgeweb}, ajouté par Forge en publiant.
 *
 * <p>Son code vient d'ailleurs. L'application n'ouvre donc pas Boreal, mais une page qui ne sait que mettre
 * ce jeu dans sa boîte fermée ({@code packages/web-app}). Elle n'a que trois fichiers, et aucun pont vers
 * Android : le jeu ne peut rien demander au téléphone.
 */
final class WebGame {
    static final String PAGE = "jeu-web.html";
    private static final String FILE = "web/jeu.forgeweb";
    private static final String SCREEN = "web/ecran.txt";
    private static final List<String> SERVED = Arrays.asList("/" + PAGE, "/boite.html", "/jeu.forgeweb");
    /** Le temps laissé au jeu pour garder sa partie ; il répond presque toujours bien avant. */
    private static final long LEAVE_MS = 1200;
    private static final long LOOK_MS = 60;

    /** Le sens de l'écran d'un téléphone, et son nom dans le journal. */
    final int orientation;
    final String held;
    private boolean leaving;

    private WebGame(String screen) {
        switch (screen) {
            case "debout":
                orientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
                held = "debout";
                break;
            case "libre":
                orientation = ActivityInfo.SCREEN_ORIENTATION_FULL_USER;
                held = "libre";
                break;
            default:
                orientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
                held = "couché";
        }
    }

    /** Le jeu web de cette application, ou {@code null}. */
    static WebGame in(AssetManager assets) {
        try (InputStream game = assets.open(FILE)) {
            return new WebGame(screen(assets));
        } catch (IOException e) {
            return null;
        }
    }

    private static String screen(AssetManager assets) {
        try (InputStream in = assets.open(SCREEN)) {
            byte[] word = new byte[16];
            int read = in.read(word);
            return new String(word, 0, Math.max(read, 0), "UTF-8").trim();
        } catch (IOException e) {
            return "";
        }
    }

    /** La page, la boîte et le jeu ; tout autre fichier de l'APK (Boreal) est refusé à cette page. */
    static boolean serves(String path) {
        return SERVED.contains(path);
    }

    /** « Retour » : le jeu garde sa partie, puis l'application se ferme. */
    void leave(Activity app, WebView web) {
        if (leaving) return;
        leaving = true;
        web.evaluateJavascript("window.ecoFermer && window.ecoFermer()", null);
        look(app, web, SystemClock.uptimeMillis() + LEAVE_MS);
        // Un jeu bloqué dans un calcul sans fin ne répond plus : l'application se ferme quand même.
        web.postDelayed(app::finish, LEAVE_MS * 2);
    }

    private void look(Activity app, WebView web, long until) {
        if (app.isFinishing() || app.isDestroyed()) return;
        web.evaluateJavascript("document.documentElement.dataset.ferme || ''", answer -> {
            boolean kept = "\"oui\"".equals(answer);
            if (kept) Log.i(MainActivity.TAG, "jeu web fermé, partie gardée");
            if (kept || SystemClock.uptimeMillis() > until) app.finish();
            else web.postDelayed(() -> look(app, web, until), LOOK_MS);
        });
    }
}
