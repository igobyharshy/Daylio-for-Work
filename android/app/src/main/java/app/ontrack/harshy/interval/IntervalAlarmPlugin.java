package app.ontrack.harshy.interval;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.lang.ref.WeakReference;

import app.ontrack.harshy.MainActivity;

/** The web app's handle on the Interval journal alarm (src/lib/ijnative.ts). */
@CapacitorPlugin(name = "IntervalAlarm")
public class IntervalAlarmPlugin extends Plugin {
    private static WeakReference<IntervalAlarmPlugin> current = new WeakReference<>(null);

    @Override public void load() { current = new WeakReference<>(this); }

    static JSObject pendingJson(Context c) {
        JSObject o = new JSObject();
        long slot = IJStore.pendingSlot(c);
        // a check-in older than 6 hours is no longer worth asking about
        if (slot > 0 && System.currentTimeMillis() - slot > 6L * 3600_000L) { IJStore.clearPending(c); slot = 0; }
        if (slot > 0) {
            o.put("slot", slot);
            o.put("style", IJStore.pendingStyle(c));
            o.put("strict", IJStore.pendingStrict(c));
            o.put("ringing", IJStore.pendingRinging(c));
        }
        return o;
    }

    /** tell the open app a check-in is waiting (from the receiver or when the activity is opened for it) */
    public static void emitPending(Context c) {
        IntervalAlarmPlugin p = current.get();
        if (p != null && IJStore.pendingSlot(c) > 0) p.notifyListeners("checkin", pendingJson(c), true);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        Context c = getContext();
        StringBuilder slots = new StringBuilder(), days = new StringBuilder();
        try {
            JSArray s = call.getArray("slots", new JSArray());
            for (int i = 0; i < s.length(); i++) { if (i > 0) slots.append(','); slots.append(s.getInt(i)); }
            JSArray d = call.getArray("days", new JSArray());
            for (int i = 0; i < d.length(); i++) { if (i > 0) days.append(','); days.append(d.getInt(i)); }
        } catch (JSONException e) { call.reject("bad slots"); return; }
        IJStore.prefs(c).edit()
            .putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)))
            .putString("style", call.getString("style", "notify"))
            .putBoolean("strict", Boolean.TRUE.equals(call.getBoolean("strict", false)))
            .putBoolean("sound", Boolean.TRUE.equals(call.getBoolean("sound", true)))
            .putBoolean("vibrate", Boolean.TRUE.equals(call.getBoolean("vibrate", true)))
            .putString("headline", call.getString("headline", "Time to check in"))
            .putString("slots", slots.toString())
            .putString("days", days.toString())
            .apply();
        long next = IJScheduler.reschedule(c);
        JSObject r = new JSObject();
        if (next > 0) r.put("next", next);
        call.resolve(r);
    }

    @PluginMethod public void getPending(PluginCall call) { call.resolve(pendingJson(getContext())); }

    @PluginMethod
    public void stopRinging(PluginCall call) {
        IJStore.setRinging(getContext(), false);
        IJAlarmService.send(getContext(), IJAlarmService.ACTION_STOP_SOUND);
        call.resolve();
    }

    @PluginMethod
    public void ring(PluginCall call) {
        IJStore.setRinging(getContext(), true);
        IJAlarmService.send(getContext(), IJAlarmService.ACTION_RING_AGAIN);
        call.resolve();
    }

    @PluginMethod
    public void complete(PluginCall call) {
        Context c = getContext();
        IJStore.clearPending(c);
        IJAlarmService.send(c, IJAlarmService.ACTION_FINISH);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) { nm.cancel(IJReceiver.NOTIF_ID); nm.cancel(IJReceiver.SNOOZE_ID); }
        if (getActivity() instanceof MainActivity) getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).releaseCheckinLock());
        call.resolve();
    }

    @PluginMethod
    public void later(PluginCall call) {
        Context c = getContext();
        long slot = IJStore.pendingSlot(c);
        // snooze: 5, 10 or 15 minutes (never longer). A snoozed strict check-in comes back strict.
        int min = Math.max(1, Math.min(15, call.getInt("minutes", 10)));
        boolean strict = Boolean.TRUE.equals(call.getBoolean("strict", false));
        String style = IJStore.pendingStyle(c);
        IJStore.clearPending(c);
        IJAlarmService.send(c, IJAlarmService.ACTION_FINISH);
        if (getActivity() instanceof MainActivity) getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).releaseCheckinLock());
        long at = System.currentTimeMillis() + min * 60_000L, s = slot > 0 ? slot : System.currentTimeMillis();
        IJScheduler.once(c, at, IJScheduler.RC_LATER, s, style, strict);
        IJReceiver.notifySnooze(c, s, at, style, strict);
        JSObject r = new JSObject(); r.put("at", at);
        call.resolve(r);
    }

    /** write a snoozed check-in now: drop the pending re-ring and its countdown notification */
    @PluginMethod
    public void cancelSnooze(PluginCall call) {
        IJScheduler.cancel(getContext(), IJScheduler.RC_LATER);
        IJReceiver.cancelSnooze(getContext());
        call.resolve();
    }

    /** keep the screen on (Focus mode) */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (getActivity() instanceof MainActivity) getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).setKeepAwake(on));
        call.resolve();
    }

    /** remember light/dark so the next cold start opens in it (no white flash) */
    @PluginMethod
    public void theme(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        String bg = call.getString("bg", dark ? "#141218" : "#fef7ff");
        getContext().getSharedPreferences("ontrack_ui", Context.MODE_PRIVATE).edit().putBoolean("dark", dark).putString("bg", bg).apply();
        if (getActivity() instanceof MainActivity) getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).applyStartColors());
        call.resolve();
    }

    @PluginMethod
    public void testNow(PluginCall call) {
        int sec = call.getInt("seconds", 5);
        long at = System.currentTimeMillis() + sec * 1000L;
        IJScheduler.once(getContext(), at, IJScheduler.RC_TEST, at, call.getString("style", "alarm"), Boolean.TRUE.equals(call.getBoolean("strict", false)));
        call.resolve();
    }

    @PluginMethod
    public void permissions(PluginCall call) {
        Context c = getContext();
        JSObject o = new JSObject();
        o.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        o.put("exactAlarm", Build.VERSION.SDK_INT < 31 || (am != null && am.canScheduleExactAlarms()));
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        o.put("fullScreen", Build.VERSION.SDK_INT < 34 || (nm != null && nm.canUseFullScreenIntent()));
        o.put("overlay", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("battery", Build.VERSION.SDK_INT < 23 || (pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName())));
        call.resolve(o);
    }

    @PluginMethod
    public void openPermission(PluginCall call) {
        Context c = getContext();
        String kind = call.getString("kind", "");
        Uri pkg = Uri.parse("package:" + c.getPackageName());
        Intent i;
        switch (kind == null ? "" : kind) {
            case "exactAlarm": i = Build.VERSION.SDK_INT >= 31 ? new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg) : appDetails(pkg); break;
            case "fullScreen": i = Build.VERSION.SDK_INT >= 34 ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg) : appDetails(pkg); break;
            case "overlay": i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg); break;
            case "battery": i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg); break;
            case "notifications":
                i = Build.VERSION.SDK_INT >= 26 ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName()) : appDetails(pkg);
                break;
            default: i = appDetails(pkg);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { c.startActivity(i); } catch (Exception e) { try { c.startActivity(appDetails(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { } }
        call.resolve();
    }

    private static Intent appDetails(Uri pkg) { return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg); }
}
