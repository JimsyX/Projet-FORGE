package app.prisme;

import static org.junit.Assert.assertEquals;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** Ouvrir une copie ajoute, et ne remplace ni n'efface jamais. */
public class CopyTest {
    private static final LocalDate DAY = LocalDate.of(2027, 1, 2);

    @Test
    public void lesDeuxVersionsDUnEvenementChange() {
        List<Events.Event> here = new ArrayList<>(List.of(new Events.Event("1", DAY, LocalTime.of(9, 30), "Dentiste, reporté", "")));
        List<Events.Event> copy = List.of(new Events.Event("1", DAY, LocalTime.of(9, 30), "Dentiste", ""), new Events.Event("2", DAY, null, "Marché", ""));
        List<Events.Event> more = Events.more(here, copy);
        assertEquals(List.of("Dentiste", "Marché"), more.stream().map(Events.Event::title).toList());
        assertEquals(1, more.stream().filter(e -> e.id().equals("2")).count());
        assertEquals(0, more.stream().filter(e -> e.id().equals("1")).count());
        // Une deuxième fois ne change plus rien.
        here.addAll(more);
        assertEquals(List.of(), Events.more(here, copy));
    }

    @Test
    public void uneLigneCocheeResteCochee() {
        List<Lists.Item> here = List.of(new Lists.Item("9", "Œufs", true));
        List<Lists.Item> copy = List.of(new Lists.Item("9", "Œufs", false), new Lists.Item("8", "Lait", false));
        assertEquals(List.of(copy.get(1)), Lists.more(here, copy));
    }
}
