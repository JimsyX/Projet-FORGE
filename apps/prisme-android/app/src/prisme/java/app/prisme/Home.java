package app.prisme;

import android.content.Intent;
import android.os.Bundle;

/** Prisme : toutes tes applications au même endroit, et leurs mises à jour. */
public final class Home extends Screen {
    private static final Look LOOK = new Look(false, 0xFF0E0B16, 0xFF1B1726, 0xFFF4F1FA, 0xFFB4ACC6, 0xFF45E0D0, 0xFF06231F, 0xFFFFB45C);
    private Store store;

    @Override
    Look look() {
        return LOOK;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new Store(this, this::draw);
        store.refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        draw();
    }

    private void draw() {
        page("Prisme", null);
        Account me = Account.ask(this);
        if (me != null) add(soft("Connecté : " + me.name()));
        else if (Apps.state(this, Apps.SHIELD) == Apps.State.TRUE) add(quiet("Me connecter avec mon compte Prisme", () -> startActivityForResult(Account.connect(), 1)));
        else add(soft("Ton compte Prisme se crée dans Shield : installe-la ci-dessous."));
        int late = store.lateOnes().size();
        if (late > 0) add(para(late == 1 ? "1 mise à jour t'attend." : late + " mises à jour t'attendent."));
        store.show(false);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        draw();
    }
}
