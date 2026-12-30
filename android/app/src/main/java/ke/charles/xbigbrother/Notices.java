package ke.charles.xbigbrother;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** Local notifications. Each kind has its own channel, so it can be silenced in Android Settings. */
final class Notices {
    static final int PLAN = 1;
    static final int BLOCKING = 2;
    static final int BLOCKING_STOPPED = 3;

    private Notices() {}

    static Notification build(Context context, int kind, String title, String text) {
        String channel = kind == PLAN ? "plan" : kind == BLOCKING ? "blocking" : "blocking-stopped";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(new NotificationChannel(channel,
                    kind == PLAN ? "Data plan alerts" : kind == BLOCKING ? "Blocking status" : "Blocking stopped",
                    kind == BLOCKING ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_DEFAULT));
            }
        }
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(openApp(context))
            .setOngoing(kind == BLOCKING)
            .setAutoCancel(kind != BLOCKING)
            .setOnlyAlertOnce(kind == BLOCKING)
            .build();
    }

    /** Returns false when the user has notifications turned off, so nothing was shown. */
    static boolean show(Context context, int kind, String title, String text) {
        if (!enabled(context)) {
            return false;
        }
        context.getSystemService(NotificationManager.class).notify(kind, build(context, kind, title, text));
        return true;
    }

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.areNotificationsEnabled();
    }

    static void cancel(Context context, int kind) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.cancel(kind);
        }
    }

    static PendingIntent openApp(Context context) {
        return PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
    }
}
