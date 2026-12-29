package ke.charles.xbigbrother;

import android.Manifest;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.view.accessibility.AccessibilityManager;
import androidx.core.app.NotificationManagerCompat;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Special access that is currently enabled. A kind Android does not report is unavailable, never "off". */
final class SpecialAccess {
    static final String ACCESSIBILITY = "accessibility";
    static final String USAGE_ACCESS = "usage-access";
    static final String OVERLAY = "overlay";
    static final String NOTIFICATION_ACCESS = "notification-access";
    static final String DEVICE_ADMIN = "device-admin";

    final Set<String> unavailable = new LinkedHashSet<>();
    private final Context context;
    private final Set<String> accessibility = new HashSet<>();
    private final Set<String> listeners = new HashSet<>();
    private final Set<String> admins = new HashSet<>();

    SpecialAccess(Context context) {
        this.context = context;
        read(ACCESSIBILITY, () -> {
            AccessibilityManager manager = require(context.getSystemService(AccessibilityManager.class));
            for (AccessibilityServiceInfo info
                : manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
                accessibility.add(info.getResolveInfo().serviceInfo.packageName);
            }
        });
        read(NOTIFICATION_ACCESS, () -> listeners.addAll(NotificationManagerCompat.getEnabledListenerPackages(context)));
        read(DEVICE_ADMIN, () -> {
            List<ComponentName> active = require(context.getSystemService(DevicePolicyManager.class)).getActiveAdmins();
            // Null means no active administrator.
            if (active != null) {
                for (ComponentName admin : active) {
                    admins.add(admin.getPackageName());
                }
            }
        });
    }

    /** Enabled special access for one package read with GET_PERMISSIONS. */
    Set<String> of(PackageInfo info) {
        Set<String> result = new LinkedHashSet<>();
        if (accessibility.contains(info.packageName)) {
            result.add(ACCESSIBILITY);
        }
        read(USAGE_ACCESS, () -> {
            if (appOpAllowed(info, Manifest.permission.PACKAGE_USAGE_STATS, AppOpsManager.OPSTR_GET_USAGE_STATS)) {
                result.add(USAGE_ACCESS);
            }
        });
        read(OVERLAY, () -> {
            if (appOpAllowed(info, Manifest.permission.SYSTEM_ALERT_WINDOW, AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW)) {
                result.add(OVERLAY);
            }
        });
        if (listeners.contains(info.packageName)) {
            result.add(NOTIFICATION_ACCESS);
        }
        if (admins.contains(info.packageName)) {
            result.add(DEVICE_ADMIN);
        }
        return result;
    }

    @SuppressWarnings("deprecation")
    private boolean appOpAllowed(PackageInfo info, String permission, String op) {
        if (info.applicationInfo == null || info.requestedPermissions == null
            || !Arrays.asList(info.requestedPermissions).contains(permission)) {
            return false;
        }
        int mode = require(context.getSystemService(AppOpsManager.class))
            .checkOpNoThrow(op, info.applicationInfo.uid, info.packageName);
        // The default mode defers to the permission, which Android grants to some preinstalled apps.
        return mode == AppOpsManager.MODE_ALLOWED || (mode == AppOpsManager.MODE_DEFAULT
            && context.getPackageManager().checkPermission(permission, info.packageName) == PackageManager.PERMISSION_GRANTED);
    }

    private void read(String kind, Runnable reader) {
        try {
            reader.run();
        } catch (RuntimeException error) {
            unavailable.add(kind);
        }
    }

    private static <T> T require(T service) {
        if (service == null) {
            throw new IllegalStateException("Android service unavailable");
        }
        return service;
    }

    /** The Settings screen that lists this kind of access, or null for an unknown kind. */
    static Intent settings(String kind) {
        if (kind == null) {
            return null;
        }
        switch (kind) {
            case ACCESSIBILITY: return new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            case USAGE_ACCESS: return new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            case OVERLAY: return new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
            case NOTIFICATION_ACCESS: return new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            // Android has no public screen for device admins; they are listed under Security.
            case DEVICE_ADMIN: return new Intent(Settings.ACTION_SECURITY_SETTINGS);
            default: return null;
        }
    }
}
