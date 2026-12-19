package uk.myhousecheck.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Keeps the app running while a house check is in progress, so it can finish with the phone
 * locked or another app open. Shows the progress as a notification, then "Report ready".
 */
public class ReportService extends Service {
    static final String CH_PROGRESS = "check-progress";
    static final String CH_READY = "report-ready";
    static final int ID_PROGRESS = 41;
    static final int ID_READY = 42;
    static volatile boolean running;
    private static volatile String title = "Checking the house";

    private static final long[] BUZZ = {0, 180, 120, 180};

    /** The phone's own notification sound and a short double vibration, following the ringer (silent: nothing; vibrate: buzz only). */
    static void chime(Context c) {
        android.media.AudioManager am = c.getSystemService(android.media.AudioManager.class);
        int mode = am == null ? android.media.AudioManager.RINGER_MODE_NORMAL : am.getRingerMode();
        if (mode == android.media.AudioManager.RINGER_MODE_SILENT) return;
        if (mode == android.media.AudioManager.RINGER_MODE_NORMAL) {
            try {
                android.media.Ringtone tone = android.media.RingtoneManager.getRingtone(c, android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION));
                if (tone != null) tone.play();
            } catch (Exception e) {
                // no sound: the report is still there
            }
        }
        try {
            android.os.Vibrator v = c.getSystemService(android.os.Vibrator.class);
            if (v != null && v.hasVibrator()) v.vibrate(android.os.VibrationEffect.createWaveform(BUZZ, -1));
        } catch (Exception e) {
            // no vibration
        }
    }

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel p = new NotificationChannel(CH_PROGRESS, "Check in progress", NotificationManager.IMPORTANCE_LOW);
        p.setDescription("Shows how far a house check has got");
        p.setShowBadge(false);
        nm.createNotificationChannel(p);
        NotificationChannel r = new NotificationChannel(CH_READY, "Report ready", NotificationManager.IMPORTANCE_HIGH);
        r.setDescription("Tells you when a house report is ready");
        r.enableVibration(true);
        r.setVibrationPattern(BUZZ);
        nm.createNotificationChannel(r);
    }

    private static PendingIntent openApp(Context c, String reportId, int code) {
        Intent i = new Intent(c, MainActivity.class);
        i.setAction(Intent.ACTION_MAIN);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (reportId != null) i.putExtra("report", reportId);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Notification progressNote(Context c, int pct, String text) {
        Notification.Builder b = new Notification.Builder(c, CH_PROGRESS)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText((pct > 0 ? pct + "% · " : "") + (text == null ? "" : text))
                .setProgress(100, Math.max(0, Math.min(100, pct)), pct <= 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openApp(c, null, 1));
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    /** Starts the service with its progress notification. */
    static void start(Context c, String t) {
        title = t == null || t.isEmpty() ? "Checking the house" : t;
        channels(c);
        Intent i = new Intent(c, ReportService.class);
        try {
            c.startForegroundService(i);
        } catch (Throwable e) {
            // Not allowed just now (for example the app is already in the background): the check still runs while the app is open
            android.util.Log.w("MyHouseCheck", "service", e);
        }
    }

    static void progress(Context c, int pct, String text) {
        if (!running) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(ID_PROGRESS, progressNote(c, pct, text));
    }

    /** Ends the service; when notify is true, posts a notification that opens the report (or the app). */
    static void finish(Context c, String reportId, String t, String text, boolean notify) {
        c.stopService(new Intent(c, ReportService.class));
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.cancel(ID_PROGRESS);
        // a finished report on screen: the phone's notification sound and a short vibration
        if (reportId != null && !notify) chime(c);
        if (!notify) return;
        channels(c);
        Notification n = new Notification.Builder(c, CH_READY)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(t)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(openApp(c, reportId, 2))
                .build();
        nm.notify(ID_READY, n);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channels(this);
        Notification n = progressNote(this, 0, "Starting…");
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID_PROGRESS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID_PROGRESS, n);
            running = true;
        } catch (Throwable e) {
            android.util.Log.w("MyHouseCheck", "foreground", e);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    /** Android 15+: data sync services have a daily time limit; a check never gets near it. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
