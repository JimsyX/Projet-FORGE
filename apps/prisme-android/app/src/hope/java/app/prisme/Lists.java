package app.prisme;

import android.content.Context;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Une liste à cocher : les tâches, ou l'épicerie. Chacune a son fichier. */
final class Lists {
    record Item(String id, String text, boolean done) {
        static Item of(String text) {
            return new Item(UUID.randomUUID().toString(), text, false);
        }
    }

    final Kept kept;
    private List<Item> all = new ArrayList<>();

    Lists(Context c, String name) {
        List<Item> read = new ArrayList<>();
        kept = new Kept(c, name, o -> {
            JSONArray list = o.getJSONArray("items");
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                read.add(new Item(e.getString("id"), e.getString("text"), e.optBoolean("done")));
            }
        });
        if (kept.problem == null) all = read;
    }

    /** Ce qui reste à faire d'abord, dans l'ordre où tu l'as écrit. */
    List<Item> items() {
        List<Item> out = new ArrayList<>();
        for (Item i : all) if (!i.done()) out.add(i);
        for (Item i : all) if (i.done()) out.add(i);
        return out;
    }

    /** Une copie, pour pouvoir revenir en arrière. */
    List<Item> copy() {
        return new ArrayList<>(all);
    }

    void add(List<String> texts) throws IOException {
        List<Item> next = copy();
        for (String t : texts) next.add(Item.of(t));
        set(next);
    }

    void toggle(Item item) throws IOException {
        List<Item> next = copy();
        next.replaceAll(i -> i.id().equals(item.id()) ? new Item(i.id(), i.text(), !i.done()) : i);
        set(next);
    }

    void remove(Item item) throws IOException {
        List<Item> next = copy();
        next.removeIf(i -> i.id().equals(item.id()));
        set(next);
    }

    void clearDone() throws IOException {
        List<Item> next = copy();
        next.removeIf(Item::done);
        set(next);
    }

    void set(List<Item> next) throws IOException {
        kept.save(() -> {
            JSONArray list = new JSONArray();
            for (Item i : next) list.put(new JSONObject().put("id", i.id()).put("text", i.text()).put("done", i.done()));
            return new JSONObject().put("format", 1).put("items", list);
        });
        all = next;
    }

    /** « lait, œufs, 2,5 kg de farine » : trois articles. Une virgule entre deux chiffres n'en sépare pas. */
    static List<String> split(String typed) {
        List<String> out = new ArrayList<>();
        for (String part : typed.split("[;\\n]|,(?!\\d)|(?<!\\d),")) {
            String t = part.trim();
            if (!t.isEmpty()) out.add(t);
        }
        return out;
    }
}
