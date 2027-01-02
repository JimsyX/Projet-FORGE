package app.prisme;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.text.InputType;
import android.widget.EditText;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.function.Consumer;

/** La copie de secours, commune à Shield et à Hope : une phrase de passe, un fichier fermé, relu aussitôt écrit. */
final class Copies {
    private static final int SAVE = 51;
    private static final int OPEN = 52;
    private static final int SECRET = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS | InputType.TYPE_TEXT_VARIATION_PASSWORD;
    private byte[] toSave;
    private byte[] toOpen;

    interface Result {
        byte[] get() throws Exception;
    }

    /** Ce que la copie contient, et le début de son nom. */
    record Copy(String name, String says, byte[] plain) {}

    /** Ce que l'application garde, et comment la reprendre. */
    interface Keeper {
        /** Montre l'accueil. */
        void home();

        Copy copy() throws Exception;

        void copied() throws Exception;

        /** Ce qu'il faut dire avant d'ouvrir une copie. */
        String beforeOpening();

        default void allowOpening(Runnable then) {
            then.run();
        }

        /** Reprend ce que contient la copie ; rien ne change si c'est impossible. */
        void restore(byte[] plain) throws Exception;
    }

    private final Screen on;
    private final Keeper keeper;

    Copies(Screen on, Keeper keeper) {
        this.on = on;
        this.keeper = keeper;
    }

    /** Une phrase, et la même une deuxième fois : une faute de frappe rendrait la copie inutile. */
    void save() {
        Copy copy;
        try {
            copy = keeper.copy();
        } catch (Exception e) {
            oops(e);
            return;
        }
        on.page("Copie de secours", keeper::home);
        on.add(on.para(copy.says()));
        on.add(on.para("Choisis une phrase de passe d'au moins 12 caractères. Sans elle, personne ne pourra ouvrir la copie, pas même moi : note-la bien."));
        EditText one = on.field("Phrase de passe", SECRET), two = on.field("La même, encore une fois", SECRET);
        on.add(one);
        on.add(two);
        on.add(on.button("Choisir où la ranger", () -> {
            String p = one.getText().toString();
            if (p.length() < 12) on.wrong(one, "Au moins 12 caractères");
            else if (!p.equals(two.getText().toString())) on.wrong(two, "Ce n'est pas la même");
            else work("Je ferme la copie…", () -> Codes.seal(copy.plain(), p.toCharArray()), sealed -> {
                toSave = sealed;
                on.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE, copy.name() + "-" + LocalDate.now() + ".prisme"), SAVE);
            });
        }));
    }

    void open() {
        on.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN);
    }

    private void unlock(String error) {
        on.page("Ta copie de secours", () -> {
            toOpen = null;
            keeper.home();
        });
        on.add(on.para(keeper.beforeOpening()));
        EditText one = on.field("Phrase de passe", SECRET);
        on.add(one);
        if (error != null) {
            TextView t = on.para(error);
            t.setTextColor(on.look().warn());
            on.add(t);
        }
        on.add(on.button("Ouvrir la copie", () -> {
            char[] p = one.getText().toString().toCharArray();
            keeper.allowOpening(() -> work("J'ouvre la copie…", () -> {
                keeper.restore(Codes.unseal(toOpen, p));
                return new byte[0];
            }, x -> {
                toOpen = null;
                keeper.home();
            }));
        }));
    }

    /** La réponse d'Android : où ranger, ou quoi ouvrir. */
    void answer(int request, int result, Intent data) {
        if (request != SAVE && request != OPEN) return;
        Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (uri == null) {
            toSave = null;
            keeper.home();
            return;
        }
        try {
            if (request == SAVE) {
                byte[] sealed = toSave;
                toSave = null;
                // Android a pu fermer l'application pendant le choix du dossier : mieux vaut le dire que d'écrire un fichier vide.
                if (sealed == null) throw new IOException("La copie a été interrompue. Recommence, et supprime le fichier vide.");
                try (OutputStream out = on.getContentResolver().openOutputStream(uri, "w")) {
                    out.write(sealed);
                }
                // Relue tout de suite : une copie qu'on n'a pas vérifiée n'est pas une copie.
                if (!Arrays.equals(read(uri), sealed)) throw new IOException("La copie relue n'est pas identique. Recommence ailleurs.");
                keeper.copied();
                keeper.home();
            } else {
                toOpen = read(uri);
                unlock(null);
            }
        } catch (Exception e) {
            oops(e);
        }
    }

    private byte[] read(Uri uri) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = on.getContentResolver().openInputStream(uri)) {
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) {
                out.write(b, 0, n);
                if (out.size() > 20_000_000) throw new IOException("Ce fichier n'est pas une copie de secours de Prisme.");
            }
        }
        return out.toByteArray();
    }

    private void oops(Exception e) {
        if (toOpen != null) {
            unlock(Screen.why(e));
            return;
        }
        on.page("Ça n'a pas marché", keeper::home);
        on.add(on.para(Screen.why(e)));
        on.add(on.button("D'accord", keeper::home));
    }

    /** Fermer ou ouvrir une copie prend une seconde ou deux, exprès : l'écran reste vivant pendant ce temps. */
    private void work(String says, Result job, Consumer<byte[]> then) {
        on.page(says, () -> {});
        new Thread(() -> {
            try {
                byte[] r = job.get();
                on.runOnUiThread(() -> then.accept(r));
            } catch (Exception e) {
                on.runOnUiThread(() -> oops(e));
            }
        }).start();
    }
}
