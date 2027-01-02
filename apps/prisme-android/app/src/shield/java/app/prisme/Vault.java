package app.prisme;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Le coffre de Shield : le compte, chiffré par une clé que la puce du téléphone garde et ne rend jamais.
 * Ni ce compte ni sa clé ne passent par Internet.
 */
final class Vault {
    private static final String ALIAS = "prisme.compte";
    private static final int JOURNAL_MAX = 200;
    private static Vault one;

    private final Context context;
    private final AtomicFile file;
    private final AtomicFile journal;
    /** `null` : pas de compte. */
    private JSONObject account;
    /** Le fichier existe, mais ne s'ouvre pas : on le dit, et on n'écrit jamais par-dessus. */
    final String broken;

    static synchronized Vault of(Context c) {
        if (one == null) one = new Vault(c.getApplicationContext());
        return one;
    }

    private Vault(Context c) {
        context = c;
        file = new AtomicFile(new File(c.getFilesDir(), "compte.bin"));
        journal = new AtomicFile(new File(c.getFilesDir(), "journal.json"));
        String problem = null;
        if (file.getBaseFile().exists()) {
            try {
                account = new JSONObject(new String(open(file.readFully()), StandardCharsets.UTF_8));
            } catch (Exception e) {
                problem = "Le compte gardé ici ne s'ouvre plus (" + Screen.why(e) + ").";
            }
        }
        broken = problem;
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.getKey(ALIAS, null) instanceof SecretKey k) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return g.generateKey();
    }

    private byte[] open(byte[] sealed) throws GeneralSecurityException, IOException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, sealed, 0, 12));
        return c.doFinal(sealed, 12, sealed.length - 12);
    }

    /** Enregistre, puis seulement change ce qui est en mémoire : un échec ne laisse rien à moitié. */
    private void save(JSONObject next) throws IOException, GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] body = c.doFinal(next.toString().getBytes(StandardCharsets.UTF_8));
        byte[] all = Arrays.copyOf(c.getIV(), 12 + body.length);
        System.arraycopy(body, 0, all, 12, body.length);
        write(file, all);
        account = next;
    }

    private static void write(AtomicFile f, byte[] data) throws IOException {
        FileOutputStream out = f.startWrite();
        try {
            out.write(data);
            f.finishWrite(out);
        } catch (IOException e) {
            f.failWrite(out);
            throw e;
        }
    }

    private JSONObject copy() throws JSONException {
        return new JSONObject(account.toString());
    }

    synchronized boolean exists() {
        return account != null;
    }

    synchronized Account me() {
        return account == null ? null : new Account(account.optString("id"), account.optString("name"));
    }

    /** Crée le compte, avec le code que tu as choisi. Rend les codes de secours. */
    synchronized List<String> create(String name, String code) throws Exception {
        if (account != null || broken != null) throw new IOException("Il y a déjà un compte ici.");
        JSONObject a = lockWith(new JSONObject()
            .put("id", Codes.base32(Codes.random(15)))
            .put("name", name)
            // Servira à chiffrer ce que tes appareils s'échangeront. Elle ne sort d'ici que dans la copie de secours.
            .put("key", b64(Codes.random(32)))
            .put("apps", new JSONArray()), code);
        List<String> codes = recovery(a);
        save(a);
        note("Compte « " + name + " » créé");
        return codes;
    }

    /** On ne garde que l'empreinte de ton code. Le format 2 dit aux versions plus anciennes qu'elles ne savent pas le lire. */
    private static JSONObject lockWith(JSONObject a, String code) throws Exception {
        String weak = Codes.weak(code);
        if (weak != null) throw new IOException(weak);
        byte[] salt = Codes.random(16);
        a.remove("totp");
        a.remove("last");
        return a.put("format", 2).put("salt", b64(salt)).put("pin", Codes.pin(code, salt));
    }

    /** Ton compte a son propre code ; sinon, il attend encore celui d'une application d'authentification. */
    synchronized boolean ownCode() {
        return account != null && account.has("pin");
    }

    synchronized void change(String code) throws Exception {
        save(lockWith(copy(), code).put("backup", 0));
        note("Nouveau code Shield ; refais une copie de secours");
    }

    private static List<String> recovery(JSONObject a) throws Exception {
        List<String> codes = new ArrayList<>();
        JSONArray prints = new JSONArray();
        for (int i = 0; i < 8; i++) {
            String c = Codes.recovery();
            codes.add(c);
            prints.put(Codes.print(a.getString("id"), c));
        }
        a.put("recovery", prints);
        return codes;
    }

    /** Combien de secondes attendre après trop d'erreurs. */
    synchronized long wait_() {
        return account == null ? 0 : Math.max(0, account.optLong("until") - now());
    }

    /** La deuxième sécurité : ton code, ou un code de secours (qui ne sert qu'une fois). */
    synchronized boolean second(String typed) throws Exception {
        if (account == null || wait_() > 0) return false;
        JSONObject a = copy();
        boolean ok;
        if (a.has("pin")) ok = Codes.same(Codes.pin(typed.trim(), Base64.getDecoder().decode(a.getString("salt"))), a.getString("pin"));
        else {
            long step = Codes.match(Base64.getDecoder().decode(a.getString("totp")), typed, now(), a.optLong("last"));
            ok = step >= 0;
            if (ok) a.put("last", step);
        }
        if (!ok) {
            JSONArray left = new JSONArray(), all = a.getJSONArray("recovery");
            String print = Codes.print(a.getString("id"), typed);
            for (int i = 0; i < all.length(); i++) {
                if (!ok && all.getString(i).equals(print)) ok = true;
                else left.put(all.getString(i));
            }
            a.put("recovery", left);
            if (ok) note("Code de secours utilisé, il en reste " + left.length());
        }
        int fails = ok ? 0 : a.optInt("fails") + 1;
        a.put("fails", fails);
        // À partir de 5 erreurs : 30 s, 1 min, 2 min… jusqu'à une heure.
        if (fails >= 5) a.put("until", now() + Math.min(3600, 30L << Math.min(fails - 5, 7)));
        save(a);
        if (!ok) note("Code refusé");
        return ok;
    }

    synchronized int recoveryLeft() {
        return account == null ? 0 : account.optJSONArray("recovery").length();
    }

    synchronized List<String> newRecovery() throws Exception {
        JSONObject a = copy();
        List<String> codes = recovery(a);
        save(a);
        note("Nouveaux codes de secours ; les anciens ne marchent plus");
        return codes;
    }

    synchronized List<String> apps() {
        List<String> out = new ArrayList<>();
        JSONArray list = account == null ? null : account.optJSONArray("apps");
        for (int i = 0; list != null && i < list.length(); i++) out.add(list.optString(i));
        return out;
    }

    synchronized void allow(String id, boolean yes) throws Exception {
        List<String> list = apps();
        list.remove(id);
        if (yes) list.add(id);
        save(copy().put("apps", new JSONArray(list)));
        note((yes ? "Connexion acceptée : " : "Connexion retirée : ") + (Apps.find(id) == null ? id : Apps.find(id).name()));
    }

    synchronized boolean backedUp() {
        return account != null && account.optLong("backup") > 0;
    }

    /** Ce qui va dans la copie de secours, avant que ta phrase de passe la ferme. */
    byte[] plain() throws Exception {
        JSONObject a;
        synchronized (this) {
            a = copy();
        }
        // Les accords donnés aux applications restent sur ce téléphone.
        a.put("apps", new JSONArray());
        for (String k : new String[] {"fails", "until", "backup"}) a.remove(k);
        return a.toString().getBytes(StandardCharsets.UTF_8);
    }

    synchronized void backupDone() throws Exception {
        save(copy().put("backup", now()));
        note("Copie de secours enregistrée");
    }

    synchronized void restore(byte[] plain) throws Exception {
        if (account != null) throw new IOException("Il y a déjà un compte ici.");
        JSONObject a = new JSONObject(new String(plain, StandardCharsets.UTF_8));
        if (a.optString("app").equals("hope")) throw new IOException("C'est la copie de Hope : ouvre-la dans Hope, pas ici.");
        boolean locked = a.getInt("format") == 2 ? !a.getString("pin").isEmpty() && Base64.getDecoder().decode(a.getString("salt")).length == 16
            : a.getInt("format") == 1 && Base64.getDecoder().decode(a.getString("totp")).length >= 16;
        if (!locked || a.getString("id").isEmpty()) throw new IOException("Cette copie de secours n'est pas complète.");
        a.getJSONArray("recovery");
        // Une copie qui ne s'ouvre plus est mise de côté, jamais effacée.
        if (file.getBaseFile().exists() && !file.getBaseFile().renameTo(new File(context.getFilesDir(), "compte-abime-" + now() + ".bin"))) throw new IOException("L'ancien fichier n'a pas pu être mis de côté.");
        save(a.put("backup", now()).put("apps", new JSONArray()));
        one = null;
        note("Compte « " + a.getString("name") + " » retrouvé depuis la copie de secours");
    }

    /** Retire le compte de ce téléphone. L'écran ne le propose qu'après une copie de secours. */
    synchronized void forget() throws IOException {
        if (!backedUp()) throw new IOException("Fais d'abord une copie de secours.");
        file.delete();
        account = null;
        note("Compte retiré de ce téléphone");
    }

    synchronized void note(String what) {
        try {
            JSONArray old = notes(), list = new JSONArray();
            for (int i = Math.max(0, old.length() - JOURNAL_MAX + 1); i < old.length(); i++) list.put(old.get(i));
            list.put(new JSONObject().put("at", now()).put("what", what));
            write(journal, list.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            android.util.Log.e("shield", "journal : " + e.getClass().getSimpleName());
        }
    }

    synchronized JSONArray notes() {
        try {
            return new JSONArray(new String(journal.readFully(), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    static long now() {
        return System.currentTimeMillis() / 1000;
    }

    private static String b64(byte[] b) {
        return Base64.getEncoder().encodeToString(b);
    }
}
