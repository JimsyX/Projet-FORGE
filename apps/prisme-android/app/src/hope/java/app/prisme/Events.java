package app.prisme;

import android.content.Context;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Les événements du calendrier, dans un seul fichier de ce téléphone. */
final class Events {
    /** `time` est `null` pour toute la journée. */
    record Event(String id, LocalDate date, LocalTime time, String title, String note) {
        static Event of(LocalDate date, LocalTime time, String title, String note) {
            return new Event(UUID.randomUUID().toString(), date, time, title, note);
        }
    }

    private static final Comparator<Event> ORDER = Comparator.comparing(Event::date)
        .thenComparing(Event::time, Comparator.nullsFirst(Comparator.naturalOrder())).thenComparing(Event::title);

    final Kept kept;
    private final List<Event> all = new ArrayList<>();

    Events(Context c) {
        List<Event> read = new ArrayList<>();
        kept = new Kept(c, "calendrier", o -> read.addAll(read(o)));
        if (kept.problem == null) all.addAll(read);
    }

    static List<Event> read(JSONObject o) throws JSONException {
        List<Event> out = new ArrayList<>();
        JSONArray list = o.getJSONArray("events");
        for (int i = 0; i < list.length(); i++) {
            JSONObject e = list.getJSONObject(i);
            out.add(new Event(e.getString("id"), LocalDate.parse(e.getString("date")), e.has("time") ? LocalTime.parse(e.getString("time")) : null, e.getString("title"), e.optString("note")));
        }
        return out;
    }

    private static JSONObject write(List<Event> events) throws JSONException {
        JSONArray list = new JSONArray();
        for (Event e : events) {
            JSONObject o = new JSONObject().put("id", e.id()).put("date", e.date().toString()).put("title", e.title()).put("note", e.note());
            if (e.time() != null) o.put("time", e.time().toString());
            list.put(o);
        }
        return new JSONObject().put("format", 1).put("events", list);
    }

    JSONObject write() throws JSONException {
        return write(all);
    }

    /**
     * Ce qu'une copie a de plus. Rien d'ici n'est remplacé : un événement changé depuis la copie est gardé, et celui
     * de la copie s'ajoute à côté.
     */
    static List<Event> more(List<Event> here, List<Event> copy) {
        List<Event> out = new ArrayList<>();
        for (Event e : copy) {
            boolean same = false, taken = false;
            for (Event h : here) {
                same |= h.date().equals(e.date()) && Objects.equals(h.time(), e.time()) && h.title().equals(e.title()) && h.note().equals(e.note());
                taken |= h.id().equals(e.id());
            }
            if (!same) out.add(taken ? Event.of(e.date(), e.time(), e.title(), e.note()) : e);
        }
        return out;
    }

    int add(List<Event> copy) throws IOException {
        List<Event> more = more(all, copy), next = new ArrayList<>(all);
        next.addAll(more);
        if (!more.isEmpty()) save(next);
        return more.size();
    }

    List<Event> on(LocalDate day) {
        List<Event> out = new ArrayList<>();
        for (Event e : all) if (e.date().equals(day)) out.add(e);
        out.sort(ORDER);
        return out;
    }

    /** Ajoute, ou remplace celui qui a le même numéro. */
    void put(Event event) throws IOException {
        List<Event> next = new ArrayList<>(all);
        next.removeIf(e -> e.id().equals(event.id()));
        next.add(event);
        save(next);
    }

    void remove(Event event) throws IOException {
        List<Event> next = new ArrayList<>(all);
        next.removeIf(e -> e.id().equals(event.id()));
        save(next);
    }

    /** Le fichier d'abord, la mémoire ensuite : ce que l'écran montre est toujours enregistré. */
    private void save(List<Event> next) throws IOException {
        kept.save(() -> write(next));
        all.clear();
        all.addAll(next);
    }
}
