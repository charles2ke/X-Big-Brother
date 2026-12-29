package ke.charles.xbigbrother;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import org.junit.Test;

public class PlanDataTest {
    private static final TimeZone NAIROBI = TimeZone.getTimeZone("Africa/Nairobi");

    private static long time(TimeZone zone, int year, int month, int day, int hour) {
        Calendar calendar = Calendar.getInstance(zone);
        calendar.clear();
        calendar.set(year, month - 1, day, hour, 0);
        return calendar.getTimeInMillis();
    }

    @Test
    public void cycleStartsAtLocalMidnightOnTheResetDay() {
        assertEquals(time(NAIROBI, 2026, 12, 5, 0), PlanData.cycleStart(time(NAIROBI, 2026, 12, 5, 0), 5, NAIROBI));
        assertEquals(time(NAIROBI, 2026, 11, 5, 0), PlanData.cycleStart(time(NAIROBI, 2026, 12, 4, 23), 5, NAIROBI));
        assertEquals(time(NAIROBI, 2025, 12, 20, 0), PlanData.cycleStart(time(NAIROBI, 2026, 1, 3, 8), 20, NAIROBI));
    }

    @Test
    public void shortMonthsResetOnTheirLastDay() {
        assertEquals(time(NAIROBI, 2026, 2, 28, 0), PlanData.cycleStart(time(NAIROBI, 2026, 2, 28, 9), 31, NAIROBI));
        assertEquals(time(NAIROBI, 2026, 2, 28, 0), PlanData.cycleStart(time(NAIROBI, 2026, 3, 30, 9), 31, NAIROBI));
        assertEquals(time(NAIROBI, 2026, 1, 31, 0), PlanData.cycleStart(time(NAIROBI, 2026, 2, 27, 9), 31, NAIROBI));
        assertEquals(time(NAIROBI, 2028, 2, 29, 0), PlanData.cycleStart(time(NAIROBI, 2028, 3, 1, 9), 30, NAIROBI));
    }

    @Test
    public void cycleStartFollowsDaylightSaving() {
        TimeZone zone = TimeZone.getTimeZone("Europe/Berlin");
        assertEquals(time(zone, 2026, 3, 20, 0), PlanData.cycleStart(time(zone, 2026, 4, 2, 12), 20, zone));
    }

    @Test
    public void usageSumsBothDirectionsOfCountedUidsOnly() {
        Map<Integer, long[]> totals = new HashMap<>();
        TrafficData.addBytes(totals, 10001, 100, 10, true);
        TrafficData.addBytes(totals, 10002, 5000, 0, false);
        assertEquals(110, PlanData.usedBytes(totals, Arrays.asList(10001, 10003)));
        assertEquals(0, PlanData.usedBytes(totals, Collections.emptyList()));
    }

    @Test
    public void eachThresholdIsDueOnceAndOnlyTheHighestIsReported() {
        List<Integer> thresholds = Arrays.asList(100, 75, 90);
        assertEquals(0, PlanData.dueThreshold(74, 100, thresholds, 0));
        assertEquals(75, PlanData.dueThreshold(75, 100, thresholds, 0));
        assertEquals(0, PlanData.dueThreshold(80, 100, thresholds, 75));
        assertEquals(100, PlanData.dueThreshold(150, 100, thresholds, 75));
        assertEquals(0, PlanData.dueThreshold(500, 100, thresholds, 100));
    }
}
