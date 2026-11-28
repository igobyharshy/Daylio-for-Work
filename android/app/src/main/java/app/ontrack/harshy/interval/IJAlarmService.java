package app.ontrack.harshy.interval;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;

/**
 * Alarm-style check-in, the way alarm apps do it (studied from Alarmy and Gatekeeper):
 * a foreground service that rings until "I'm here", shows the check-in full-screen (over the lock screen too),
 * and, in strict mode, brings it straight back and rings again whenever you leave it before it's done.
 */
public class IJAlarmService extends Service {
    static final String ACTION_RING = "ring", ACTION_RING_AGAIN = "ring_again", ACTION_STOP_SOUND = "stop_sound", ACTION_LEFT = "left", ACTION_FINISH = "finish";
    static final String CH_ALARM = "ij_alarm";
    static final int NOTIF_ID = 4721;

    private MediaPlayer player;
    private Vibrator vibrator;
    private PowerManager.WakeLock wake;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null && intent.getAction() != null ? intent.getAction() : ACTION_RING;
        long slot = intent != null ? intent.getLongExtra("slot", IJStore.pendingSlot(this)) : IJStore.pendingSlot(this);
        startInForeground(slot);
        switch (a) {
            case ACTION_STOP_SOUND:
                silence();
                IJStore.setRinging(this, false);
                break;
            case ACTION_LEFT:
                // strict: you left before it was done. Bring it straight back, quietly
                // (it only rings again after you stop writing three times, see the web check-in).
                if (IJStore.locked(this)) showCheckin(slot, 350);
                break;
            case ACTION_RING_AGAIN:
                IJStore.setRinging(this, true);
                ring();
                break;
            case ACTION_FINISH:
                silence();
                stopForegroundCompat();
                stopSelf();
                return START_NOT_STICKY;
            default:
                ring();
                showCheckin(slot, 0);
        }
        return START_STICKY;
    }

    private void startInForeground(long slot) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CH_ALARM) == null) {
            NotificationChannel ch = new NotificationChannel(CH_ALARM, "Interval journal alarm", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Rings at check-in times when the alarm style is on");
            ch.setSound(null, null); // the service plays the sound itself
            ch.setBypassDnd(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        PendingIntent full = PendingIntent.getActivity(this, 4722, IJReceiver.openApp(this, slot), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CH_ALARM)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(IJStore.headline(this))
            .setContentText("Write what you did this hour.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIF_ID, n);
        } catch (Exception e) {
            // Android refused the foreground service: at least show the notification
            if (nm != null) try { nm.notify(NOTIF_ID, n); } catch (SecurityException ignored) { }
        }
    }

    /** open the check-in now, over whatever is on screen (needs "Display over other apps" when the phone is in use) */
    private void showCheckin(long slot, long delayMs) {
        main.postDelayed(() -> {
            boolean canJump = Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(this);
            if (!canJump) return; // the full-screen notification still pops up
            try { startActivity(IJReceiver.openApp(this, slot)); } catch (Exception ignored) { }
        }, delayMs);
    }

    private void ring() {
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ontrack:ij"); wake.acquire(10 * 60 * 1000L); }
        }
        if (IJStore.sound(this) && (player == null || !player.isPlaying())) {
            try {
                Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                player = new MediaPlayer();
                player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                player.setDataSource(this, uri);
                player.setLooping(true);
                player.prepare();
                player.start();
            } catch (Exception ignored) { player = null; }
        }
        if (IJStore.vibrate(this)) {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            long[] pattern = { 0, 700, 500 };
            if (vibrator != null) {
                if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                else vibrator.vibrate(pattern, 0);
            }
        }
    }

    private void silence() {
        if (player != null) { try { player.stop(); } catch (Exception ignored) { } player.release(); player = null; }
        if (vibrator != null) { vibrator.cancel(); vibrator = null; }
        if (wake != null && wake.isHeld()) wake.release();
        wake = null;
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // swiped away from recents while a strict check-in waits: bring it back (quietly)
        if (IJStore.locked(this)) showCheckin(IJStore.pendingSlot(this), 500);
        super.onTaskRemoved(rootIntent);
    }

    @Override public void onDestroy() { silence(); super.onDestroy(); }

    // ----- helpers for the plugin and the activity -----
    static void send(Context c, String action) {
        Intent i = new Intent(c, IJAlarmService.class).setAction(action);
        try {
            if (ACTION_FINISH.equals(action) || ACTION_STOP_SOUND.equals(action)) c.startService(i);
            else androidx.core.content.ContextCompat.startForegroundService(c, i);
        } catch (Exception ignored) { }
    }
}
