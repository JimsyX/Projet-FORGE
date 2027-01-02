package app.prisme;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;

/**
 * « Qui est connecté ? » Shield répond seulement aux applications signées avec la clé de Prisme ET que tu as
 * acceptées, et ne donne que le numéro et le nom du compte : jamais une clé, jamais un code.
 */
public final class AccountProvider extends ContentProvider {
    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        MatrixCursor out = new MatrixCursor(new String[] {"id", "name"});
        // Android vérifie que ce nom appartient bien à l'application qui demande.
        String who = getCallingPackage();
        if (!Account.ME.equals(uri) || who == null || Apps.find(who) == null || Apps.state(getContext(), who) != Apps.State.TRUE) return out;
        Vault vault = Vault.of(getContext());
        Account me = vault.me();
        if (me != null && vault.apps().contains(who)) out.addRow(new Object[] {me.id(), me.name()});
        return out;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }
}
