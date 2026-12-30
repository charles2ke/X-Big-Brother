package ke.charles.xbigbrother;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class TrafficMonitorPluginTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final TrafficMonitorPlugin plugin = new TrafficMonitorPlugin() {
        @Override
        public Context getContext() {
            return context;
        }
    };

    @After
    public void tearDown() {
        plugin.handleOnDestroy();
    }

    @Test
    public void snapshotIncludesRealLabelsAndPermissionsEvenWithoutUsageAccess() throws Exception {
        JSObject options = new JSObject();
        options.put("days", 7);
        ResultCall call = new ResultCall("getSnapshot", options);
        plugin.getSnapshot(call);
        assertTrue("Snapshot did not finish", call.finished.await(90, TimeUnit.SECONDS));
        assertNull(call.error);
        assertNotNull(call.result);
        assertTrue(call.result.getString("generatedAt").endsWith("Z"));
        assertTrue(call.result.getJSONArray("warnings").length() > 0);
        JSONArray unavailable = call.result.getJSONArray("unavailableNetworks");
        Set<String> unavailableNames = new HashSet<>();
        for (int i = 0; i < unavailable.length(); i++) {
            String network = unavailable.getString(i);
            assertTrue(network.equals("wifi") || network.equals("mobile"));
            assertTrue(unavailableNames.add(network));
        }
        if (!call.result.getBoolean("accessGranted")) {
            assertEquals(2, unavailableNames.size());
        }
        assertTrue(call.result.getBoolean("backgroundAvailable"));
        assertNotNull(call.result.getJSONArray("unavailableSpecialAccess"));
        JSONArray apps = call.result.getJSONArray("apps");
        Set<String> ids = new HashSet<>();
        boolean foundSelf = false;
        String ownLabel = context.getPackageManager().getApplicationLabel(context.getApplicationInfo()).toString();
        for (int i = 0; i < apps.length(); i++) {
            JSONObject app = apps.getJSONObject(i);
            assertTrue("Shared UIDs must appear only once", ids.add(app.getString("id")));
            if (!call.result.getBoolean("accessGranted")) {
                assertEquals(0, app.getJSONArray("days").length());
            }
            JSONArray days = app.getJSONArray("days");
            Set<String> dates = new HashSet<>();
            for (int d = 0; d < days.length(); d++) {
                JSONObject day = days.getJSONObject(d);
                assertTrue("Each day appears once per app", dates.add(day.getString("date")));
                assertTrue("Days without traffic are omitted", day.getLong("wifi") + day.getLong("mobile") > 0);
                for (String network : new String[] {"wifi", "mobile"}) {
                    long total = day.getLong(network);
                    long sent = day.getLong(network + "Sent");
                    long background = day.getLong(network + "Background");
                    long backgroundSent = day.getLong(network + "BackgroundSent");
                    assertTrue("Sent bytes must be part of the total", sent >= 0 && sent <= total);
                    assertTrue("Background bytes must be part of the total", background >= 0 && background <= total);
                    assertTrue("Background sent bytes must be part of both",
                        backgroundSent >= 0 && backgroundSent <= sent && backgroundSent <= background);
                    assertTrue("Background received bytes must be part of those received",
                        background - backgroundSent <= total - sent);
                }
            }
            JSONArray special = app.getJSONArray("specialAccess");
            for (int s = 0; s < special.length(); s++) {
                assertNotNull("Special access must have a Settings screen", SpecialAccess.settings(special.getString(s)));
            }
            JSONArray packages = app.getJSONArray("packages");
            for (int p = 0; p < packages.length(); p++) {
                if (context.getPackageName().equals(packages.getString(p))) {
                    foundSelf = true;
                    assertTrue(app.getString("name").contains(ownLabel));
                    JSONArray permissions = app.getJSONArray("permissions");
                    boolean foundUsagePermission = false;
                    for (int j = 0; j < permissions.length(); j++) {
                        JSONObject permission = permissions.getJSONObject(j);
                        if ("android.permission.PACKAGE_USAGE_STATS".equals(permission.getString("id"))) {
                            foundUsagePermission = true;
                            assertFalse(permission.getString("label").isEmpty());
                        }
                    }
                    assertTrue(foundUsagePermission);
                }
            }
        }
        assertTrue("Launcher inventory must contain this installed app", foundSelf);
    }

    @Test
    public void rejectsInvalidWindowAndUntrustedPackageName() throws Exception {
        JSObject options = new JSObject();
        options.put("days", 365);
        ResultCall windowCall = new ResultCall("getSnapshot", options);
        plugin.getSnapshot(windowCall);
        assertEquals("INVALID_DAYS", windowCall.error);

        options = new JSObject();
        options.put("packageName", "package:com.android.settings/../../");
        ResultCall packageCall = new ResultCall("openAppSettings", options);
        plugin.openAppSettings(packageCall);
        assertEquals("INVALID_PACKAGE", packageCall.error);
    }

    @Test
    public void rejectsInvalidUsagePeriodsReportsAndRules() {
        ResultCall usage = new ResultCall("getUsage", data("start", 0L, "end", 200 * TrafficData.DAY_MILLIS));
        plugin.getUsage(usage);
        assertEquals("INVALID_RANGE", usage.error);

        ResultCall report = new ResultCall("shareReport",
            data("filename", "../report.csv", "mimeType", "text/csv", "content", "x"));
        plugin.shareReport(report);
        assertEquals("INVALID_REPORT", report.error);

        JSObject own = new JSObject();
        own.put(context.getPackageName(), new JSONArray().put("wifi"));
        ResultCall rules = new ResultCall("setBlocking", data("enabled", true, "rules", own));
        plugin.setBlocking(rules);
        assertEquals("INVALID_RULES", rules.error);

        ResultCall access = new ResultCall("openSpecialAccessSettings", data("access", "unknown"));
        plugin.openSpecialAccessSettings(access);
        assertEquals("INVALID_ACCESS", access.error);
    }

    @Test
    public void usageForAPeriodMatchesTheAccessState() throws Exception {
        long now = System.currentTimeMillis();
        ResultCall call = new ResultCall("getUsage", data("start", now - TrafficData.DAY_MILLIS, "end", now));
        plugin.getUsage(call);
        assertTrue(call.finished.await(90, TimeUnit.SECONDS));
        assertNull(call.error);
        if (!call.result.getBoolean("accessGranted")) {
            assertEquals(2, call.result.getJSONArray("unavailableNetworks").length());
            assertEquals(0, call.result.getJSONArray("apps").length());
        }
    }

    @Test
    public void blockingStaysOffUntilTurnedOnAndLocalDataCanBeWiped() throws Exception {
        ResultCall clear = new ResultCall("clearLocalData", new JSObject());
        plugin.clearLocalData(clear);
        assertTrue(clear.finished.await(10, TimeUnit.SECONDS));
        assertNull(clear.error);

        JSObject rule = new JSObject();
        rule.put("com.example.app", new JSONArray().put("roaming"));
        ResultCall save = new ResultCall("setBlocking", data("enabled", false, "rules", rule));
        plugin.setBlocking(save);
        assertTrue(save.finished.await(10, TimeUnit.SECONDS));
        assertFalse(save.result.getBoolean("enabled"));
        assertEquals("roaming", save.result.getJSONObject("rules").getJSONArray("com.example.app").getString(0));

        clear = new ResultCall("clearLocalData", new JSObject());
        plugin.clearLocalData(clear);
        assertTrue(clear.finished.await(10, TimeUnit.SECONDS));
        ResultCall read = new ResultCall("getBlocking", new JSObject());
        plugin.getBlocking(read);
        assertTrue(read.finished.await(10, TimeUnit.SECONDS));
        assertFalse(read.result.getBoolean("enabled"));
        assertEquals(0, read.result.getJSONObject("rules").length());
        assertTrue(read.result.isNull("stopped"));
    }

    private static JSObject data(Object... entries) {
        JSObject result = new JSObject();
        for (int i = 0; i < entries.length; i += 2) {
            result.put((String) entries[i], entries[i + 1]);
        }
        return result;
    }

    @Test
    public void manifestDoesNotRequestNetworkOrPhonePrivilegesOrAllowBackup() throws Exception {
        PackageInfo info = context.getPackageManager().getPackageInfo(
            context.getPackageName(), PackageManager.GET_PERMISSIONS);
        Set<String> permissions = new HashSet<>();
        if (info.requestedPermissions != null) {
            java.util.Collections.addAll(permissions, info.requestedPermissions);
        }
        assertTrue(permissions.contains("android.permission.PACKAGE_USAGE_STATS"));
        assertFalse(permissions.contains("android.permission.INTERNET"));
        assertFalse(permissions.contains("android.permission.READ_PHONE_STATE"));
        assertFalse(permissions.contains("android.permission.QUERY_ALL_PACKAGES"));
        assertEquals(0, context.getApplicationInfo().flags & ApplicationInfo.FLAG_ALLOW_BACKUP);
        assertEquals(0, context.getApplicationInfo().flags & ApplicationInfo.FLAG_USES_CLEARTEXT_TRAFFIC);
    }

    private static final class ResultCall extends PluginCall {
        final CountDownLatch finished = new CountDownLatch(1);
        JSObject result;
        String error;

        ResultCall(String method, JSObject data) {
            super(null, "TrafficMonitor", "test", method, data);
        }

        @Override
        public void resolve(JSObject value) {
            result = value;
            finished.countDown();
        }

        @Override
        public void resolve() {
            finished.countDown();
        }

        @Override
        public void reject(String message, String code) {
            error = code;
            finished.countDown();
        }

        @Override
        public void reject(String message, String code, Exception exception) {
            reject(message, code);
        }
    }
}
