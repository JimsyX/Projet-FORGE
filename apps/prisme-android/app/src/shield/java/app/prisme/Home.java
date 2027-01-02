package app.prisme;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.text.InputType;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Shield : ton compte Prisme, la santé de l'écosystème, et la réparation. */
public final class Home extends Guarded {
    private static final int SAVE = 51;
    private static final int OPEN = 52;
    private static final int TEXT = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
    private Store store;
    /** L'accueil est affiché : on peut le redessiner quand une réponse arrive. */
    private boolean home;
    private byte[] toSave;
    private byte[] toOpen;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new Store(this, () -> {
            if (home) home();
        });
        store.told = Vault.of(this)::note;
        store.refresh();
        home();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (home) home();
    }

    private void go(String title, Runnable back) {
        home = false;
        page(title, back);
    }

    private void home() {
        page("Shield", null);
        home = true;
        add(section("Ton compte"));
        add(account());
        add(section("Santé de Prisme"));
        add(health());
        add(section("Applications et réparation"));
        store.show(true);
        add(section("Journal"));
        add(journal());
    }

    // ---------------------------------------------------------------- Le compte

    private LinearLayout account() {
        Vault vault = Vault.of(this);
        if (vault.broken != null)
            return card(para(vault.broken), soft("Rien n'a été effacé. Retrouve ton compte avec ta copie de secours."), button("Ouvrir ma copie de secours", this::openBackup));
        if (!vault.exists())
            return card(para("Un seul compte pour Prisme, Hope et la suite. Il reste sur ce téléphone, chiffré : aucun serveur, aucun paiement."),
                button("Créer mon compte", () -> lock("Créer ton compte Prisme", this::name, this::home)), quiet("J'ai une copie de secours", this::openBackup));
        LinearLayout c = card(para("Connecté : " + vault.me().name()), soft("Deux sécurités : le verrou du téléphone, puis le code de ton application d'authentification."));
        for (String id : vault.apps()) {
            Apps.App a = Apps.find(id);
            if (a == null) continue;
            c.addView(link("Déconnecter " + a.name(), () -> {
                attempt(() -> vault.allow(id, false));
            }));
        }
        c.addView(quiet("Copie de secours", () -> both("Enregistrer une copie de secours de ton compte", this::phrase, this::home)), wide(0, 6, 0, 4));
        c.addView(quiet("Nouveaux codes de secours (" + vault.recoveryLeft() + " restants)", () -> both("Remplacer tes codes de secours", () -> {
            try {
                codes(vault.newRecovery(), "Les anciens codes ne marchent plus.");
            } catch (Exception e) {
                oops(e);
            }
        }, this::home)), wide(0, 4, 0, 4));
        c.addView(link("Retirer le compte de ce téléphone", this::forget));
        return c;
    }

    private void name() {
        go("Ton compte Prisme", this::home);
        add(para("Comment veux-tu t'appeler ? Un prénom ou un surnom suffit : ni courriel, ni numéro."));
        EditText name = field("Ton nom", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        add(name);
        add(button("Continuer", () -> {
            String n = name.getText().toString().trim().replaceAll("\\p{Cntrl}", "");
            if (n.isEmpty() || n.length() > 40) name.setError("Entre 1 et 40 lettres");
            else second(n, Codes.random(20), null);
        }));
    }

    private void second(String name, byte[] secret, String error) {
        go("La deuxième sécurité", this::home);
        String key = Codes.base32(secret);
        add(para("Il te faut une application d'authentification gratuite (par exemple Aegis ou Google Authenticator)."));
        add(card(section("1. Ajoute « Prisme » dedans"), button("Ouvrir mon application", () -> {
            Uri uri = Uri.parse("otpauth://totp/Prisme:" + Uri.encode(name) + "?secret=" + key + "&issuer=Prisme");
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException e) {
                second(name, secret, "Aucune application d'authentification sur ce téléphone. Installes-en une, puis reviens ici.");
            }
        }), soft("Ou recopie cette clé à la main :"), para(key.replaceAll("(.{4})(?=.)", "$1 ")), link("Copier la clé", () -> copy("Clé Prisme", key))));
        EditText typed = field("Code à 6 chiffres", InputType.TYPE_CLASS_NUMBER);
        add(card(section("2. Recopie le code qu'elle affiche"), typed));
        if (error != null) add(warn(error));
        add(button("Créer mon compte", () -> {
            try {
                List<String> codes = Vault.of(this).create(name, secret, typed.getText().toString());
                if (codes == null) second(name, secret, "Ce code n'est pas le bon. Attends le suivant, et vérifie que l'heure de ton téléphone est automatique.");
                else codes(codes, "Ton compte est créé.");
            } catch (Exception e) {
                oops(e);
            }
        }));
    }

    private void codes(List<String> codes, String done) {
        // Pas de « retour » ici : ces codes ne sont montrés qu'une fois.
        go("Tes codes de secours", () -> {});
        add(para(done + " Si tu perds ton application d'authentification, un de ces codes la remplace, une seule fois chacun. Écris-les sur papier : ils ne seront plus jamais affichés."));
        add(card(text(String.join("\n", codes), 20, look().text()), link("Copier les codes", () -> copy("Codes de secours Prisme", String.join("\n", codes)))));
        CheckBox kept = new CheckBox(this);
        kept.setText("Je les ai notés");
        kept.setTextColor(look().text());
        kept.setTextSize(16);
        kept.setMinHeight(dp(48));
        add(kept);
        add(button("Terminer", () -> {
            if (kept.isChecked()) home();
            else kept.setError("Note-les d'abord");
        }));
    }

    /** Une phrase, et la même une deuxième fois : une faute de frappe rendrait la copie inutile. */
    private void phrase() {
        go("Copie de secours", this::home);
        add(para("Choisis une phrase de passe d'au moins 12 caractères. Sans elle, personne ne pourra ouvrir la copie, pas même moi : note-la bien."));
        EditText one = field("Phrase de passe", TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD), two = field("La même, encore une fois", TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        add(one);
        add(two);
        add(button("Choisir où la ranger", () -> {
            String p = one.getText().toString();
            if (p.length() < 12) one.setError("Au moins 12 caractères");
            else if (!p.equals(two.getText().toString())) two.setError("Ce n'est pas la même");
            else work("Je ferme la copie…", () -> Vault.of(this).backup(p.toCharArray()), sealed -> {
                toSave = sealed;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE, "compte-prisme-" + LocalDate.now() + ".prisme"), SAVE);
            });
        }));
    }

    private void openBackup() {
        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN);
    }

    private void unlockBackup(String error) {
        go("Ta copie de secours", this::home);
        EditText one = field("Phrase de passe", TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        add(one);
        if (error != null) add(warn(error));
        add(button("Retrouver mon compte", () -> {
            char[] p = one.getText().toString().toCharArray();
            lock("Retrouver ton compte Prisme", () -> work("J'ouvre la copie…", () -> {
                Vault.of(this).restore(toOpen, p);
                return new byte[0];
            }, x -> {
                toOpen = null;
                home();
            }), this::home);
        }));
    }

    private void forget() {
        Vault vault = Vault.of(this);
        if (!vault.backedUp()) {
            go("D'abord une copie de secours", this::home);
            add(para("Sans copie de secours, ton compte serait perdu pour toujours. Fais-en une, puis reviens ici."));
            add(button("Faire la copie", () -> both("Enregistrer une copie de secours de ton compte", this::phrase, this::home)));
            return;
        }
        both("Retirer ton compte de ce téléphone", () -> {
            attempt(vault::forget);
        }, this::home);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != SAVE && request != OPEN) return;
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri == null) {
            toSave = null;
            home();
            return;
        }
        try {
            if (request == SAVE) {
                byte[] sealed = toSave;
                toSave = null;
                // Android a pu fermer Shield pendant le choix du dossier : mieux vaut le dire que d'écrire un fichier vide.
                if (sealed == null) throw new IOException("La copie a été interrompue. Recommence, et supprime le fichier vide.");
                try (OutputStream out = getContentResolver().openOutputStream(uri, "w")) {
                    out.write(sealed);
                }
                // Relue tout de suite : une copie qu'on n'a pas vérifiée n'est pas une copie.
                if (!java.util.Arrays.equals(read(uri), sealed)) throw new IOException("La copie relue n'est pas identique. Recommence ailleurs.");
                Vault.of(this).backupDone();
                home();
            } else {
                toOpen = read(uri);
                unlockBackup(null);
            }
        } catch (Exception e) {
            oops(e);
        }
    }

    private byte[] read(Uri uri) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            byte[] b = new byte[4096];
            for (int n; (n = in.read(b)) > 0; ) {
                out.write(b, 0, n);
                if (out.size() > 65536) throw new IOException("Ce fichier n'est pas une copie de secours de Shield.");
            }
        }
        return out.toByteArray();
    }

    // ---------------------------------------------------------------- La santé

    private record Check(boolean ok, String says, String fix) {}

    private List<Check> checks() {
        List<Check> out = new ArrayList<>();
        out.add(phoneLocked() ? new Check(true, "Ton téléphone est verrouillé", null) : new Check(false, "Ton téléphone n'a pas de verrou", "Mets un code ou une empreinte dans les réglages d'Android."));
        try {
            long days = ChronoUnit.DAYS.between(LocalDate.parse(Build.VERSION.SECURITY_PATCH), LocalDate.now());
            out.add(days <= 120 ? new Check(true, "Les correctifs d'Android sont récents", null)
                : new Check(false, "Les correctifs d'Android datent du " + LocalDate.parse(Build.VERSION.SECURITY_PATCH).format(DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.FRENCH)), "Réglages, Mise à jour du système."));
        } catch (RuntimeException e) {
            // Un téléphone qui ne donne pas cette date : on ne dit rien plutôt que d'inventer.
        }
        int fake = 0, off = 0;
        for (Apps.App a : Apps.ALL) {
            Apps.State s = Apps.state(this, a.id());
            if (s == Apps.State.FAKE) {
                fake++;
                out.add(new Check(false, a.name() + " n'est pas signée avec la clé de Prisme", "Si tu ne l'as pas installée toi-même, désinstalle-la. Une ancienne version d'essai donne aussi ce message."));
            } else if (s == Apps.State.TRUE && !a.id().equals(getPackageName()) && getPackageManager().getLaunchIntentForPackage(a.id()) == null) {
                off++;
                out.add(new Check(false, a.name() + " ne peut pas s'ouvrir", "Elle est peut-être désactivée. Répare-la ci-dessous."));
            }
        }
        if (fake == 0) out.add(new Check(true, "Tes applications sont les vraies", null));
        if (off == 0) out.add(new Check(true, "Elles peuvent toutes s'ouvrir", null));
        if (store.latest != null) {
            int late = store.lateOnes().size();
            out.add(late == 0 ? new Check(true, "Tout est à jour", null) : new Check(false, late + (late == 1 ? " mise à jour t'attend" : " mises à jour t'attendent"), "Les boutons sont juste en dessous."));
        }
        long free = getFilesDir().getUsableSpace() / 1_000_000;
        out.add(free > 1000 ? new Check(true, "Il reste assez de place", null) : new Check(false, "Il ne reste que " + free + " Mo", "Libère un peu de place : une mise à jour peut échouer."));
        Vault vault = Vault.of(this);
        if (vault.exists()) {
            out.add(vault.backedUp() ? new Check(true, "Ton compte a une copie de secours", null) : new Check(false, "Ton compte n'a pas de copie de secours", "Si tu perds ce téléphone, tu perds ce compte. Fais-en une ci-dessus."));
            if (vault.recoveryLeft() < 3) out.add(new Check(false, "Il ne te reste que " + vault.recoveryLeft() + " codes de secours", "Fais-en de nouveaux ci-dessus."));
        }
        return out;
    }

    private LinearLayout health() {
        LinearLayout c = card();
        for (Check k : checks()) {
            TextView t = k.ok() ? para("✓  " + k.says()) : warn("!  " + k.says());
            t.setContentDescription((k.ok() ? "Bon : " : "À faire : ") + k.says());
            c.addView(t, wide(0, 4, 0, k.fix() == null ? 4 : 0));
            if (k.fix() != null) c.addView(soft(k.fix()), wide(20, 0, 0, 6));
        }
        return c;
    }

    // ---------------------------------------------------------------- Le journal

    private LinearLayout journal() {
        LinearLayout c = card();
        JSONArray notes = Vault.of(this).notes();
        if (notes.length() == 0) c.addView(soft("Rien pour l'instant."));
        for (int i = notes.length() - 1; i >= Math.max(0, notes.length() - 5); i--) c.addView(soft(line(notes.optJSONObject(i))), wide(0, 3, 0, 3));
        c.addView(link("Copier le rapport de dépannage", () -> copy("Rapport Shield", report())));
        c.addView(soft("Les versions, la santé et le journal. Ni ton nom, ni tes codes."));
        return c;
    }

    private static String line(JSONObject n) {
        return DateTimeFormatter.ofPattern("dd/MM HH:mm").withZone(ZoneId.systemDefault()).format(Instant.ofEpochSecond(n.optLong("at"))) + " · " + n.optString("what");
    }

    private String report() {
        StringBuilder s = new StringBuilder("Rapport Shield\nAndroid " + Build.VERSION.RELEASE + ", " + Build.MODEL + "\n");
        for (Apps.App a : Apps.ALL) s.append(a.name()).append(" : ").append(Apps.state(this, a.id()) == Apps.State.ABSENT ? "absente" : Apps.version(this, a.id()) + (Apps.state(this, a.id()) == Apps.State.TRUE ? "" : " (autre clé)")).append('\n');
        for (Check k : checks()) s.append(k.ok() ? "[ok] " : "[à faire] ").append(k.says()).append('\n');
        if (store.problem != null) s.append("Mises à jour : ").append(store.problem).append('\n');
        JSONArray notes = Vault.of(this).notes();
        // Le nom du compte est entre guillemets dans le journal : il n'a rien à faire dans un rapport.
        for (int i = Math.max(0, notes.length() - 30); i < notes.length(); i++) s.append(line(notes.optJSONObject(i)).replaceAll("« .* »", "« … »")).append('\n');
        return s.toString();
    }

    // ---------------------------------------------------------------- Petits outils

    private interface Action {
        void run() throws Exception;
    }

    private interface Result {
        byte[] get() throws Exception;
    }

    private void attempt(Action a) {
        try {
            a.run();
            home();
        } catch (Exception e) {
            oops(e);
        }
    }

    private void oops(Exception e) {
        if (toOpen != null) {
            unlockBackup(why(e));
            return;
        }
        go("Ça n'a pas marché", this::home);
        add(para(why(e)));
        add(button("D'accord", this::home));
    }

    /** Fermer ou ouvrir une copie prend une seconde ou deux, exprès : l'écran reste vivant pendant ce temps. */
    private void work(String says, Result job, java.util.function.Consumer<byte[]> then) {
        go(says, () -> {});
        new Thread(() -> {
            try {
                byte[] r = job.get();
                runOnUiThread(() -> then.accept(r));
            } catch (Exception e) {
                runOnUiThread(() -> oops(e));
            }
        }).start();
    }

    private TextView warn(String s) {
        TextView t = para(s);
        t.setTextColor(look().warn());
        return t;
    }

    private void copy(String label, String text) {
        ClipData clip = ClipData.newPlainText(label, text);
        PersistableBundle hidden = new PersistableBundle();
        hidden.putBoolean(Build.VERSION.SDK_INT >= 33 ? ClipDescription.EXTRA_IS_SENSITIVE : "android.content.extra.IS_SENSITIVE", true);
        clip.getDescription().setExtras(hidden);
        getSystemService(ClipboardManager.class).setPrimaryClip(clip);
        android.widget.Toast.makeText(this, "Copié", android.widget.Toast.LENGTH_SHORT).show();
    }
}
