package app.prisme;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;

/** Les jours à dessiner pour un mois : des semaines entières, du lundi au dimanche. */
final class Month {
    private Month() {}

    static List<LocalDate> days(YearMonth month) {
        LocalDate day = month.atDay(1).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        LocalDate end = month.atEndOfMonth().with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY));
        List<LocalDate> out = new ArrayList<>();
        for (; !day.isAfter(end); day = day.plusDays(1)) out.add(day);
        return out;
    }
}
