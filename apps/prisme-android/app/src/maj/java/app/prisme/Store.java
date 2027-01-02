package app.prisme;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;

/** La liste des applications, avec leur version et un seul bouton utile. Commune à Prisme et à Shield. */
final class Store {
    private final Screen on;
    private final Runnable redraw;
    /** `null` : pas encore demandé, ou impossible (`problem`). */
    List<Release> latest;
    String problem;
    private String message;
    private String busy;
    private int percent;
    private TextView progress;
    /** L'envers du journal de Shield : ce qui vient d'être installé. */
    java.util.function.Consumer<String> told = s -> {};

    Store(Screen on, Runnable redraw) {
        this.on = on;
        this.redraw = redraw;
        Updates.Answer.listener = s -> {
            message = s;
            busy = null;
            told.accept(s);
            redraw.run();
        };
    }

    boolean loading() {
        return latest == null && problem == null;
    }

    void refresh() {
        latest = null;
        problem = null;
        new Thread(() -> {
            try {
                List<Release> got = Updates.list();
                done(() -> latest = got);
            } catch (Exception e) {
                done(() -> problem = Screen.why(e));
            }
        }).start();
    }

    private void done(Runnable set) {
        on.runOnUiThread(() -> {
            set.run();
            if (!on.isDestroyed()) redraw.run();
        });
    }

    Release of(String id) {
        if (latest != null) for (Release r : latest) if (r.id().equals(id)) return r;
        return null;
    }

    boolean late(String id) {
        Release r = of(id);
        long mine = Apps.build(on, id);
        return r != null && mine >= 0 && r.build() > mine;
    }

    List<Apps.App> lateOnes() {
        List<Apps.App> out = new ArrayList<>();
        for (Apps.App a : Apps.ALL) if (late(a.id())) out.add(a);
        return out;
    }

    /** `repair` : proposer aussi de remettre la même version par-dessus (Shield). */
    void show(boolean repair) {
        if (message != null) on.add(on.card(on.para(message)));
        if (problem != null) on.add(on.card(on.para("Je n'ai pas pu vérifier les mises à jour."), on.soft(problem), on.quiet("Réessayer", () -> {
            refresh();
            redraw.run();
        })));
        else if (loading()) on.add(on.soft("Je vérifie les mises à jour…"));
        for (Apps.App a : Apps.ALL) on.add(row(a, repair));
    }

    private LinearLayout row(Apps.App a, boolean repair) {
        Apps.State state = Apps.state(on, a.id());
        Release r = of(a.id());
        boolean late = late(a.id());
        boolean self = a.id().equals(on.getPackageName());
        String version = state == Apps.State.ABSENT ? "Pas installé" : "Version " + Apps.version(on, a.id());
        if (late) version += " → " + r.version();
        else if (r != null && state == Apps.State.TRUE) version += " · à jour";
        if (state == Apps.State.FAKE) version += " · signée avec une autre clé";
        TextView info = on.soft(version);
        if (state == Apps.State.FAKE) info.setTextColor(on.look().warn());
        LinearLayout card = on.card(on.section(a.name()), on.soft(a.role()), info);
        if (a.id().equals(busy)) {
            progress = on.para(say());
            card.addView(progress, on.wide(0, 4, 0, 4));
            return card;
        }
        // Une application signée par une autre clé ne peut pas être remplacée, ni ne doit être ouverte d'ici.
        if (state == Apps.State.FAKE) return card;
        if (r != null && (state == Apps.State.ABSENT || late)) card.addView(act(on.button((late ? "Mettre à jour " : "Installer ") + a.name(), () -> install(r))), on.wide(0, 8, 0, 4));
        if (state == Apps.State.TRUE && !self) card.addView(on.quiet("Ouvrir " + a.name(), () -> Apps.open(on, a.id())), on.wide(0, 4, 0, 4));
        if (repair && r != null && state == Apps.State.TRUE && !late && !self)
            card.addView(act(on.link("Réparer " + a.name() + " (sans rien perdre)", () -> install(r))), on.wide(0, 0, 0, 0));
        return card;
    }

    private Button act(Button b) {
        b.setEnabled(busy == null);
        b.setAlpha(busy == null ? 1 : .5f);
        return b;
    }

    private String say() {
        return percent < 100 ? "Téléchargement : " + percent + " %" : "Vérification, puis Android te demande ton accord…";
    }

    private void install(Release r) {
        if (!on.getPackageManager().canRequestPackageInstalls()) {
            message = "Android doit d'abord autoriser cette application à en installer d'autres. Allume l'interrupteur, reviens, puis recommence.";
            redraw.run();
            on.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + on.getPackageName())));
            return;
        }
        busy = r.id();
        percent = 0;
        message = null;
        redraw.run();
        new Thread(() -> {
            try {
                Updates.install(on.getApplicationContext(), r, p -> on.runOnUiThread(() -> {
                    percent = p;
                    if (progress != null) progress.setText(say());
                }));
            } catch (Exception e) {
                done(() -> {
                    message = Screen.why(e);
                    busy = null;
                });
            }
        }).start();
    }
}
