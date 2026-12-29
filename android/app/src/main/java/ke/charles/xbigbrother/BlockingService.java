package ke.charles.xbigbrother;

import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.VpnService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.IOException;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;

/**
 * Blocks chosen apps by routing only them into a local VPN interface that is never read, so their
 * packets are discarded unseen. Every other app keeps its normal connection. Nothing leaves the device.
 *
 * <p>If Android refuses or takes back the VPN, blocking is turned off and the reason is stored: it
 * fails open and never claims to block. All state here is used on the main thread.
 */
public class BlockingService extends VpnService {
    private static final long START_TIMEOUT_MILLIS = 5_000L;
    private static final long NETWORK_WAIT_MILLIS = 1_000L;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** Set only while the service runs, and cleared before it is destroyed. */
    @SuppressLint("StaticFieldLeak")
    private static BlockingService running;
    private static Runnable settled;

    private ParcelFileDescriptor tunnel;
    /** Packages in the tunnel with the UIDs it was built for; Android does not update them later. */
    private Map<String, Integer> routed = Collections.emptyMap();
    /** Last default network Android reported, or null before the first report. */
    private NetworkCapabilities network;
    private String status;
    private ConnectivityManager.NetworkCallback networkCallback;
    private BroadcastReceiver installReceiver;

    /**
     * Applies the stored state, then runs the callback on the main thread. Call it while the app is
     * in the foreground. If the service does not answer in time, blocking is stored as failed.
     */
    static void sync(Context context, Runnable done) {
        MAIN.post(() -> {
            Runnable previous = settled;
            settled = previous == null ? done : () -> { previous.run(); done.run(); };
            Runnable current = settled;
            BlockingStore store = new BlockingStore(context);
            if (running != null) {
                running.apply();
                settleWhenReady();
                return;
            }
            if (!store.enabled()) {
                settle();
                return;
            }
            try {
                context.startService(new Intent(context, BlockingService.class));
            } catch (RuntimeException error) {
                store.setState(false, BlockingStore.FAILED);
                settle();
                return;
            }
            MAIN.postDelayed(() -> {
                if (settled == current) {
                    if (store.enabled()) {
                        store.setState(false, BlockingStore.FAILED);
                    }
                    settle();
                }
            }, START_TIMEOUT_MILLIS);
        });
    }

    private static void settle() {
        Runnable done = settled;
        settled = null;
        if (done != null) {
            done.run();
        }
    }

    /** Waits for the first network report, so a refused VPN is not reported as on. Offline there is none. */
    private static void settleWhenReady() {
        if (running == null || running.network != null) {
            settle();
            return;
        }
        Runnable current = settled;
        MAIN.postDelayed(() -> {
            if (settled == current) {
                settle();
            }
        }, NETWORK_WAIT_MILLIS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        apply();
        settleWhenReady();
        return new BlockingStore(this).enabled() ? START_STICKY : START_NOT_STICKY;
    }

    private void apply() {
        running = this;
        if (new BlockingStore(this).enabled()) {
            try {
                if (status == null) {
                    foreground("Waiting for a network.");
                }
                watchNetwork();
                watchInstalls();
                update();
            } catch (RuntimeException error) {
                fail(BlockingStore.FAILED);
            }
        } else {
            shutDown();
        }
    }

    private void foreground(String text) {
        if (text.equals(status)) {
            return;
        }
        status = text;
        ServiceCompat.startForeground(this, Notices.BLOCKING, Notices.build(this, Notices.BLOCKING, "App blocking is on", text),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
    }

    private void watchNetwork() {
        if (networkCallback != null) {
            return;
        }
        // This app is never inside its own VPN, so its default network is the real one.
        ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network reported, NetworkCapabilities capabilities) {
                MAIN.post(() -> {
                    if (networkCallback == this) {
                        network = capabilities;
                        update();
                        settle();
                    }
                });
            }
            // When the network is lost, the last rules stay active until the next one is known.
        };
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(callback);
        networkCallback = callback;
    }

    /** A reinstalled app has a new UID, which the current tunnel does not cover. */
    private void watchInstalls() {
        if (installReceiver != null) {
            return;
        }
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (installReceiver == this) {
                    update();
                }
            }
        };
        IntentFilter filter = new IntentFilter(Intent.ACTION_PACKAGE_ADDED);
        filter.addDataScheme("package");
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        installReceiver = receiver;
    }

    private void update() {
        BlockingStore store = new BlockingStore(this);
        if (!store.enabled()) {
            shutDown();
            return;
        }
        // Do not ask for the active network instead: Android can hide it from apps without INTERNET.
        if (network == null) {
            return;
        }
        try {
            boolean mobile = network.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
            Map<String, Integer> next = installed(BlockRules.blocked(store.rules(),
                network.hasTransport(NetworkCapabilities.TRANSPORT_WIFI), mobile, mobile && isRoaming(network)));
            if (!next.equals(routed) && !connect(next)) {
                fail(BlockingStore.REVOKED);
                return;
            }
            foreground(tunnel == null ? "No chosen app is blocked on the current network."
                : "Chosen apps are offline on the current network. Tap to change.");
        } catch (RuntimeException error) {
            fail(BlockingStore.FAILED);
        }
    }

    private Map<String, Integer> installed(Iterable<String> packages) {
        Map<String, Integer> uids = new TreeMap<>();
        for (String name : packages) {
            try {
                uids.put(name, getPackageManager().getPackageUid(name, 0));
            } catch (PackageManager.NameNotFoundException ignored) {
                // The app was removed. Its rule applies again if it is reinstalled.
            }
        }
        return uids;
    }

    @SuppressWarnings("deprecation")
    private boolean isRoaming(NetworkCapabilities network) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING);
        }
        android.net.NetworkInfo info = getSystemService(ConnectivityManager.class).getActiveNetworkInfo();
        return info != null && info.isRoaming();
    }

    /** Replaces the tunnel. Returns false when this app no longer holds Android's VPN slot. */
    private boolean connect(Map<String, Integer> packages) {
        if (packages.isEmpty()) {
            // A VPN without an app list would capture every app, so never establish one.
            closeTunnel();
            return true;
        }
        Builder builder = new Builder()
            .setSession("X Big Brother app blocking")
            .setConfigureIntent(Notices.openApp(this))
            .addAddress("10.111.222.1", 32)
            .addAddress("fd6f:7862:6272::1", 128)
            .addRoute("0.0.0.0", 0)
            .addRoute("::", 0)
            // DNS queries of blocked apps must enter the tunnel too; nothing answers here.
            .addDnsServer("10.111.222.2");
        Map<String, Integer> added = new TreeMap<>();
        for (Map.Entry<String, Integer> app : packages.entrySet()) {
            try {
                builder.addAllowedApplication(app.getKey());
                added.put(app.getKey(), app.getValue());
            } catch (PackageManager.NameNotFoundException ignored) {
                // Removed just now.
            }
        }
        if (added.isEmpty()) {
            closeTunnel();
            return true;
        }
        ParcelFileDescriptor next = builder.establish();
        if (next == null) {
            return false;
        }
        ParcelFileDescriptor previous = tunnel;
        tunnel = next;
        routed = added;
        close(previous);
        return true;
    }

    /** Another VPN took the slot, or the user removed the permission. */
    @Override
    public void onRevoke() {
        // Android may call this on a binder thread.
        MAIN.post(() -> fail(BlockingStore.REVOKED));
    }

    private void fail(String reason) {
        BlockingStore store = new BlockingStore(this);
        if (store.enabled()) {
            store.setState(false, reason);
            Notices.show(this, Notices.BLOCKING_STOPPED, "App blocking stopped",
                (BlockingStore.REVOKED.equals(reason) ? "Another VPN took over or the VPN permission was removed."
                    : "Android could not start or keep the local VPN.") + " No app is blocked.");
        }
        shutDown();
    }

    private void shutDown() {
        release();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void release() {
        if (networkCallback != null) {
            getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networkCallback);
            networkCallback = null;
        }
        if (installReceiver != null) {
            unregisterReceiver(installReceiver);
            installReceiver = null;
        }
        network = null;
        closeTunnel();
        status = null;
        if (running == this) {
            running = null;
        }
    }

    private void closeTunnel() {
        close(tunnel);
        tunnel = null;
        routed = Collections.emptyMap();
    }

    private static void close(ParcelFileDescriptor descriptor) {
        if (descriptor != null) {
            try {
                descriptor.close();
            } catch (IOException ignored) {
                // Android removes the interface with the descriptor either way.
            }
        }
    }

    @Override
    public void onDestroy() {
        release();
        super.onDestroy();
    }

    /** Resumes blocking after a restart or app update, only if the user left it on. */
    public static class Restarter extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            BlockingStore store = new BlockingStore(context);
            if (!store.enabled()
                || !(Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action))) {
                return;
            }
            try {
                // A non-null intent means the user has to approve the VPN again.
                if (VpnService.prepare(context) != null) {
                    store.setState(false, BlockingStore.REVOKED);
                    return;
                }
                Intent service = new Intent(context, BlockingService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(service);
                } else {
                    context.startService(service);
                }
            } catch (RuntimeException error) {
                store.setState(false, BlockingStore.FAILED);
            }
        }
    }
}
