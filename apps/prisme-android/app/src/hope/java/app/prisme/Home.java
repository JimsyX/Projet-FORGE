package app.prisme;

import android.app.TimePickerDialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/** Hope : un calendrier, les tâches et l'épicerie, qui restent sur le téléphone. */
public final class Home extends Screen implements Copies.Keeper {
    private static final Look LOOK = new Look(true, 0xFFF6FBF7, 0xFFFFFFFF, 0xFF14281D, 0xFF52685B, 0xFF1F7A4D, 0xFFFFFFFF, 0xFFA33A1B);
    private static final Locale FR = Locale.FRENCH;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("EEEE d MMMM", FR);
    private static final DateTimeFormatter HOUR = DateTimeFormatter.ofPattern("HH:mm", FR);
    private Events events;
    private YearMonth month = YearMonth.now();
    private LocalDate day = LocalDate.now();
    private Events.Event removed;
    /** Ce que la dernière copie ouverte a apporté. */
    private volatile String found;
    private final Copies copies = new Copies(this, this);
    /** Une des trois pages est affichée, et non une fiche en cours d'écriture. */
    private boolean home;
    private enum Tab { CALENDAR, TASKS, GROCERIES }

    private Tab tab = Tab.CALENDAR;
    private Lists tasks, groceries;
    /** La liste d'avant le dernier retrait, pour « Annuler ». */
    private List<Lists.Item> before;
    /** La fiche ouverte, gardée pour que tourner ou quitter l'écran un instant ne perde rien. */
    private LocalTime time;

    @Override
    Look look() {
        return LOOK;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        events = new Events(this);
        tasks = new Lists(this, "taches");
        groceries = new Lists(this, "epicerie");
        if (saved != null) tab = Tab.values()[saved.getInt("tab")];
        draw();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt("tab", tab.ordinal());
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Le jour a pu changer pendant la pause. Une liste, elle, garde ce que tu étais en train d'écrire.
        if (home && tab == Tab.CALENDAR) draw();
    }

    private void draw() {
        home = true;
        if (tab == Tab.TASKS) drawList(tasks, "Tâches", "Une tâche à faire", "Tout est fait.");
        else if (tab == Tab.GROCERIES) drawList(groceries, "Épicerie", "Lait, œufs, pain…", "Rien à acheter.");
        else drawCalendar();
    }

    private View tabs() {
        LinearLayout r = row();
        r.addView(tab(Tab.CALENDAR, "Calendrier"), part());
        r.addView(tab(Tab.TASKS, "Tâches"), part());
        r.addView(tab(Tab.GROCERIES, "Épicerie"), part());
        return r;
    }

    private Button tab(Tab t, String label) {
        Runnable go = () -> {
            tab = t;
            before = null;
            removed = null;
            draw();
        };
        Button b = t == tab ? button(label, go) : quiet(label, go);
        b.setTextSize(15);
        b.setPadding(dp(4), 0, dp(4), 0);
        b.setSelected(t == tab);
        return b;
    }

    private void drawList(Lists list, String title, String hint, String empty) {
        page(title, null);
        add(tabs());
        if (list.kept.problem != null) add(card(para(list.kept.problem)));
        EditText what = field(hint, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        what.setImeOptions(EditorInfo.IME_ACTION_DONE);
        Runnable put = () -> {
            List<String> texts = list == groceries ? Lists.split(what.getText().toString()) : one(what.getText().toString());
            if (texts.isEmpty()) return;
            change(list, null, () -> list.add(texts));
        };
        what.setOnEditorActionListener((v, action, event) -> {
            put.run();
            return true;
        });
        add(what);
        add(button("Ajouter", put));
        List<Lists.Item> items = list.items();
        if (items.isEmpty()) add(soft(empty));
        boolean done = false;
        for (Lists.Item i : items) {
            done |= i.done();
            add(line(list, i));
        }
        if (before != null) {
            List<Lists.Item> back = before;
            add(link("Annuler le retrait", () -> change(list, null, () -> list.set(back))));
        }
        if (done) add(quiet("Retirer ce qui est coché", () -> change(list, list.copy(), list::clearDone)));
        add(soft("Touche une ligne pour la cocher."));
    }

    /** Une tâche garde ses virgules : « Appeler Marie, puis Paul » n'en fait qu'une. */
    private static List<String> one(String typed) {
        return typed.isBlank() ? List.of() : List.of(typed.trim());
    }

    private View line(Lists list, Lists.Item i) {
        LinearLayout r = row();
        CheckBox box = new CheckBox(this);
        box.setText(i.text());
        box.setTextSize(17);
        box.setTextColor(i.done() ? look().soft() : look().text());
        box.setButtonTintList(ColorStateList.valueOf(look().accent()));
        box.setChecked(i.done());
        box.setMinHeight(dp(48));
        box.setPadding(dp(8), 0, 0, 0);
        if (i.done()) box.setPaintFlags(box.getPaintFlags() | Paint.STRIKE_THRU_TEXT_FLAG);
        box.setOnClickListener(v -> change(list, null, () -> list.toggle(i)));
        r.addView(box, part());
        Button remove = quiet("✕", () -> change(list, list.copy(), () -> list.remove(i)));
        remove.setContentDescription("Retirer " + i.text());
        remove.setMinWidth(0);
        remove.setMinimumWidth(0);
        r.addView(remove, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return r;
    }

    private interface Change {
        void run() throws IOException;
    }

    /** Enregistre puis redessine ; si l'enregistrement échoue, ce qui est écrit reste à l'écran. */
    private void change(Lists list, List<Lists.Item> undo, Change change) {
        try {
            change.run();
            before = undo;
            draw();
        } catch (IOException e) {
            Toast.makeText(this, why(e), Toast.LENGTH_LONG).show();
        }
    }

    private void drawCalendar() {
        page(name(month), null);
        add(tabs());
        if (events.kept.problem != null) add(card(para(events.kept.problem)));
        LinearLayout move = row();
        move.addView(arrow("‹", "Mois précédent", -1), part());
        move.addView(quiet("Aujourd'hui", () -> {
            day = LocalDate.now();
            month = YearMonth.from(day);
            draw();
        }), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 2));
        move.addView(arrow("›", "Mois suivant", 1), part());
        add(move);
        add(grid());
        add(section(first(day.format(DAY))));
        List<Events.Event> list = events.on(day);
        if (list.isEmpty()) add(soft("Rien de prévu."));
        for (Events.Event e : list) {
            LinearLayout c = card(text(e.title(), 18, look().text()), soft(e.time() == null ? "Toute la journée" : e.time().format(HOUR)), e.note().isEmpty() ? null : para(e.note()));
            c.setOnClickListener(v -> edit(e));
            c.setContentDescription(e.title() + ", " + (e.time() == null ? "toute la journée" : e.time().format(HOUR)) + ". Toucher pour modifier.");
            add(c);
        }
        if (removed != null) {
            Events.Event back = removed;
            add(card(para("« " + back.title() + " » est supprimé."), link("Annuler", () -> save(back))));
        }
        add(button("Ajouter un événement", () -> edit(null)));
        add(account());
        add(copies());
    }

    private View copies() {
        long last = getPreferences(MODE_PRIVATE).getLong("copie", 0);
        TextView says = last > 0 ? soft("La dernière : " + DateTimeFormatter.ofPattern("d MMMM yyyy", FR).withZone(ZoneId.systemDefault()).format(Instant.ofEpochSecond(last)) + ".")
            : warn("Pas encore de copie : si tu perds ce téléphone, tout est perdu.");
        return card(section("Copie de secours"), found == null ? null : para(found), says, quiet("Faire une copie", leave(copies::save)), quiet("Ouvrir une copie", leave(copies::open)));
    }

    private TextView warn(String s) {
        TextView t = para(s);
        t.setTextColor(look().warn());
        return t;
    }

    /** Quitte l'accueil : il ne se redessine plus tout seul. */
    private Runnable leave(Runnable then) {
        return () -> {
            home = false;
            then.run();
        };
    }

    @Override
    public void home() {
        draw();
    }

    @Override
    public Copies.Copy copy() throws Exception {
        found = null;
        JSONObject all = new JSONObject().put("format", 1).put("app", "hope").put("calendrier", events.write()).put("taches", tasks.write()).put("epicerie", groceries.write());
        return new Copies.Copy("hope", "Ton calendrier, tes tâches et ton épicerie, dans un seul fichier fermé. Il s'ouvre aussi dans Hope sur Ubuntu.", all.toString().getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public void copied() {
        getPreferences(MODE_PRIVATE).edit().putLong("copie", System.currentTimeMillis() / 1000).apply();
    }

    @Override
    public String beforeOpening() {
        return "Ce que la copie a de plus s'ajoute ici. Rien n'est remplacé ni effacé.";
    }

    @Override
    public void restore(byte[] plain) throws Exception {
        JSONObject all = new JSONObject(new String(plain, StandardCharsets.UTF_8));
        if (!all.optString("app").equals("hope")) throw new IOException("C'est la copie de ton compte Prisme : ouvre-la dans Shield, pas ici.");
        if (all.getInt("format") != 1) throw new IOException("Cette copie vient d'une version plus récente de Hope.");
        // Tout est lu avant le premier changement.
        List<Events.Event> e = Events.read(all.getJSONObject("calendrier"));
        List<Lists.Item> t = Lists.read(all.getJSONObject("taches")), g = Lists.read(all.getJSONObject("epicerie"));
        int n = events.add(e) + tasks.restore(t) + groceries.restore(g);
        found = n == 0 ? "Tout était déjà ici." : n == 1 ? "1 élément retrouvé." : n + " éléments retrouvés.";
    }

    private View account() {
        Account me = Account.ask(this);
        if (me != null) return soft("Connecté à ton compte Prisme : " + me.name());
        if (Apps.state(this, Apps.SHIELD) == Apps.State.TRUE) return link("Me connecter avec mon compte Prisme", () -> startActivityForResult(Account.connect(), 1));
        return soft("Compte Prisme : installe Shield pour te connecter. Le calendrier marche très bien sans.");
    }

    private Button arrow(String sign, String says, int step) {
        Button b = quiet(sign, () -> {
            month = month.plusMonths(step);
            day = month.equals(YearMonth.now()) ? LocalDate.now() : month.atDay(1);
            draw();
        });
        b.setContentDescription(says);
        b.setTextSize(22);
        return b;
    }

    private View grid() {
        LinearLayout c = card();
        c.setPadding(dp(8), dp(10), dp(8), dp(10));
        LinearLayout head = row();
        for (DayOfWeek d : DayOfWeek.values()) {
            TextView t = soft(d.getDisplayName(TextStyle.NARROW, FR).toUpperCase(FR));
            t.setGravity(Gravity.CENTER);
            t.setContentDescription(d.getDisplayName(TextStyle.FULL, FR));
            head.addView(t, part());
        }
        c.addView(head);
        LinearLayout week = null;
        for (LocalDate d : Month.days(month)) {
            if (d.getDayOfWeek() == DayOfWeek.MONDAY) c.addView(week = row());
            week.addView(cell(d), new LinearLayout.LayoutParams(0, dp(48), 1));
        }
        return c;
    }

    private View cell(LocalDate d) {
        int count = events.on(d).size();
        boolean chosen = d.equals(day), today = d.equals(LocalDate.now());
        TextView t = text(d.getDayOfMonth() + "\n" + (count == 0 ? " " : "•"), 15, chosen ? look().onAccent() : YearMonth.from(d).equals(month) ? look().text() : 0xFF6B8073);
        t.setLineSpacing(0, .85f);
        t.setGravity(Gravity.CENTER);
        if (today) t.setTypeface(Typeface.DEFAULT_BOLD);
        if (chosen || today) {
            GradientDrawable shape = new GradientDrawable();
            shape.setCornerRadius(dp(14));
            if (chosen) shape.setColor(look().accent());
            else shape.setStroke(dp(2), look().accent());
            t.setBackground(shape);
        }
        t.setContentDescription(d.format(DAY) + (today ? ", aujourd'hui" : "") + (count == 0 ? "" : count == 1 ? ", 1 événement" : ", " + count + " événements"));
        t.setSelected(chosen);
        t.setOnClickListener(v -> {
            day = d;
            month = YearMonth.from(d);
            draw();
        });
        return t;
    }

    private void edit(Events.Event old) {
        home = false;
        removed = null;
        time = old == null ? null : old.time();
        page(old == null ? "Nouvel événement" : "Modifier", this::draw);
        add(soft(first(day.format(DAY))));
        EditText title = field("Quoi ?", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        EditText note = field("Une note, si tu veux", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        if (old != null) {
            title.setText(old.title());
            note.setText(old.note());
        }
        add(title);
        Button when = quiet("", () -> {});
        Runnable say = () -> when.setText(time == null ? "Toute la journée · choisir une heure" : "À " + time.format(HOUR) + " · changer");
        when.setOnClickListener(v -> {
            LocalTime t = time == null ? LocalTime.of(9, 0) : time;
            TimePickerDialog d = new TimePickerDialog(this, (p, h, m) -> {
                time = LocalTime.of(h, m);
                say.run();
            }, t.getHour(), t.getMinute(), DateFormat.is24HourFormat(this));
            d.setButton(TimePickerDialog.BUTTON_NEUTRAL, "Toute la journée", (x, y) -> {
                time = null;
                say.run();
            });
            d.show();
        });
        say.run();
        add(when);
        add(note);
        add(button("Enregistrer", () -> {
            String t = title.getText().toString().trim();
            if (t.isEmpty()) {
                title.setError("Écris au moins un mot");
                return;
            }
            String n = note.getText().toString().trim();
            save(old == null ? Events.Event.of(day, time, t, n) : new Events.Event(old.id(), day, time, t, n));
        }));
        if (old != null) add(link("Supprimer", () -> {
            try {
                events.remove(old);
                removed = old;
                draw();
            } catch (IOException e) {
                title.setError(why(e));
            }
        }));
    }

    private void save(Events.Event e) {
        try {
            events.put(e);
            removed = null;
            draw();
        } catch (IOException x) {
            Toast.makeText(this, why(x), Toast.LENGTH_LONG).show();
        }
    }

    private LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        return r;
    }

    private LinearLayout.LayoutParams part() {
        return new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
    }

    private static String name(YearMonth m) {
        return first(m.format(DateTimeFormatter.ofPattern("MMMM yyyy", FR)));
    }

    private static String first(String s) {
        return s.substring(0, 1).toUpperCase(FR) + s.substring(1);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        copies.answer(request, result, data);
        if (request == 1) draw();
    }
}
