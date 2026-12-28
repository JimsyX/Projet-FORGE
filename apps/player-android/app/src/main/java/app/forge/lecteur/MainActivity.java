package app.forge.lecteur;

import android.annotation.TargetApi;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.DisplayCutout;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebBackForwardList;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Le lecteur de Forge pour Android (14h) : une page web servie depuis l'APK, sans réseau.
 *
 * <p>En clair : l'application montre Boreal (la ludothèque et le lecteur de jeux de Forge). Quand un
 * jeu est rangé dans l'APK ({@code assets/web/jeu.forgejeu}, ajouté par Forge en publiant), elle
 * s'ouvre directement sur ce jeu, en plein écran. Un jeu web (15-2), dont le code vient d'ailleurs, s'ouvre
 * dans une boîte fermée, sans Boreal ni pont vers Android ({@link WebGame}).
 *
 * <p>Sécurité : seuls les fichiers de l'APK sont servis ({@code https://appassets.androidplatform.net/},
 * l'adresse réservée à cet usage) ; toute autre adresse est refusée ; aucune permission Android.
 */
public final class MainActivity extends Activity {
    static final String TAG = "ForgeLecteur";
    private static final String HOST = "appassets.androidplatform.net";
    private static final String ORIGIN = "https://" + HOST + "/";
    private static final String GAME = "web/jeu.forgejeu";
    private static final int PICK_FILE = 1;
    private static final int MAX_PHOTO_BYTES = 8 * 1024 * 1024;
    /** À partir de ce petit côté (en dp), l'écran est celui d'une tablette ou d'un pliable ouvert. */
    private static final int LARGE_SCREEN_DP = 600;
    /** Les lignes de la page recopiées dans le journal d'Android (lues par la vérification sur émulateur). */
    private static final String LOG_PREFIX = "forge-lecteur:";
    private static final Map<String, String> TYPES = new HashMap<>();

    static {
        TYPES.put("html", "text/html");
        TYPES.put("js", "text/javascript");
        TYPES.put("mjs", "text/javascript");
        TYPES.put("css", "text/css");
        TYPES.put("json", "application/json");
        TYPES.put("wasm", "application/wasm");
        TYPES.put("png", "image/png");
        TYPES.put("jpg", "image/jpeg");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("ico", "image/x-icon");
        TYPES.put("woff2", "font/woff2");
        TYPES.put("forgejeu", "application/zip");
        TYPES.put("forgeweb", "application/zip");
    }

    private WebView web;
    private ValueCallback<Uri[]> pendingPick;
    private boolean singleGame;
    /** Le jeu rangé dans l'APK est un jeu web. */
    private WebGame webGame;
    /**
     * Un mot de passe neuf à chaque ouverture, donné à la seule page de l'application. Android offre le pont
     * à tous les cadres, donc aussi à celui d'un jeu web (15-1) : sans ce mot, il ne range aucune photo.
     */
    private final String bridgeKey = UUID.randomUUID().toString();
    /** Ce que l'appareil cache sur les bords du jeu : haut, droite, bas, gauche, en pixels de la page. */
    private volatile String edges = "0 0 0 0";

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        webGame = WebGame.in(getAssets());
        singleGame = webGame != null || exists(GAME);
        if (singleGame) {
            // Un jeu : écran allumé, plein écran, jusque sous la caméra (14o).
            chooseOrientation(getResources().getConfiguration());
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            drawEverywhere();
        }
        web = new WebView(this);
        web.setBackgroundColor(singleGame ? Color.BLACK : Color.rgb(0x0b, 0x10, 0x20));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        // Un appui sur une manette ne compte pas comme un geste pour la WebView : elle refuserait le son à qui
        // joue sans toucher l'écran (14n-3). Les pages sont celles de l'APK, et attendent elles-mêmes un geste.
        settings.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new LocalOnly());
        web.setWebChromeClient(new Chrome());
        if (webGame == null) web.addJavascriptInterface(new Bridge(), "ForgeAndroid");
        // Depuis Android 15, l'application dessine sous les barres du système : la page est placée
        // entre elles. Un jeu, lui, prend tout l'écran : la page apprend ce qui est caché, et en écarte
        // ses boutons. Un jeu web ne sait pas l'éviter : il est placé à côté.
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(singleGame ? Color.BLACK : Color.rgb(0x0b, 0x10, 0x20));
        root.addView(web);
        if (webGame != null) {
            root.setOnApplyWindowInsetsListener(MainActivity::placeBeside);
        } else if (singleGame) {
            root.setOnApplyWindowInsetsListener((v, insets) -> tellEdges(insets));
        } else if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        // La manette parle à la vue choisie : la page, dès l'ouverture, sans toucher l'écran.
        web.requestFocus();
        lookForGamepads();
        if (singleGame) hideSystemBars();
        // « Retour » : depuis Android 13, par un rappel (onBackPressed n'est plus appelé à partir d'Android 16).
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        // Activité recréée par Android : la page reprend où elle en était. Si elle n'avait pas encore
        // commencé à s'ouvrir (recréation juste après le lancement), il n'y a rien à reprendre : on
        // l'ouvre, sinon l'écran resterait vide pour toujours (vu sur l'émulateur, 14i).
        WebBackForwardList restored = saved == null ? null : web.restoreState(saved);
        boolean resumed = restored != null && restored.getSize() > 0;
        if (!resumed) web.loadUrl(ORIGIN + (webGame != null ? WebGame.PAGE : "index.html"));
        if (saved != null) Log.i(TAG, "activité recréée : page " + (resumed ? "reprise" : "rouverte"));
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    /**
     * L'écran change (tourné, plié, partagé) : l'application continue, et la page se refait à la nouvelle
     * taille (14o). Le manifeste liste ces changements ; pour un autre, Android recréerait l'écran.
     */
    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        if (!singleGame) return;
        chooseOrientation(now);
        // La finesse de l'écran a pu changer : les bords se comptent en pixels de la page.
        web.requestApplyInsets();
    }

    @Override
    public void onMultiWindowModeChanged(boolean shared, Configuration now) {
        super.onMultiWindowModeChanged(shared, now);
        if (singleGame) chooseOrientation(now);
    }

    /**
     * Un téléphone joue couché (un jeu web : comme son auteur l'a choisi). Une tablette, un pliable ouvert ou un écran partagé se tiennent comme le
     * joueur veut (le réglage « rotation automatique » du téléphone est respecté).
     */
    private void chooseOrientation(Configuration now) {
        boolean free = isInMultiWindowMode() || now.smallestScreenWidthDp >= LARGE_SCREEN_DP;
        int held = webGame != null ? webGame.orientation : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        int wanted = free ? ActivityInfo.SCREEN_ORIENTATION_FULL_USER : held;
        if (getRequestedOrientation() != wanted) setRequestedOrientation(wanted);
        Log.i(TAG, "écran : " + now.screenWidthDp + "×" + now.screenHeightDp + " dp, " + (free ? "libre" : webGame != null ? webGame.held : "couché")
                + (isInMultiWindowMode() ? ", partagé" : ""));
    }

    /** Le jeu se dessine jusqu'aux bords de l'écran, à côté de la caméra compris. */
    private void drawEverywhere() {
        if (Build.VERSION.SDK_INT < 28) return;
        WindowManager.LayoutParams window = getWindow().getAttributes();
        window.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        getWindow().setAttributes(window);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
    }

    /** Dit à la page ce que la caméra et les barres encore visibles (écran partagé) cachent du jeu. */
    @SuppressWarnings("deprecation")
    private WindowInsets tellEdges(WindowInsets insets) {
        int top = 0;
        int right = 0;
        int bottom = 0;
        int left = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            Insets hidden = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            top = hidden.top;
            right = hidden.right;
            bottom = hidden.bottom;
            left = hidden.left;
        } else if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
            DisplayCutout camera = insets.getDisplayCutout();
            top = camera.getSafeInsetTop();
            right = camera.getSafeInsetRight();
            bottom = camera.getSafeInsetBottom();
            left = camera.getSafeInsetLeft();
        }
        float px = getResources().getDisplayMetrics().density;
        edges = String.format(Locale.ROOT, "%.1f %.1f %.1f %.1f", top / px, right / px, bottom / px, left / px);
        web.evaluateJavascript("window.forgeEdges && window.forgeEdges()", null);
        // Compté une seule fois : une WebView récente l'ajouterait elle-même à la page.
        return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : insets.consumeSystemWindowInsets();
    }

    /** La page se place à côté de la caméra, des barres encore visibles et du clavier. */
    @SuppressWarnings("deprecation")
    private static WindowInsets placeBeside(View root, WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) {
            Insets hidden = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            root.setPadding(hidden.left, hidden.top, hidden.right, hidden.bottom);
            return WindowInsets.CONSUMED;
        }
        DisplayCutout camera = Build.VERSION.SDK_INT >= 28 ? insets.getDisplayCutout() : null;
        if (camera == null) root.setPadding(0, 0, 0, 0);
        else root.setPadding(camera.getSafeInsetLeft(), camera.getSafeInsetTop(), camera.getSafeInsetRight(), camera.getSafeInsetBottom());
        return insets.consumeSystemWindowInsets();
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus && singleGame) hideSystemBars();
    }

    /** Un jeu prend tout l'écran : barres du système cachées (un glissement du bord les montre un instant). */
    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) {
                bars.hide(WindowInsets.Type.systemBars());
                bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
            return;
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /** La page décide d'abord (fermer le jeu, revenir à la ludothèque) ; sinon l'application se ferme. */
    private void back() {
        if (webGame != null) {
            webGame.leave(this, web);
            return;
        }
        web.evaluateJavascript("window.forgeBack ? String(window.forgeBack()) : 'false'", value -> {
            if (!"\"true\"".equals(value)) finish();
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    /**
     * La WebView ne cherche les manettes qu'au premier geste de manette reçu, et une page ne voit pas un
     * bouton déjà enfoncé quand sa manette est découverte : le premier appui du joueur ne ferait rien (vu
     * sur l'émulateur, 14n-3). Un geste vide (sticks au repos) la fait chercher dès l'ouverture.
     */
    private void lookForGamepads() {
        long now = SystemClock.uptimeMillis();
        MotionEvent rest = MotionEvent.obtain(now, now, MotionEvent.ACTION_MOVE, 0, 0, 0);
        rest.setSource(InputDevice.SOURCE_JOYSTICK);
        // Donné directement : pas encore affichée, la page ne recevrait pas un geste envoyé par la fenêtre.
        web.onGenericMotionEvent(rest);
        rest.recycle();
    }

    /**
     * Les boutons d'une manette (14n-3) : la page les lit. Si elle n'en prend pas un, Android le changerait
     * en une autre touche (B devient « retour », et fermerait le jeu) : il s'arrête ici.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        return super.dispatchKeyEvent(event) || KeyEvent.isGamepadButton(event.getKeyCode());
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILE && pendingPick != null) {
            pendingPick.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pendingPick = null;
            return;
        }
        super.onActivityResult(request, result, data);
    }

    /**
     * L'application passe derrière (14j) : la page est dite cachée, et le jeu se tait (la musique
     * ne continue pas en arrière-plan) ; elle reprend au retour.
     */
    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private boolean exists(String asset) {
        try (InputStream in = getAssets().open(asset)) {
            return in != null;
        } catch (IOException e) {
            return false;
        }
    }

    private static WebResourceResponse refused() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(403, "Refuse");
        return r;
    }

    /** Ne sert que les fichiers de l'APK ; tout le reste (Internet compris) est refusé. */
    private final class LocalOnly extends WebViewClient {
        /** Appelé pour la page elle-même, jamais pour un cadre ; et le programme donné ne s'exécute que chez elle. */
        @Override
        public void onPageFinished(WebView view, String url) {
            if (webGame == null && url != null && url.startsWith(ORIGIN)) view.evaluateJavascript("window.forgeBridgeKey='" + bridgeKey + "'", null);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!"https".equals(url.getScheme()) || !HOST.equals(url.getHost()) || !"GET".equals(request.getMethod())) return refused();
            String path = url.getPath() == null || url.getPath().equals("/") ? "/index.html" : url.getPath();
            if (path.contains("..") || path.contains("\\")) return refused();
            if (webGame != null && !WebGame.serves(path)) return refused();
            String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
            String type = TYPES.containsKey(ext) ? TYPES.get(ext) : "application/octet-stream";
            try {
                InputStream in = getAssets().open("web" + path);
                WebResourceResponse r = new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, in);
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-cache");
                headers.put("X-Content-Type-Options", "nosniff");
                r.setResponseHeaders(headers);
                return r;
            } catch (IOException e) {
                WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                r.setStatusCodeAndReasonPhrase(404, "Absent");
                return r;
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            // Aucune navigation hors du lecteur.
            Uri url = request.getUrl();
            return !HOST.equals(url.getHost()) || (webGame != null && !WebGame.serves(url.getPath()));
        }

        /** Un jeu web trop lourd pour l'appareil arrête le navigateur, pas toute l'application avec un message d'erreur. */
        @Override
        @TargetApi(26)
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (webGame == null) return false;
            Log.w(TAG, "le navigateur du jeu s'est arrêté");
            finish();
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage message) {
            // Au journal d'Android : seulement les lignes du lecteur et les erreurs (rien d'autre de la page).
            String text = message.message();
            if (text != null && text.startsWith(LOG_PREFIX)) Log.i(TAG, text);
            else if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.w(TAG, text);
            return true;
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingPick != null) pendingPick.onReceiveValue(null);
            pendingPick = callback;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("*/*");
            try {
                startActivityForResult(Intent.createChooser(pick, null), PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                pendingPick = null;
                return false;
            }
        }
    }

    /** Le dossier des photos : le nom de l'application (« BoréalFX », ou le nom du jeu publié). */
    private String folder() {
        String label = String.valueOf(getApplicationInfo().loadLabel(getPackageManager()));
        String clean = label.replaceAll("[^\\p{L}\\p{N} _-]", "").trim();
        return clean.isEmpty() ? "Forge" : clean.length() > 40 ? clean.substring(0, 40).trim() : clean;
    }

    /** Ce que la page peut demander à Android (et rien d'autre). */
    private final class Bridge {
        @JavascriptInterface
        public boolean hasEmbeddedGame() {
            return singleGame;
        }

        /** Ce que l'appareil cache sur les bords du jeu : « haut droite bas gauche », en pixels de la page. */
        @JavascriptInterface
        public String edges() {
            return edges;
        }

        /** Enregistre une photo du jeu (PNG en base64) dans les images du téléphone. */
        @JavascriptInterface
        public String saveImage(String base64, String name, String key) {
            if (!bridgeKey.equals(key)) return "La photo est refusée.";
            byte[] png;
            try {
                png = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                return "La photo est illisible.";
            }
            if (png.length > MAX_PHOTO_BYTES || png.length < 8 || png[1] != 'P' || png[2] != 'N' || png[3] != 'G') return "La photo est refusée.";
            String file = name.replaceAll("[^\\p{L}\\p{N} ._-]", "_");
            if (file.isEmpty() || file.length() > 100) file = "photo";
            if (!file.endsWith(".png")) file += ".png";
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, file);
                    values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + folder());
                    Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "La photo n'a pas pu être enregistrée.";
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) return "La photo n'a pas pu être enregistrée.";
                        out.write(png);
                    }
                    return "Photo enregistrée dans Images › " + folder() + ".";
                }
                File dir = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                if (dir == null) return "La photo n'a pas pu être enregistrée.";
                File target = new File(dir, file);
                try (OutputStream out = new FileOutputStream(target)) {
                    out.write(png);
                }
                return "Photo enregistrée : " + target.getPath();
            } catch (IOException | SecurityException e) {
                return "La photo n'a pas pu être enregistrée.";
            }
        }
    }
}
