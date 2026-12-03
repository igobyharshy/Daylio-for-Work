package app.ontrack.harshy.interval;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;

/** Sets the next check-in alarm. Only one is set at a time; each one sets the next when it fires. */
public final class IJScheduler {
    static final String ACTION_FIRE = "app.ontrack.harshy.interval.FIRE";
    public static final int RC_NEXT = 4710, RC_TEST = 4711, RC_LATER = 4712;
    private IJScheduler() {}

    /** next check-in after now (ms), or 0 if there is none */
    public static long next(Context c, long now) {
        int[] slots = IJStore.slots(c), days = IJStore.days(c);
        if (slots.length == 0 || days.length == 0) return 0;
        Calendar cal = Calendar.getInstance();
        for (int d = 0; d < 8; d++) {
            cal.setTimeInMillis(now);
            cal.add(Calendar.DAY_OF_YEAR, d);
            int mon0 = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Sunday=1 → 6, Monday=2 → 0
            if (!contains(days, mon0)) continue;
            long best = 0;
            for (int m : slots) {
                cal.set(Calendar.HOUR_OF_DAY, m / 60);
                cal.set(Calendar.MINUTE, m % 60);
                cal.set(Calendar.SECOND, 0);
                cal.set(Calendar.MILLISECOND, 0);
                long t = cal.getTimeInMillis();
                if (t > now + 1000 && (best == 0 || t < best)) best = t;
            }
            if (best > 0) return best;
        }
        return 0;
    }

    static boolean contains(int[] a, int v) { for (int x : a) if (x == v) return true; return false; }

    public static long reschedule(Context c) {
        cancel(c, RC_NEXT);
        if (!IJStore.enabled(c)) return 0;
        long t = next(c, System.currentTimeMillis());
        if (t > 0) set(c, t, RC_NEXT, t, null, false);
        return t;
    }

    /** a one-off: "test it now" or "remind me in 10 minutes" */
    public static void once(Context c, long at, int code, long slot, String styleOverride, boolean strictOverride) {
        set(c, at, code, slot, styleOverride, strictOverride);
    }

    static void set(Context c, long at, int code, long slot, String styleOverride, boolean strictOverride) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(c, IJReceiver.class).setAction(ACTION_FIRE).putExtra("slot", slot);
        if (styleOverride != null) { i.putExtra("style", styleOverride); i.putExtra("strict", strictOverride); }
        PendingIntent pi = PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        String style = styleOverride != null ? styleOverride : IJStore.style(c);
        try {
            if (exact && "alarm".equals(style)) {
                // an alarm clock: exact, wakes the phone, allowed to start the ringing service and the screen
                PendingIntent show = PendingIntent.getActivity(c, code, IJReceiver.openApp(c, slot), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), pi);
            } else if (exact) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    public static void cancel(Context c, int code) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(c, IJReceiver.class).setAction(ACTION_FIRE);
        PendingIntent pi = PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pi != null) { am.cancel(pi); pi.cancel(); }
    }
}
