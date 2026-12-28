package app.ecosysteme.essai;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Lit tout le .zip reçu (ses empreintes sont vérifiées en chemin), dit qui l'envoie, et accepte. */
public class Receveur extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        int files = 0;
        String page = "sans page";
        try (ZipInputStream zip = new ZipInputStream(getContentResolver().openInputStream(getIntent().getData()))) {
            byte[] buffer = new byte[65536];
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null; files++) {
                if (entry.getName().equals("index.html")) page = "avec sa page";
                while (zip.read(buffer) >= 0) {}
            }
            Log.i("ForgeJeu", "mise à jour reçue de " + getCallingPackage() + ", " + page + ", " + files + " fichiers");
            setResult(RESULT_OK);
        } catch (Exception e) {
            Log.e("ForgeJeu", "mise à jour illisible", e);
        }
        finish();
    }
}
