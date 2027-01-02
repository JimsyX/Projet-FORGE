package app.prisme;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import java.util.List;

/** Les applications de Prisme sur ce téléphone, et si elles sont bien les vraies. */
final class Apps {
    static final String SHIELD = "app.ecosysteme.shield";
    static final String HOPE = "app.ecosysteme.hope";
    static final String PRISME = "app.ecosysteme.prisme";

    record App(String id, String name, String role) {}

    static final List<App> ALL = List.of(
        new App(PRISME, "Prisme", "Ouvre et met à jour tout l'écosystème"),
        new App(SHIELD, "Shield", "Ton compte, la sécurité et la réparation"),
        new App("app.ecosysteme.forge", "Forge", "Créer des jeux, des sites et des objets 3D"),
        new App("app.ecosysteme.boreal", "BoréalFX", "Ta ludothèque de jeux"),
        new App(HOPE, "Hope", "Ton calendrier"));

    /** La clé de Prisme seule compte : une fausse « Shield » signée par quelqu'un d'autre est refusée. */
    enum State { ABSENT, TRUE, FAKE }

    private Apps() {}

    static App find(String id) {
        for (App a : ALL) if (a.id().equals(id)) return a;
        return null;
    }

    static State state(Context c, String id) {
        if (id == null || build(c, id) < 0) return State.ABSENT;
        return c.getPackageManager().checkSignatures(c.getPackageName(), id) == PackageManager.SIGNATURE_MATCH ? State.TRUE : State.FAKE;
    }

    /** Le numéro de la version installée, ou -1. */
    static long build(Context c, String id) {
        PackageInfo p = info(c, id);
        if (p == null) return -1;
        return android.os.Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }

    static String version(Context c, String id) {
        PackageInfo p = info(c, id);
        return p == null ? "" : p.versionName;
    }

    private static PackageInfo info(Context c, String id) {
        try {
            return c.getPackageManager().getPackageInfo(id, 0);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    static boolean open(Context c, String id) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(id);
        if (i == null) return false;
        c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        return true;
    }
}
