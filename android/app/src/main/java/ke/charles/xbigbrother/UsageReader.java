package ke.charles.xbigbrother;

import android.app.AppOpsManager;
import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.ConnectivityManager;
import android.os.Process;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/** Reads launcher apps and Android's network statistics for the dashboard and the plan alerts. */
final class UsageReader {
    private UsageReader() {}

    @SuppressWarnings("deprecation")
    static Set<String> launcherPackages(Context context) {
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        Set<String> packages = new TreeSet<>();
        // Query the launcher intent, not all installed packages. Android package visibility
        // is deliberately limited by the matching <queries> entry in the manifest.
        for (ResolveInfo info : context.getPackageManager().queryIntentActivities(launcher, 0)) {
            if (info.activityInfo != null) {
                packages.add(info.activityInfo.packageName);
            }
        }
        return packages;
    }

    @SuppressWarnings("deprecation")
    static boolean hasUsageAccess(Context context) {
        AppOpsManager ops = context.getSystemService(AppOpsManager.class);
        if (ops == null) {
            return false;
        }
        try {
            return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(), context.getPackageName()) == AppOpsManager.MODE_ALLOWED;
        } catch (SecurityException error) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    static Map<Integer, long[]> queryTransport(
        NetworkStatsManager manager, int transport, long start, long end, Set<String> warnings
    ) {
        String label = transport == ConnectivityManager.TYPE_WIFI ? "Wi-Fi" : "Mobile";
        // Summary buckets contain per-UID totals. One query per transport/period
        // avoids a separate expensive Binder query for every visible app.
        try (NetworkStats stats = manager.querySummary(transport, null, start, end)) {
            if (stats == null) {
                warnings.add(label + " statistics are unavailable. This network's totals are unknown, not zero.");
                return null;
            }
            Map<Integer, long[]> totals = new HashMap<>();
            NetworkStats.Bucket bucket = new NetworkStats.Bucket();
            while (stats.hasNextBucket()) {
                if (!stats.getNextBucket(bucket)) {
                    throw new IllegalStateException("Incomplete Android statistics");
                }
                // Summary buckets are split by state. Like Android Settings, count everything not
                // attributed to the foreground (an app on screen or running a foreground service)
                // as background.
                boolean background = bucket.getState() != NetworkStats.Bucket.STATE_FOREGROUND;
                TrafficData.addBytes(totals, bucket.getUid(), bucket.getRxBytes(), bucket.getTxBytes(), background);
            }
            return totals;
        } catch (SecurityException error) {
            warnings.add(label + " statistics were denied by Android. This network's totals are unknown, not zero.");
            return null;
        } catch (Exception error) {
            warnings.add(label + " statistics could not be read. This network's totals are unknown, not zero.");
            return null;
        }
    }
}
