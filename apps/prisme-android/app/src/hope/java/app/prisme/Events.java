package app.prisme;

import android.content.Context;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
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
        kept = new Kept(c, "calendrier", o -> {
            JSONArray list = o.getJSONArray("events");
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                read.add(new Event(e.getString("id"), LocalDate.parse(e.getString("date")), e.has("time") ? LocalTime.parse(e.getString("time")) : null, e.getString("title"), e.optString("note")));
            }
        });
        if (kept.problem == null) all.addAll(read);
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
        kept.save(() -> {
            JSONArray list = new JSONArray();
            for (Event e : next) {
                JSONObject o = new JSONObject().put("id", e.id()).put("date", e.date().toString()).put("title", e.title()).put("note", e.note());
                if (e.time() != null) o.put("time", e.time().toString());
                list.put(o);
            }
            return new JSONObject().put("format", 1).put("events", list);
        });
        all.clear();
        all.addAll(next);
    }
}
