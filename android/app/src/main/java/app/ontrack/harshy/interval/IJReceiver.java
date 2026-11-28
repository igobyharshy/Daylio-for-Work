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

        boolean alarm = "alarm".equals(style);
        IJStore.setPending(c, slot, alarm ? "alarm" : "notify", alarm && strict, alarm);
        IntervalAlarmPlugin.emitPending(c);
        if (alarm) {
            Intent s = new Intent(c, IJAlarmService.class).setAction(IJAlarmService.ACTION_RING).putExtra("slot", slot);
            ContextCompat.startForegroundService(c, s);
        } else {
            notifyCheckin(c, slot);
        }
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
            NotificationChannel ch = new NotificationChannel(CH_NOTIFY, "Interval journal", NotificationManager.IMPORTANCE_HIGH);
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
