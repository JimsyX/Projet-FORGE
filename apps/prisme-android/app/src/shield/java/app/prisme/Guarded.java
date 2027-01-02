package app.prisme;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.TextView;

/** Un écran de Shield : jamais photographié, et les gestes importants y demandent les deux sécurités. */
abstract class Guarded extends Screen {
    private static final Look LOOK = new Look(false, 0xFF0B1220, 0xFF162135, 0xFFF1F5FB, 0xFFA9B6CB, 0xFF5FB4FF, 0xFF04182B, 0xFFFFB45C);
    private static final int LOCK = 41;
    static final int CODE = InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD;
    private Runnable afterLock;
    private Runnable onRefuse;

    @Override
    Look look() {
        return LOOK;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Pas de capture d'écran, ni d'aperçu dans la liste des applications ouvertes.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
    }

    boolean phoneLocked() {
        return getSystemService(KeyguardManager.class).isDeviceSecure();
    }

    /** Première sécurité : le verrou du téléphone. Deuxième : ton code Shield (ou, pour un compte plus ancien, celui de ton application). */
    void both(String why, Runnable then, Runnable refuse) {
        lock(why, () -> code(why, then, refuse, null, false), refuse);
    }

    void lock(String why, Runnable then, Runnable refuse) {
        @SuppressWarnings("deprecation")
        Intent ask = getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Shield", why);
        if (ask == null) {
            page("Verrouille d'abord ton téléphone", refuse);
            add(para("Shield a besoin du verrou de ton téléphone (code, schéma ou empreinte). Mets-en un dans les réglages d'Android, puis reviens."));
            add(button("Ouvrir les réglages", () -> startActivity(new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS))));
            return;
        }
        afterLock = then;
        onRefuse = refuse;
        startActivityForResult(ask, LOCK);
    }

    /** `spare` : tu as oublié ton code, tu en donnes un de secours. */
    private void code(String why, Runnable then, Runnable refuse, String error, boolean spare) {
        Vault vault = Vault.of(this);
        page(spare ? "Un code de secours" : "Ton code", refuse);
        add(para(why));
        EditText typed = spare ? field("Code de secours", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
            : vault.ownCode() ? field("Ton code Shield", CODE) : field("Code à 6 chiffres", InputType.TYPE_CLASS_NUMBER);
        add(typed);
        long wait = vault.wait_();
        String say = wait > 0 ? "Trop d'erreurs. Réessaie dans " + (wait < 60 ? wait + " s." : (wait + 59) / 60 + " min.") : error;
        if (say != null) {
            TextView t = para(say);
            t.setTextColor(look().warn());
            add(t);
        }
        add(button("Valider", () -> {
            try {
                if (vault.second(typed.getText().toString())) then.run();
                else code(why, then, refuse, "Ce code n'est pas le bon." + (spare || vault.ownCode() ? "" : " Attends le suivant, et vérifie que l'heure de ton téléphone est automatique."), spare);
            } catch (Exception e) {
                code(why, then, refuse, why(e), spare);
            }
        }));
        if (!spare && !vault.ownCode()) add(soft("Ouvre ton application d'authentification et recopie le code « Prisme »."));
        add(link(spare ? "J'ai retrouvé mon code" : "J'ai oublié mon code", () -> code(why, then, refuse, null, !spare)));
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != LOCK) return;
        Runnable next = result == Activity.RESULT_OK ? afterLock : onRefuse;
        afterLock = onRefuse = null;
        if (next != null) next.run();
    }
}
