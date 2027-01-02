package app.prisme;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;

/** Le compte Prisme, vu par une application : elle demande à Shield, qui le garde. Elle ne reçoit que le nom. */
record Account(String id, String name) {
    static final Uri ME = Uri.parse("content://app.ecosysteme.shield.compte/moi");
    static final String CONNECT = "app.ecosysteme.prisme.CONNEXION";

    /** `null` : pas de Shield, pas de compte, ou pas ton accord. */
    static Account ask(Context c) {
        // Une fausse Shield ne doit pas pouvoir inventer un compte.
        if (Apps.state(c, Apps.SHIELD) != Apps.State.TRUE) return null;
        try (Cursor r = c.getContentResolver().query(ME, null, null, null, null)) {
            return r != null && r.moveToFirst() ? new Account(r.getString(0), r.getString(1)) : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    static Intent connect() {
        return new Intent(CONNECT).setPackage(Apps.SHIELD);
    }
}
