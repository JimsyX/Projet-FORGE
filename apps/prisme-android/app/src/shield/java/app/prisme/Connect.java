package app.prisme;

import android.os.Bundle;

/** Une application de Prisme demande à se connecter : c'est toi qui décides, avec tes deux sécurités. */
public final class Connect extends Guarded {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Donné par Android, pas par l'application : elle ne peut pas se faire passer pour une autre.
        String who = getCallingPackage();
        Apps.App app = who == null ? null : Apps.find(who);
        if (app == null || Apps.state(this, who) != Apps.State.TRUE) {
            Vault.of(this).note("Connexion refusée : application inconnue" + (who == null ? "" : " (" + who + ")"));
            finish();
            return;
        }
        Vault vault = Vault.of(this);
        if (!vault.exists()) {
            page("Pas encore de compte", this::finish);
            add(para("Crée d'abord ton compte Prisme dans Shield, puis reviens dans " + app.name() + "."));
            add(button("Ouvrir Shield", () -> {
                startActivity(new android.content.Intent(this, Home.class));
                finish();
            }));
            return;
        }
        ask(vault, app);
    }

    private void ask(Vault vault, Apps.App app) {
        page("Connecter " + app.name() + " ?", this::finish);
        add(card(para(app.name() + " verra le nom de ton compte : « " + vault.me().name() + " »."), soft("Elle ne verra ni tes codes, ni tes clés. Tu peux retirer cette connexion quand tu veux, dans Shield.")));
        add(button("Accepter", () -> both("Connecter " + app.name() + " à ton compte", () -> {
            try {
                vault.allow(app.id(), true);
                setResult(RESULT_OK);
                finish();
            } catch (Exception e) {
                page("Ça n'a pas marché", this::finish);
                add(para(why(e)));
            }
        }, () -> ask(vault, app))));
        add(quiet("Refuser", this::finish));
    }
}
