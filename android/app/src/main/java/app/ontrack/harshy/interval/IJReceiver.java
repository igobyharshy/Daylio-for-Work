package app.ontrack.harshy.interval;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import app.ontrack.harshy.MainActivity;

/** A check-in time arrived (or the phone restarted, the clock changed, the app updated: set the next one again). */
public class IJReceiver extends BroadcastReceiver {
    static final String CH_NOTIFY = "ij_checkin";
    static final int NOTIF_ID = 4720;

    @Override
    public void onReceive(Context c, Intent intent) {
        String action = intent.getAction();
        if (!IJScheduler.ACTION_FIRE.equals(action)) { IJScheduler.reschedule(c); return; }
        long slot = intent.getLongExtra("slot", System.currentTimeMillis());
        boolean test = intent.hasExtra("style");
        String style = test ? intent.getStringExtra("style") : IJStore.style(c);
        boolean strict = test ? intent.getBooleanExtra("strict", false) : IJStore.strict(c);
        if (!test) IJScheduler.reschedule(c);
        if (!test && !IJStore.enabled(c)) return;

        cancelSnooze(c);
        boolean alarm = "alarm".equals(style);
        IJStore.setPending(c, slot, alarm ? "alarm" : "notify", alarm && strict, alarm);
        IntervalAlarmPlugin.emitPending(c);
        if (alarm) {
            Intent s = new Intent(c, IJAlarmService.class).setAction(IJAlarmService.ACTION_RING).putExtra("slot", slot);
            try {
                ContextCompat.startForegroundService(c, s);
            } catch (Exception e) {
                // Android refused the ringing service (e.g. exact alarms not allowed): never fail silently,
                // fall back to a loud, full-screen alarm notification
                notifyLoud(c, slot);
            }
        } else {
            notifyCheckin(c, slot);
        }
    }

    // ---- snooze: a quiet notification counting down to the next ring; tap it to journal now ----
    static final String CH_SNOOZE = "ij_snooze";
    public static final int SNOOZE_ID = 4723;
    public static final String EXTRA_NOW = "ij_now";

    public static void notifySnooze(Context c, long slot, long at, String style, boolean strict) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH_SNOOZE) == null) {
            NotificationChannel ch = new NotificationChannel(CH_SNOOZE, "Alarm Journaling snooze", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Counts down a snoozed check-in. Tap it to write now.");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent now = new Intent(c, MainActivity.class)
            .putExtra(MainActivity.EXTRA_SLOT, slot).putExtra(EXTRA_NOW, true)
            .putExtra("style", style).putExtra("strict", strict)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent open = PendingIntent.getActivity(c, SNOOZE_ID, now, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_SNOOZE)
            .setSmallIcon(c.getApplicationInfo().icon)
            .setContentTitle("Check-in snoozed")
            .setContentText("Free sooner? Tap to write it now.")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setWhen(at)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setTimeoutAfter(Math.max(1000L, at - System.currentTimeMillis() + 2000L))
            .setContentIntent(open)
            .addAction(0, "Write now", open);
        try { nm.notify(SNOOZE_ID, b.build()); } catch (SecurityException ignored) { }
    }

    public static void cancelSnooze(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(SNOOZE_ID);
    }

    static final String CH_LOUD = "ij_alarm_loud";
    static void notifyLoud(Context c, long slot) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        android.net.Uri sound = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH_LOUD) == null) {
            NotificationChannel ch = new NotificationChannel(CH_LOUD, "Alarm Journaling (backup)", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Rings if the alarm can't start normally");
            ch.setSound(sound, new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ALARM).build());
            ch.enableVibration(true);
            ch.setBypassDnd(true);
            nm.createNotificationChannel(ch);
        }
        PendingIntent open = PendingIntent.getActivity(c, (int) (slot / 1000 % 100000), openApp(c, slot), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_LOUD)
            .setSmallIcon(c.getApplicationInfo().icon)
            .setContentTitle(IJStore.headline(c))
            .setContentText("Time to check in. Tap to write it down.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setSound(sound)
            .setOngoing(true)
            .setAutoCancel(true)
            .setFullScreenIntent(open, true)
            .setContentIntent(open);
        try { nm.notify(NOTIF_ID, b.build()); } catch (SecurityException ignored) { }
        try { c.startActivity(openApp(c, slot)); } catch (Exception ignored) { }
    }

    static Intent openApp(Context c, long slot) {
        return new Intent(c, MainActivity.class)
            .putExtra(MainActivity.EXTRA_SLOT, slot)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
    }

    static void notifyCheckin(Context c, long slot) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH_NOTIFY) == null) {
            NotificationChannel ch = new NotificationChannel(CH_NOTIFY, "Alarm Journaling", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Check-ins: what did you do this hour?");
            nm.createNotificationChannel(ch);
        }
        PendingIntent open = PendingIntent.getActivity(c, (int) (slot / 1000 % 100000), openApp(c, slot), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_NOTIFY)
            .setSmallIcon(c.getApplicationInfo().icon)
            .setContentTitle(IJStore.headline(c))
            .setContentText("What did you do this hour? Tap to write it down.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(open);
        try { nm.notify(NOTIF_ID, b.build()); } catch (SecurityException ignored) { }
    }
}
