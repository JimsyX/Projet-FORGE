package app.prisme;

import android.content.Context;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** Un fichier de ce téléphone, écrit en entier ou pas du tout. Illisible, il est mis de côté, jamais effacé. */
final class Kept {
    interface Reader {
        void read(JSONObject o) throws Exception;
    }

    interface Writer {
        JSONObject write() throws JSONException;
    }

    private final AtomicFile file;
    /** Ce qu'il faut dire à l'écran, sinon `null`. */
    String problem;

    Kept(Context c, String name, Reader reader) {
        file = new AtomicFile(new File(c.getFilesDir(), name + ".json"));
        if (!file.getBaseFile().exists()) return;
        try {
            reader.read(new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8)));
        } catch (Exception e) {
            File aside = new File(c.getFilesDir(), name + "-abime-" + System.currentTimeMillis() + ".json");
            problem = file.getBaseFile().renameTo(aside)
                ? "Un de tes fichiers ne s'ouvrait plus (" + name + "). Il est gardé à côté, et tu repars d'une page vide."
                : "Un de tes fichiers ne s'ouvre plus (" + name + ").";
        }
    }

    void save(Writer writer) throws IOException {
        FileOutputStream out = null;
        try {
            byte[] bytes = writer.write().toString().getBytes(StandardCharsets.UTF_8);
            out = file.startWrite();
            out.write(bytes);
            file.finishWrite(out);
        } catch (Exception e) {
            if (out != null) file.failWrite(out);
            throw new IOException("Pas enregistré : " + Screen.why(e));
        }
    }
}
