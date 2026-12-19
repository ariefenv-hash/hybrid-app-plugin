package com.getcapacitor.foregroundwake;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

/**
 * Foreground service that keeps a PARTIAL_WAKE_LOCK for the whole session and
 * emits a low-frequency heartbeat the WebView can use to audit clock drift
 * after the system froze it.
 *
 * <p>Why a service: a Web Worker inside a WebView is throttled/frozen together
 * with the host process when the activity goes to the background. A started
 * foreground service with a wake lock is the platform mechanism that keeps the
 * CPU (and therefore the WebView timers) alive. AOSP r1 PowerManager.java
 * defines PARTIAL_WAKE_LOCK as the level that keeps the CPU running while
 * allowing the screen to turn off; Service.java startForeground() is what
 * raises the process to a foreground priority.</p>
 *
 * <p>Android 14 (API 34) requires an explicit foregroundServiceType. The
 * merged manifest declares specialUse plus the SPECIAL_USE_FGS_SUBTYPE
 * property; ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE is the platform
 * constant passed to the three-argument startForeground() overload.</p>
 */
public class ForegroundWakeService extends Service {

    private static final String CHANNEL_ID = "foreground_wake_channel";
    private static final int NOTIFICATION_ID = 7411;
    private static final long DEFAULT_HEARTBEAT_MS = 1000L;

    /** Deliberately static: the service outlives the plugin's bridge lifecycle. */
    private static volatile Listener listener;
    private static volatile boolean running;
    private static volatile long heartbeatMs = DEFAULT_HEARTBEAT_MS;

    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long seq = 0;

    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            Listener l = listener;
            if (l != null) {
                l.onHeartbeat(System.currentTimeMillis(), SystemClock.uptimeMillis(), ++seq);
            }
            long ms = heartbeatMs;
            if (ms > 0) handler.postDelayed(this, ms);
        }
    };

    public interface Listener {
        void onHeartbeat(long at, long uptimeMillis, long seq);
        void onReleased(String reason);
    }

    public static void setListener(Listener l) { listener = l; }
    public static boolean isRunning() { return running; }
    public static long getHeartbeatMs() { return heartbeatMs; }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            long ms = intent.getLongExtra("heartbeatMs", DEFAULT_HEARTBEAT_MS);
            heartbeatMs = ms < 0 ? 0 : ms;
        }
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ForegroundWake:timer");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        }
        startForegroundCompat(intent);
        running = true;
        seq = 0;
        handler.removeCallbacks(heartbeat);
        if (heartbeatMs > 0) handler.postDelayed(heartbeat, heartbeatMs);
        return START_STICKY;
    }

    private void startForegroundCompat(Intent intent) {
        String title = intent == null ? null : intent.getStringExtra("title");
        String text = intent == null ? null : intent.getStringExtra("text");
        Notification n = buildNotification(
                title == null ? "专注进行中" : title,
                text == null ? "计时保持中 · 点按返回应用" : text);
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, n);
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID, "计时保持", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("保持间隔计时在后台运行");
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification(String title, String text) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setSmallIcon(getApplicationInfo().icon)
         .setContentTitle(title)
         .setContentText(text)
         .setOngoing(true)
         .setCategory(Notification.CATEGORY_SERVICE);
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            int flags = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
            b.setContentIntent(PendingIntent.getActivity(this, 0, launch, flags));
        }
        return b.build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Listener l = listener;
        if (l != null) l.onReleased("taskRemoved");
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacks(heartbeat);
        Listener l = listener;
        if (l != null) l.onReleased("serviceDestroyed");
        if (wakeLock != null) {
            if (wakeLock.isHeld()) wakeLock.release();
            wakeLock = null;
        }
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
