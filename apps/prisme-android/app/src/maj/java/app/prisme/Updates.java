package app.prisme;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Télécharger et installer une version. Trois verrous avant qu'Android te demande ton accord : l'empreinte du
 * fichier, la signature (la même clé que cette application), et le nom attendu. Jamais une version plus ancienne.
 */
final class Updates {
    private static final int MAX_LIST = 100_000;

    private Updates() {}

    static List<Release> list() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = open("prisme-update.json")) {
            byte[] buffer = new byte[8192];
            for (int n; (n = in.read(buffer)) > 0; ) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_LIST) throw new IOException("La liste des versions est trop grande.");
            }
        }
        return Release.read(out.toString(StandardCharsets.UTF_8.name()));
    }

    private static InputStream open(String file) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(BuildConfig.SOURCE + file).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(30_000);
        c.setUseCaches(false);
        // Rien sur toi ni sur ton téléphone dans la demande.
        c.setRequestProperty("User-Agent", "Prisme");
        try {
            int code = c.getResponseCode();
            if (code == 404) throw new IOException("Rien n'est encore publié ici, ou le dépôt n'est plus public.");
            if (code != 200) throw new IOException("Le site des versions répond mal (" + code + "). Réessaie plus tard.");
            return c.getInputStream();
        } catch (UnknownHostException e) {
            throw new IOException("Pas d'Internet pour l'instant.");
        }
    }

    /** Télécharge, vérifie, puis confie à Android, qui te demande ton accord. À lancer hors de l'écran. */
    static void install(Context c, Release r, Consumer<Integer> progress) throws Exception {
        File apk = new File(c.getCacheDir(), "maj.apk");
        try {
            download(r, apk, progress);
            check(c, r, apk);
            send(c, r, apk);
        } finally {
            apk.delete();
        }
    }

    private static void download(Release r, File apk, Consumer<Integer> progress) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        long done = 0;
        int shown = -1;
        try (InputStream in = open(r.file()); OutputStream out = new FileOutputStream(apk)) {
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) {
                done += n;
                if (done > r.bytes()) break;
                sha.update(buffer, 0, n);
                out.write(buffer, 0, n);
                int percent = (int) (done * 100 / r.bytes());
                if (percent != shown) progress.accept(shown = percent);
            }
        }
        if (done != r.bytes() || !hex(sha.digest()).equals(r.sha256())) throw new IOException("Le fichier reçu n'est pas celui qui a été publié. Rien n'a été installé.");
    }

    private static void check(Context c, Release r, File apk) throws Exception {
        PackageManager pm = c.getPackageManager();
        int flag = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo got = pm.getPackageArchiveInfo(apk.getPath(), flag);
        if (got == null || !got.packageName.equals(r.id())) throw new IOException("Ce fichier n'est pas l'application attendue. Rien n'a été installé.");
        long build = Build.VERSION.SDK_INT >= 28 ? got.getLongVersionCode() : got.versionCode;
        if (build < Apps.build(c, r.id())) throw new IOException("Ce fichier est plus ancien que ta version. Rien n'a été installé.");
        Set<String> mine = signers(pm.getPackageInfo(c.getPackageName(), flag));
        if (mine.isEmpty() || !mine.equals(signers(got))) throw new IOException("Ce fichier n'est pas signé avec la clé de Prisme. Rien n'a été installé.");
    }

    private static Set<String> signers(PackageInfo p) {
        Signature[] list = Build.VERSION.SDK_INT >= 28 ? (p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners()) : p.signatures;
        Set<String> out = new HashSet<>();
        if (list != null) Arrays.stream(list).forEach(s -> out.add(s.toCharsString()));
        return out;
    }

    private static void send(Context c, Release r, File apk) throws IOException {
        PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(r.id());
        params.setSize(apk.length());
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("base", 0, apk.length())) {
                byte[] buffer = new byte[65536];
                for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
                session.fsync(out);
            }
            Intent answer = new Intent(c, Answer.class).putExtra("nom", Apps.find(r.id()) == null ? r.id() : Apps.find(r.id()).name());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            session.commit(PendingIntent.getBroadcast(c, id, answer, flags).getIntentSender());
        } catch (IOException | RuntimeException e) {
            installer.abandonSession(id);
            throw e;
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder();
        for (byte b : bytes) s.append(String.format("%02x", b));
        return s.toString();
    }

    /** La réponse d'Android. Fermée aux autres applications (`exported=false`) : elles ne peuvent rien lui faire ouvrir. */
    public static final class Answer extends BroadcastReceiver {
        static Consumer<String> listener = s -> {};

        @Override
        public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (ask != null) c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            }
            String name = i.getStringExtra("nom");
            listener.accept(switch (status) {
                case PackageInstaller.STATUS_SUCCESS -> name + " est installé.";
                case PackageInstaller.STATUS_FAILURE_ABORTED -> "Installation de " + name + " annulée.";
                case PackageInstaller.STATUS_FAILURE_STORAGE -> "Pas assez de place pour " + name + ".";
                case PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
                    name + " ne peut pas remplacer celle du téléphone : elle est signée avec une autre clé. Désinstalle l'ancienne d'abord (ce qu'elle contient sera effacé).";
                default -> "Android a refusé d'installer " + name + ".";
            });
        }
    }
}
