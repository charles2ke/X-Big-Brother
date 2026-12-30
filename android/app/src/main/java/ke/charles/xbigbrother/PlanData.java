package ke.charles.xbigbrother;

import java.util.Calendar;
import java.util.Collection;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/** Plan arithmetic for background alerts. It must match src/plan.ts. */
final class PlanData {
    private PlanData() {}

    /** Local midnight at which the current cycle started. Short months reset on their last day. */
    static long cycleStart(long now, int resetDay, TimeZone zone) {
        if (resetDay < 1 || resetDay > 31) {
            throw new IllegalArgumentException("resetDay must be 1 to 31");
        }
        Calendar today = Calendar.getInstance(zone, Locale.US);
        today.setTimeInMillis(now);
        Calendar start = Calendar.getInstance(zone, Locale.US);
        start.clear();
        start.set(today.get(Calendar.YEAR), today.get(Calendar.MONTH), 1);
        if (today.get(Calendar.DAY_OF_MONTH) < Math.min(resetDay, start.getActualMaximum(Calendar.DAY_OF_MONTH))) {
            start.add(Calendar.MONTH, -1);
        }
        start.set(Calendar.DAY_OF_MONTH, Math.min(resetDay, start.getActualMaximum(Calendar.DAY_OF_MONTH)));
        return start.getTimeInMillis();
    }

    /** Received and sent bytes of the given UIDs, from {@link TrafficData#addBytes} counters. */
    static long usedBytes(Map<Integer, long[]> totals, Collection<Integer> uids) {
        long used = 0;
        for (int uid : uids) {
            long[] bytes = totals.get(uid);
            if (bytes != null) {
                used = Math.addExact(used, Math.addExact(bytes[0], bytes[1]));
            }
        }
        return used;
    }

    /** Highest threshold reached that is above the last one alerted, or 0. */
    static int dueThreshold(long used, long allowance, Collection<Integer> thresholds, int alerted) {
        int due = 0;
        for (int threshold : thresholds) {
            if (threshold > alerted && threshold > due && used >= allowance * (threshold / 100.0)) {
                due = threshold;
            }
        }
        return due;
    }

    static String bytesLabel(long bytes) {
        double megabytes = bytes / 1048576.0;
        return megabytes < 1024 ? String.format(Locale.getDefault(), "%.0f MB", megabytes)
            : String.format(Locale.getDefault(), "%.1f GB", megabytes / 1024);
    }
}
