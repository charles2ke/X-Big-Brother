package ke.charles.xbigbrother;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.app.usage.NetworkStatsManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.os.Build;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;

/** Compares mobile usage with the plan about once an hour and notifies once per threshold and cycle. */
public class PlanAlerts extends JobService {
    private static final int JOB_ID = 1;
    private static final long INTERVAL_MILLIS = 3_600_000L;

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("plan", Context.MODE_PRIVATE);
    }

    /** Stores the plan and schedules the check. Returns false when Android refuses to schedule it. */
    static boolean start(Context context, long allowance, int resetDay, Set<Integer> thresholds, Set<String> excluded) {
        Set<String> stored = new HashSet<>();
        for (int threshold : thresholds) {
            stored.add(Integer.toString(threshold));
        }
        SharedPreferences plan = store(context);
        SharedPreferences.Editor edit = plan.edit();
        // A changed plan may warn again; saving the same plan must not repeat a warning.
        if (plan.getLong("allowance", 0) != allowance || plan.getInt("resetDay", 0) != resetDay
            || !excluded.equals(plan.getStringSet("excluded", null))) {
            edit.clear();
        }
        edit.putLong("allowance", allowance).putInt("resetDay", resetDay)
            .putStringSet("thresholds", stored).putStringSet("excluded", new HashSet<>(excluded)).apply();
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        return scheduler != null && scheduler.schedule(
            new JobInfo.Builder(JOB_ID, new ComponentName(context, PlanAlerts.class))
                .setPeriodic(INTERVAL_MILLIS).setPersisted(true).build()) == JobScheduler.RESULT_SUCCESS;
    }

    static void stop(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler != null) {
            scheduler.cancel(JOB_ID);
        }
        store(context).edit().clear().apply();
        Notices.cancel(context, Notices.PLAN);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try {
                check();
            } catch (RuntimeException ignored) {
                // Unknown usage is never reported as a number; the next hourly run tries again.
            } finally {
                jobFinished(params, false);
            }
        }, "plan-alerts").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private void check() {
        SharedPreferences plan = store(this);
        long allowance = plan.getLong("allowance", 0);
        if (allowance <= 0 || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return;
        }
        if (!UsageReader.hasUsageAccess(this)) {
            if (!plan.getBoolean("accessWarned", false)
                && Notices.show(this, Notices.PLAN, "Data plan alerts are paused",
                    "Usage access is off, so mobile usage is unknown. Turn it on in Android Settings to resume.")) {
                plan.edit().putBoolean("accessWarned", true).apply();
            }
            return;
        }
        plan.edit().putBoolean("accessWarned", false).apply();
        long now = System.currentTimeMillis();
        long start = PlanData.cycleStart(now, plan.getInt("resetDay", 1), TimeZone.getDefault());
        NetworkStatsManager manager = getSystemService(NetworkStatsManager.class);
        Map<Integer, long[]> mobile = manager == null ? null
            : UsageReader.queryTransport(manager, ConnectivityManager.TYPE_MOBILE, start, now, new HashSet<>());
        // Access can be revoked during the query, which would make the totals incomplete.
        if (mobile == null || !UsageReader.hasUsageAccess(this)) {
            return;
        }
        long used = PlanData.usedBytes(mobile, countedUids(plan.getStringSet("excluded", new HashSet<>())));
        List<Integer> thresholds = new ArrayList<>();
        for (String threshold : plan.getStringSet("thresholds", new HashSet<>())) {
            thresholds.add(Integer.parseInt(threshold));
        }
        int alerted = plan.getLong("alertedCycle", 0) == start ? plan.getInt("alerted", 0) : 0;
        int due = PlanData.dueThreshold(used, allowance, thresholds, alerted);
        // The plan can be removed or replaced while the query runs.
        if (due == 0 || plan.getLong("allowance", 0) != allowance) {
            return;
        }
        boolean shown = Notices.show(this, Notices.PLAN, due + "% of your mobile plan reached",
            PlanData.bytesLabel(used) + " of " + PlanData.bytesLabel(allowance) + " since "
                + DateFormat.getDateInstance(DateFormat.MEDIUM).format(new Date(start))
                + ". Estimate for visible apps only; recent traffic may be missing and your carrier's count can be higher.");
        if (shown) {
            plan.edit().putLong("alertedCycle", start).putInt("alerted", due).apply();
        }
    }

    /** Visible UIDs without an excluded package. Traffic of a shared UID cannot be split. */
    private Set<Integer> countedUids(Set<String> excluded) {
        Set<Integer> counted = new TreeSet<>();
        Set<Integer> skipped = new HashSet<>();
        for (String name : UsageReader.launcherPackages(this)) {
            try {
                int uid = getPackageManager().getApplicationInfo(name, 0).uid;
                (excluded.contains(name) ? skipped : counted).add(uid);
            } catch (PackageManager.NameNotFoundException ignored) {
                // The app was removed after the launcher query.
            }
        }
        counted.removeAll(skipped);
        return counted;
    }
}
