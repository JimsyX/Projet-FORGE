package app.prisme;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Une version publiée, relue avec méfiance : tout ce qui n'a pas la forme prévue est refusé. */
record Release(String id, String version, long build, String file, String sha256, long bytes) {
    static final long MAX_BYTES = 300_000_000;

    static List<Release> read(String json) throws JSONException {
        JSONObject root = new JSONObject(json);
        if (root.getInt("format") != 1) throw new JSONException("Cette liste de versions est plus récente que cette application : mets-la d'abord à jour.");
        JSONArray list = root.getJSONArray("apps");
        List<Release> out = new ArrayList<>();
        for (int i = 0; i < list.length() && i < 50; i++) {
            JSONObject a = list.getJSONObject(i);
            Release r = new Release(a.getString("id"), a.getString("version"), a.getLong("build"), a.getString("file"), a.getString("sha256"), a.getLong("bytes"));
            boolean ok = r.version.matches("[0-9.]{1,40}") && r.build > 0 && r.file.matches("[a-z0-9][a-z0-9.-]{0,80}\\.apk")
                && r.sha256.matches("[0-9a-f]{64}") && r.bytes > 0 && r.bytes <= MAX_BYTES;
            if (!ok) throw new JSONException("La liste des versions est abîmée.");
            out.add(r);
        }
        return out;
    }
}
