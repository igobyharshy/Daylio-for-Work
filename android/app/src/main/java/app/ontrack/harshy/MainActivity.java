package app.ontrack.harshy;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

import app.ontrack.harshy.interval.IJAlarmService;
import app.ontrack.harshy.interval.IJStore;
import app.ontrack.harshy.interval.IntervalAlarmPlugin;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_SLOT = "ij_slot";

    private boolean keepAwake = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(IntervalAlarmPlugin.class);
        // open in the theme you last used, before the web app has loaded (no white flash in dark mode)
        startColors();
        super.onCreate(savedInstanceState);
        applyStartColors();
        handleCheckin(getIntent());
    }

    private int startBg() {
        android.content.SharedPreferences p = getSharedPreferences("ontrack_ui", MODE_PRIVATE);
        boolean dark = p.contains("dark") ? p.getBoolean("dark", false)
            : (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        try { return android.graphics.Color.parseColor(p.getString("bg", dark ? "#141218" : "#fef7ff")); }
        catch (Exception e) { return dark ? 0xff141218 : 0xfffef7ff; }
    }

    private void startColors() {
        int bg = startBg();
        getWindow().getDecorView().setBackgroundColor(bg);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(bg));
    }

    /** the window and the web view behind the page take the theme's background */
    public void applyStartColors() {
        int bg = startBg();
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(bg));
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(bg);
        boolean dark = getSharedPreferences("ontrack_ui", MODE_PRIVATE).getBoolean("dark", false);
        if (Build.VERSION.SDK_INT >= 23) {
            View d = getWindow().getDecorView();
            int f = d.getSystemUiVisibility();
            d.setSystemUiVisibility(dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR));
        }
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
    }

    /** Focus mode: keep the screen on while it's up */
    public void setKeepAwake(boolean on) {
        keepAwake = on;
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else if (IJStore.pendingSlot(this) == 0) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleCheckin(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (IJStore.pendingSlot(this) > 0) { applyCheckinLock(); IntervalAlarmPlugin.emitPending(this); }
    }

    /** opened for an Interval journal check-in: show over the lock screen and wake the screen */
    private void handleCheckin(Intent intent) {
        if (intent == null || !intent.hasExtra(EXTRA_SLOT)) return;
        if (intent.getBooleanExtra(app.ontrack.harshy.interval.IJReceiver.EXTRA_NOW, false)) {
            // tapped the snooze countdown: no need to wait, write it now (no ringing)
            intent.removeExtra(app.ontrack.harshy.interval.IJReceiver.EXTRA_NOW);
            app.ontrack.harshy.interval.IJScheduler.cancel(this, app.ontrack.harshy.interval.IJScheduler.RC_LATER);
            app.ontrack.harshy.interval.IJReceiver.cancelSnooze(this);
            String style = intent.getStringExtra("style");
            IJStore.setPending(this, intent.getLongExtra(EXTRA_SLOT, System.currentTimeMillis()), "alarm".equals(style) ? "alarm" : "notify", intent.getBooleanExtra("strict", false), false);
        }
        if (IJStore.pendingSlot(this) == 0) {
            // opened from an old notification after it was answered elsewhere: nothing to do
            return;
        }
        applyCheckinLock();
        IntervalAlarmPlugin.emitPending(this);
    }

    private void applyCheckinLock() {
        if (!"alarm".equals(IJStore.pendingStyle(this))) return;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (IJStore.locked(this)) immersive(true);
    }

    /** the check-in was answered: back to a normal app */
    public void releaseCheckinLock() {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(false);
            setTurnScreenOn(false);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        if (!keepAwake) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive(false);
    }

    @SuppressWarnings("deprecation")
    private void immersive(boolean on) {
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(on
            ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            : View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && IJStore.locked(this)) immersive(true);
    }

    /** Home or the app switcher while a strict check-in waits: it rings again and comes straight back */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (IJStore.locked(this)) IJAlarmService_left(this);
    }

    @Override
    public void onStop() {
        super.onStop();
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        boolean screenOff = km != null && km.isKeyguardLocked();
        // screen turned off: it shows again over the lock screen when it wakes; anything else counts as leaving
        if (!isChangingConfigurations() && !screenOff && IJStore.locked(this)) IJAlarmService_left(this);
    }

    private static void IJAlarmService_left(Context c) {
        Intent i = new Intent(c, IJAlarmService.class).setAction("left");
        try { androidx.core.content.ContextCompat.startForegroundService(c, i); } catch (Exception ignored) { }
    }
}
