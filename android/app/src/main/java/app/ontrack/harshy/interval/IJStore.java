package app.ontrack.harshy.interval;

import android.content.Context;
import android.content.SharedPreferences;

/** Interval journal settings and the check-in that is waiting, kept on the phone so alarms work with the app closed. */
public final class IJStore {
    private static final String PREFS = "ontrack_interval_journal";
    private IJStore() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    // ----- configuration (written by configure() from the web app) -----
    public static boolean enabled(Context c) { return prefs(c).getBoolean("enabled", false); }
    public static String style(Context c) { return prefs(c).getString("style", "notify"); }
    public static boolean strict(Context c) { return prefs(c).getBoolean("strict", false); }
    public static boolean sound(Context c) { return prefs(c).getBoolean("sound", true); }
    public static boolean vibrate(Context c) { return prefs(c).getBoolean("vibrate", true); }
    public static String headline(Context c) { return prefs(c).getString("headline", "Time to check in"); }
    /** minutes after midnight */
    public static int[] slots(Context c) { return csv(prefs(c).getString("slots", "")); }
    /** 0 = Monday … 6 = Sunday */
    public static int[] days(Context c) { return csv(prefs(c).getString("days", "0,1,2,3,4,5,6")); }

    static int[] csv(String s) {
        if (s == null || s.trim().isEmpty()) return new int[0];
        String[] parts = s.split(",");
        int[] out = new int[parts.length];
        int n = 0;
        for (String p : parts) { try { out[n++] = Integer.parseInt(p.trim()); } catch (NumberFormatException ignored) { } }
        int[] r = new int[n];
        System.arraycopy(out, 0, r, 0, n);
        return r;
    }

    // ----- the check-in waiting to be answered -----
    public static long pendingSlot(Context c) { return prefs(c).getLong("p_slot", 0); }
    public static String pendingStyle(Context c) { return prefs(c).getString("p_style", "notify"); }
    public static boolean pendingStrict(Context c) { return prefs(c).getBoolean("p_strict", false); }
    public static boolean pendingRinging(Context c) { return prefs(c).getBoolean("p_ringing", false); }

    public static void setPending(Context c, long slot, String style, boolean strict, boolean ringing) {
        prefs(c).edit().putLong("p_slot", slot).putString("p_style", style).putBoolean("p_strict", strict).putBoolean("p_ringing", ringing).apply();
    }
    public static void setRinging(Context c, boolean ringing) { prefs(c).edit().putBoolean("p_ringing", ringing).apply(); }
    public static void clearPending(Context c) { prefs(c).edit().remove("p_slot").remove("p_style").remove("p_strict").remove("p_ringing").apply(); }

    /** a strict check-in is waiting: leaving the app brings it back */
    public static boolean locked(Context c) {
        long s = pendingSlot(c);
        return s > 0 && pendingStrict(c) && "alarm".equals(pendingStyle(c)) && System.currentTimeMillis() - s < 6L * 3600_000L;
    }
}
