package ke.charles.xbigbrother;

import android.app.Activity;
import android.app.usage.NetworkStatsManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.PermissionInfo;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.Settings;
import android.text.TextUtils;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "TrafficMonitor",
    permissions = @Permission(alias = TrafficMonitorPlugin.NOTIFICATIONS, strings = "android.permission.POST_NOTIFICATIONS")
)
public class TrafficMonitorPlugin extends Plugin {
    static final String NOTIFICATIONS = "notifications";
    private static final long MAX_USAGE_RANGE_MILLIS = 100 * TrafficData.DAY_MILLIS;
    private static final Pattern REPORT_NAME = Pattern.compile("[a-z0-9-]{1,100}\\.(csv|json)");
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean reading = new AtomicBoolean();

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        Object requested = call.getData().opt("days");
        if (!(requested instanceof Number)
            || (((Number) requested).doubleValue() != 7 && ((Number) requested).doubleValue() != 30)) {
            call.reject("days must be 7 or 30", "INVALID_DAYS");
            return;
        }
        int days = ((Number) requested).intValue();
        if (!reading.compareAndSet(false, true)) {
            call.reject("A snapshot is already being read. Please try again.", "BUSY");
            return;
        }
        try {
            worker.execute(() -> {
                try {
                    call.resolve(snapshot(days));
                } catch (Exception error) {
                    call.reject("Unable to read the Android app inventory.", "SNAPSHOT_FAILED", error);
                } finally {
                    reading.set(false);
                }
            });
        } catch (RejectedExecutionException error) {
            reading.set(false);
            call.reject("The app is closing.", "UNAVAILABLE");
        }
    }

    private static JSObject counters(long[] bytes) {
        JSObject result = new JSObject();
        for (int i = 0; i < TrafficData.DAY_FIELDS.length; i++) {
            result.put(TrafficData.DAY_FIELDS[i], bytes[i]);
        }
        return result;
    }

    /** Per-app totals for one period, for billing cycles and comparisons that do not follow UTC days. */
    @PluginMethod
    public void getUsage(PluginCall call) {
        Object from = call.getData().opt("start");
        Object to = call.getData().opt("end");
        long start = from instanceof Number ? ((Number) from).longValue() : -1;
        long end = to instanceof Number ? ((Number) to).longValue() : -1;
        if (start < 0 || end <= start || end - start > MAX_USAGE_RANGE_MILLIS) {
            call.reject("Choose a period of at most 100 days.", "INVALID_RANGE");
            return;
        }
        run(call, "Unable to read Android usage for this period.", () -> call.resolve(usage(start, end)));
    }

    private JSObject usage(long start, long end) {
        Set<String> unavailable = new LinkedHashSet<>();
        Map<Integer, long[]> wifi = null;
        Map<Integer, long[]> mobile = null;
        NetworkStatsManager manager = getContext().getSystemService(NetworkStatsManager.class);
        if (manager != null && UsageReader.hasUsageAccess(getContext())) {
            Set<String> ignored = new LinkedHashSet<>();
            wifi = UsageReader.queryTransport(manager, ConnectivityManager.TYPE_WIFI, start, end, ignored);
            // Android 7–9 needs phone identifiers for mobile totals; see snapshot().
            mobile = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ? null
                : UsageReader.queryTransport(manager, ConnectivityManager.TYPE_MOBILE, start, end, ignored);
        }
        // Checked last: access can be revoked while the queries are in progress.
        boolean access = UsageReader.hasUsageAccess(getContext());
        TrafficData.updateAvailability(unavailable, access ? wifi : null, access ? mobile : null);
        JSArray apps = new JSArray();
        if (access) {
            Set<Integer> uids = new TreeSet<>();
            for (String name : UsageReader.launcherPackages(getContext())) {
                try {
                    uids.add(getContext().getPackageManager().getApplicationInfo(name, 0).uid);
                } catch (PackageManager.NameNotFoundException ignored) {
                    // The app was removed after the launcher query.
                }
            }
            for (int uid : uids) {
                long[] bytes = TrafficData.dayCounters(uid, wifi, mobile);
                if (bytes != null) {
                    JSObject app = counters(bytes);
                    app.put("id", "uid:" + uid);
                    apps.put(app);
                }
            }
        }
        JSObject result = new JSObject();
        result.put("accessGranted", access);
        result.put("unavailableNetworks", new JSArray(new ArrayList<>(unavailable)));
        result.put("apps", apps);
        return result;
    }

    private interface Task {
        void run() throws Exception;
    }

    private void run(PluginCall call, String failure, Task task) {
        try {
            worker.execute(() -> {
                try {
                    task.run();
                } catch (Exception error) {
                    call.reject(failure, "FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The app is closing.", "UNAVAILABLE");
        }
    }

    private JSObject snapshot(int days) {
        long now = System.currentTimeMillis();
        Set<String> warnings = new LinkedHashSet<>();
        Set<String> unavailableNetworks = new LinkedHashSet<>();
        warnings.add("Totals cover only visible launcher-app UIDs in this Android profile, not all device traffic. "
            + "Hidden apps, other profiles, removed apps and system traffic are excluded or unknown.");
        warnings.add("Days and query intervals use UTC; today is partial. Android counters can lag, "
            + "be rounded to reporting buckets, or be unavailable. No live packet capture is performed.");
        warnings.add("Permissions are Android's declared permission grant flags, not evidence of use. "
            + "One-time and app-op restrictions may differ; review Android Settings.");
        warnings.add("Special access covers accessibility, usage access, display over other apps, notification access "
            + "and device admin, as Android reports them now. Other kinds are not checked.");
        SpecialAccess special = new SpecialAccess(getContext());
        Map<Integer, AppGroup> groups = inventory(warnings, special);
        boolean access = UsageReader.hasUsageAccess(getContext());
        if (!access) {
            unavailableNetworks.add("wifi");
            unavailableNetworks.add("mobile");
            warnings.add("Usage access is not granted. Apps and permissions remain visible; "
                + "traffic is unknown until you grant this app Usage access in Android Settings.");
        } else {
            NetworkStatsManager manager = getContext().getSystemService(NetworkStatsManager.class);
            if (manager == null) {
                unavailableNetworks.add("wifi");
                unavailableNetworks.add("mobile");
                warnings.add("Android network statistics are unavailable. Traffic is unknown, not zero.");
            } else {
                for (TrafficData.Window window : TrafficData.windows(days, now)) {
                    if (Thread.currentThread().isInterrupted()) {
                        throw new IllegalStateException("Snapshot cancelled");
                    }
                    Map<Integer, long[]> wifi = UsageReader.queryTransport(manager,
                        ConnectivityManager.TYPE_WIFI, window.start, window.end, warnings);
                    Map<Integer, long[]> mobile;
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                        // Android 10+ supports a null subscriber ID for aggregate mobile queries.
                        // On older releases we refuse to request phone identifiers/READ_PHONE_STATE.
                        mobile = null;
                        warnings.add("Mobile usage is unavailable on Android 7–9 without phone identifiers, "
                            + "which this app does not request. Mobile totals are unknown, not zero.");
                    } else {
                        mobile = UsageReader.queryTransport(manager,
                            ConnectivityManager.TYPE_MOBILE, window.start, window.end, warnings);
                    }
                    // Any failed day invalidates this transport's totals for the entire snapshot.
                    // The other transport remains usable, including on Android 7–9.
                    TrafficData.updateAvailability(unavailableNetworks, wifi, mobile);
                    for (AppGroup group : groups.values()) {
                        long[] bytes = TrafficData.dayCounters(group.uid, wifi, mobile);
                        // Days without traffic are omitted to keep the bridge payload small; the
                        // dashboard reads a missing day as zero.
                        if (bytes == null) {
                            continue;
                        }
                        JSObject day = counters(bytes);
                        day.put("date", window.date);
                        group.days.put(day);
                    }
                }
            }
            // Access can be revoked while the background queries are in progress.
            access = UsageReader.hasUsageAccess(getContext());
            if (!access) {
                unavailableNetworks.add("wifi");
                unavailableNetworks.add("mobile");
                for (AppGroup group : groups.values()) {
                    group.days = new JSArray();
                }
                warnings.add("Usage access was revoked during the query. Traffic has been cleared.");
            }
        }
        List<AppGroup> sorted = new ArrayList<>(groups.values());
        sorted.sort(Comparator.comparing(AppGroup::name, String.CASE_INSENSITIVE_ORDER)
            .thenComparingInt(group -> group.uid));
        JSArray apps = new JSArray();
        for (AppGroup group : sorted) {
            apps.put(group.toJson());
        }
        JSObject result = new JSObject();
        result.put("accessGranted", access);
        result.put("generatedAt", TrafficData.format(now, "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"));
        result.put("apps", apps);
        result.put("warnings", new JSArray(new ArrayList<>(warnings)));
        result.put("unavailableNetworks", new JSArray(new ArrayList<>(unavailableNetworks)));
        result.put("unavailableSpecialAccess", new JSArray(new ArrayList<>(special.unavailable)));
        // Every day carries the foreground/background split read in queryTransport.
        result.put("backgroundAvailable", true);
        return result;
    }

    @SuppressWarnings("deprecation")
    private Map<Integer, AppGroup> inventory(Set<String> warnings, SpecialAccess special) {
        PackageManager pm = getContext().getPackageManager();
        Map<Integer, AppGroup> groups = new TreeMap<>();
        // Most apps request the same common permissions; look each label up once per snapshot.
        Map<String, String> permissionLabels = new HashMap<>();
        for (String packageName : UsageReader.launcherPackages(getContext())) {
            try {
                PackageInfo info = pm.getPackageInfo(packageName, PackageManager.GET_PERMISSIONS);
                ApplicationInfo app = info.applicationInfo;
                if (app == null) {
                    continue;
                }
                AppGroup group = groups.computeIfAbsent(app.uid, AppGroup::new);
                group.packages.add(packageName);
                group.labels.add(pm.getApplicationLabel(app).toString());
                group.special.addAll(special.of(info));
                if (info.requestedPermissions == null) {
                    continue;
                }
                for (int i = 0; i < info.requestedPermissions.length; i++) {
                    String id = info.requestedPermissions[i];
                    boolean granted = info.requestedPermissionsFlags != null
                        && i < info.requestedPermissionsFlags.length
                        && (info.requestedPermissionsFlags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0;
                    JSObject permission = group.permissions.get(id);
                    if (permission == null) {
                        permission = new JSObject();
                        permission.put("id", id);
                        permission.put("label", permissionLabels.computeIfAbsent(id, key -> permissionLabel(pm, key)));
                        permission.put("granted", granted);
                        group.permissions.put(id, permission);
                    } else if (granted) {
                        permission.put("granted", true);
                    }
                }
            } catch (PackageManager.NameNotFoundException | SecurityException error) {
                warnings.add("An app changed or became inaccessible while reading the inventory. Refresh to retry.");
            }
        }
        // NetworkStats identifies UIDs, not packages. Shared-UID packages must be grouped
        // once to avoid duplicate bytes; invisible UID siblings cannot be separated.
        warnings.add("Shared UIDs are counted once. Their traffic cannot be split between packages "
            + "and may include hidden UID siblings. Group permissions are combined across visible packages.");
        return groups;
    }

    private static String permissionLabel(PackageManager pm, String id) {
        try {
            PermissionInfo permissionInfo = pm.getPermissionInfo(id, 0);
            return permissionInfo.loadLabel(pm).toString();
        } catch (PackageManager.NameNotFoundException ignored) {
            // An unavailable custom permission has no system label; retain its real ID.
            return id;
        }
    }

    @PluginMethod
    public void openUsageSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
        intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
        openSettings(call, intent, new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
    }

    @PluginMethod
    public void openSpecialAccessSettings(PluginCall call) {
        Intent intent = SpecialAccess.settings(call.getString("access"));
        if (intent == null) {
            call.reject("Unknown special access.", "INVALID_ACCESS");
            return;
        }
        openSettings(call, intent, new Intent(Settings.ACTION_SETTINGS));
    }

    @PluginMethod
    public void savePlan(PluginCall call) {
        if (!call.getData().optBoolean("notify", false) || Notices.enabled(getContext())
            || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            storePlan(call);
        } else {
            requestPermissionForAlias(NOTIFICATIONS, call, "storePlan");
        }
    }

    @PermissionCallback
    private void storePlan(PluginCall call) {
        try {
            JSONObject plan = call.getData();
            Set<Integer> thresholds = new TreeSet<>();
            JSONArray wanted = plan.getJSONArray("thresholds");
            for (int i = 0; i < wanted.length(); i++) {
                thresholds.add(wanted.getInt(i));
            }
            if (!plan.getBoolean("notify") || thresholds.isEmpty()) {
                PlanAlerts.stop(getContext());
                call.resolve(alertStatus());
                return;
            }
            long allowance = plan.getLong("allowanceBytes");
            int resetDay = plan.getInt("resetDay");
            Set<String> excluded = new HashSet<>();
            JSONArray names = plan.getJSONArray("excluded");
            for (int i = 0; i < names.length(); i++) {
                excluded.add(names.getString(i));
            }
            if (allowance <= 0 || resetDay < 1 || resetDay > 31) {
                call.reject("Check the plan's allowance and reset day.", "INVALID_PLAN");
                return;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                PlanAlerts.stop(getContext());
                call.reject("Mobile usage is unavailable on Android 7–9, so it cannot be checked.", "UNSUPPORTED");
                return;
            }
            if (!PlanAlerts.start(getContext(), allowance, resetDay, thresholds, excluded)) {
                call.reject("Android could not schedule plan alerts.", "SCHEDULE_FAILED");
                return;
            }
            call.resolve(alertStatus());
        } catch (JSONException error) {
            call.reject("The plan is incomplete.", "INVALID_PLAN", error);
        }
    }

    @PluginMethod
    public void getAlertStatus(PluginCall call) {
        call.resolve(alertStatus());
    }

    private JSObject alertStatus() {
        JSObject result = new JSObject();
        result.put("notifications", Notices.enabled(getContext()));
        return result;
    }

    @PluginMethod
    public void getBlocking(PluginCall call) {
        // Restarts the service if Android ended it, so "on" is only reported while it runs.
        BlockingService.sync(getContext(), () -> call.resolve(blocking()));
    }

    private JSObject blocking() {
        BlockingStore store = new BlockingStore(getContext());
        JSObject rules = new JSObject();
        for (Map.Entry<String, Set<String>> rule : store.rules().entrySet()) {
            rules.put(rule.getKey(), new JSArray(new ArrayList<>(rule.getValue())));
        }
        JSObject result = new JSObject();
        result.put("enabled", store.enabled());
        result.put("rules", rules);
        result.put("stopped", store.stopped() == null ? JSONObject.NULL : store.stopped());
        return result;
    }

    @PluginMethod
    public void setBlocking(PluginCall call) {
        Map<String, Set<String>> rules = new HashMap<>();
        JSONObject wanted = call.getData().optJSONObject("rules");
        if (wanted == null) {
            call.reject("Blocking rules are missing.", "INVALID_RULES");
            return;
        }
        for (Iterator<String> names = wanted.keys(); names.hasNext();) {
            String name = names.next();
            JSONArray kinds = wanted.optJSONArray(name);
            Set<String> known = new HashSet<>();
            for (int i = 0; kinds != null && i < kinds.length(); i++) {
                known.add(kinds.optString(i));
            }
            if (!BlockRules.validPackage(name) || known.isEmpty() || !BlockRules.KINDS.containsAll(known)
                || name.equals(getContext().getPackageName())) {
                call.reject("Choose apps and networks to block.", "INVALID_RULES");
                return;
            }
            rules.put(name, known);
        }
        BlockingStore store = new BlockingStore(getContext());
        boolean enable = call.getData().optBoolean("enabled", false) && !rules.isEmpty();
        store.setRules(rules);
        if (!enable || store.enabled()) {
            applyBlocking(call, enable);
            return;
        }
        // Android shows its own VPN consent dialog. Null means the user already approved this app.
        Intent consent;
        try {
            consent = VpnService.prepare(getContext());
        } catch (RuntimeException error) {
            call.reject("This device does not allow a local VPN.", "VPN_UNAVAILABLE", error);
            return;
        }
        if (consent == null) {
            applyBlocking(call, true);
            return;
        }
        try {
            startActivityForResult(call, consent, "vpnConsent");
        } catch (ActivityNotFoundException error) {
            call.reject("This device does not allow a local VPN.", "VPN_UNAVAILABLE", error);
        }
    }

    @ActivityCallback
    private void vpnConsent(PluginCall call, ActivityResult result) {
        if (call != null) {
            applyBlocking(call, result.getResultCode() == Activity.RESULT_OK);
        }
    }

    private void applyBlocking(PluginCall call, boolean enable) {
        new BlockingStore(getContext()).setState(enable, null);
        Notices.cancel(getContext(), Notices.BLOCKING_STOPPED);
        BlockingService.sync(getContext(), () -> call.resolve(blocking()));
    }

    @PluginMethod
    public void shareReport(PluginCall call) {
        String filename = call.getString("filename");
        String mimeType = call.getString("mimeType");
        String content = call.getString("content");
        if (filename == null || content == null || !REPORT_NAME.matcher(filename).matches()
            || !(filename.endsWith(".csv") ? "text/csv" : "application/json").equals(mimeType)) {
            call.reject("This report cannot be shared.", "INVALID_REPORT");
            return;
        }
        run(call, "The report could not be prepared.", () -> {
            // Only the latest report is kept, in the private cache.
            deleteReports();
            File folder = reports();
            if (!folder.mkdirs() && !folder.isDirectory()) {
                throw new IOException("No report folder");
            }
            File file = createReportFile(folder, filename);
            try (FileOutputStream output = new FileOutputStream(file)) {
                output.write(content.getBytes(StandardCharsets.UTF_8));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType(mimeType).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // The chooser passes read access on only for URIs in the clip data.
            send.setClipData(ClipData.newRawUri(filename, uri));
            openSettings(call, Intent.createChooser(send, "Share report"), null);
        });
    }

    private File reports() {
        return new File(getContext().getCacheDir(), "reports");
    }

    static File createReportFile(File folder, String filename) throws IOException {
        int extension = filename.lastIndexOf('.');
        return File.createTempFile("report-" + filename.substring(0, extension) + "-", filename.substring(extension), folder);
    }

    private void deleteReports() throws IOException {
        File[] files = reports().listFiles();
        if (files != null) {
            for (File file : files) {
                if (!file.delete() && file.exists()) {
                    throw new IOException("A report could not be deleted");
                }
            }
        }
    }

    /** Prints the current page; the dashboard's print styles leave only the report. */
    @PluginMethod
    public void printReport(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                String name = "X Big Brother report";
                getActivity().getSystemService(PrintManager.class).print(name,
                    getBridge().getWebView().createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Printing is unavailable on this device.", "PRINT_UNAVAILABLE", error);
            }
        });
    }

    @PluginMethod
    public void clearLocalData(PluginCall call) {
        PlanAlerts.stop(getContext());
        new BlockingStore(getContext()).clear();
        Notices.cancel(getContext(), Notices.BLOCKING_STOPPED);
        BlockingService.sync(getContext(), () -> run(call, "Some local data could not be deleted.", () -> {
            deleteReports();
            call.resolve();
        }));
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        String packageName = call.getString("packageName");
        try {
            if (packageName == null || !UsageReader.launcherPackages(getContext()).contains(packageName)) {
                call.reject("Choose a currently installed visible app.", "INVALID_PACKAGE");
                return;
            }
            getContext().getPackageManager().getApplicationInfo(packageName, 0);
        } catch (PackageManager.NameNotFoundException | SecurityException error) {
            call.reject("This app is no longer accessible.", "INVALID_PACKAGE");
            return;
        }
        // Android alone can revoke another app's permissions, with the user's action.
        openSettings(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", packageName, null)), null);
    }

    private void openSettings(PluginCall call, Intent intent, Intent fallback) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(intent);
                call.resolve();
            } catch (ActivityNotFoundException | SecurityException error) {
                if (fallback != null) {
                    try {
                        getActivity().startActivity(fallback);
                        call.resolve();
                        return;
                    } catch (ActivityNotFoundException | SecurityException ignored) {
                        // Some device vendors do not expose a usage-access Settings screen.
                    }
                }
                call.reject("Android Settings could not be opened on this device.", "SETTINGS_UNAVAILABLE");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    private static final class AppGroup {
        final int uid;
        final List<String> packages = new ArrayList<>();
        // Shared-UID packages often share one label; show each label once in the group name.
        final Set<String> labels = new LinkedHashSet<>();
        final Map<String, JSObject> permissions = new TreeMap<>();
        final Set<String> special = new LinkedHashSet<>();
        JSArray days = new JSArray();

        AppGroup(int uid) {
            this.uid = uid;
        }

        String name() {
            return TextUtils.join(" / ", labels);
        }

        JSObject toJson() {
            JSObject result = new JSObject();
            result.put("id", "uid:" + uid);
            result.put("name", name());
            result.put("packages", new JSArray(packages));
            result.put("days", days);
            result.put("permissions", new JSArray(new ArrayList<>(permissions.values())));
            result.put("specialAccess", new JSArray(new ArrayList<>(special)));
            return result;
        }
    }
}
