package app.prisme;

import static org.junit.Assert.*;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashSet;
import java.util.List;
import org.junit.Test;

public class MonthTest {
    @Test
    public void desSemainesEntieresSansTrou() {
        for (YearMonth m = YearMonth.of(2024, 1); m.getYear() < 2032; m = m.plusMonths(1)) {
            List<LocalDate> d = Month.days(m);
            assertEquals(0, d.size() % 7);
            assertEquals(DayOfWeek.MONDAY, d.get(0).getDayOfWeek());
            assertTrue(d.contains(m.atDay(1)) && d.contains(m.atEndOfMonth()));
            assertEquals(d.size(), new HashSet<>(d).size());
        }
        // Février 2027 commence un lundi et finit un dimanche : quatre semaines pile.
        assertEquals(28, Month.days(YearMonth.of(2027, 2)).size());
    }
}
