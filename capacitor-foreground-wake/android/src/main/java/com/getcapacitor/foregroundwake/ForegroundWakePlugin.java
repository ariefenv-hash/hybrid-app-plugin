package com.getcapacitor.foregroundwake;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Capacitor bridge for the keep-awake service.
 *
 * <p>The web layer keeps its own Date.now()-based scheduler as the single
 * source of truth; this plugin only guarantees the WebView gets CPU time to
 * run it. Heartbeats are advisory (drift audit), never used to advance state.
 * AOSP r1: PowerManager.PARTIAL_WAKE_LOCK keeps the CPU on with the screen
 * off; FOREGROUND_SERVICE_TYPE_SPECIAL_USE requires both the manifest type
 * declaration and FOREGROUND_SERVICE_SPECIAL_USE permission on API 34+.</p>
 */
@CapacitorPlugin(name = "ForegroundWake")
public class ForegroundWakePlugin extends Plugin implements ForegroundWakeService.Listener {

    private static final String EVENT_HEARTBEAT = "heartbeat";
    private static final String EVENT_RELEASED = "wakeReleased";

    private boolean screenOn = false;

    @Override
    public void load() {
        ForegroundWakeService.setListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        ForegroundWakeService.setListener(null);
        applyScreenFlag(false);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        boolean wake = isPermissionGranted(Manifest.permission.WAKE_LOCK);
        boolean fgs = isPermissionGranted(Manifest.permission.FOREGROUND_SERVICE);
        if (Build.VERSION.SDK_INT >= 34) {
            fgs = fgs && isPermissionGranted("android.permission.FOREGROUND_SERVICE_SPECIAL_USE");
        }
        boolean notif = Build.VERSION.SDK_INT < 33 || isPermissionGranted(Manifest.permission.POST_NOTIFICATIONS);
        ret.put("available", wake && fgs);
        ret.put("source", wake && fgs ? "platform" : "none");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("wakeLockPermission", wake);
        ret.put("foregroundServicePermission", fgs);
        ret.put("notificationsPermission", notif);
        ret.put("reason", wake && fgs ? "platform" : "denied");
        call.resolve(ret);
    }

    private boolean isPermissionGranted(String name) {
        return getContext().checkSelfPermission(name) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void start(PluginCall call) {
        long ms = DEFAULT_MS;
        Double raw = call.getDouble("heartbeatMs");
        if (raw != null) ms = Math.max(0, raw.longValue());
        String title = call.getString("title");
        String text = call.getString("text");
        Boolean keep = call.getBoolean("keepScreenOn");
        screenOn = keep != null && keep;

        Intent i = new Intent(getContext(), ForegroundWakeService.class);
        i.putExtra("heartbeatMs", ms);
        if (title != null) i.putExtra("title", title);
        if (text != null) i.putExtra("text", text);
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                getContext().startForegroundService(i);
            } else {
                getContext().startService(i);
            }
            applyScreenFlag(screenOn);
            call.resolve(state(true));
        } catch (SecurityException | IllegalStateException e) {
            call.reject("Cannot start foreground wake service: " + e.getMessage());
        }
    }

    private static final long DEFAULT_MS = 1000L;

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), ForegroundWakeService.class));
        applyScreenFlag(false);
        screenOn = false;
        JSObject ev = new JSObject();
        ev.put("reason", "stopped");
        ev.put("at", System.currentTimeMillis());
        notifyListeners(EVENT_RELEASED, ev);
        call.resolve(state(false));
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(state(ForegroundWakeService.isRunning()));
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        screenOn = enabled != null && enabled;
        applyScreenFlag(screenOn);
        call.resolve(state(ForegroundWakeService.isRunning()));
    }

    private void applyScreenFlag(boolean on) {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            if (on) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    private JSObject state(boolean running) {
        JSObject ret = new JSObject();
        ret.put("running", running);
        ret.put("serviceRunning", ForegroundWakeService.isRunning());
        ret.put("wakeLockHeld", running);
        ret.put("screenWakeLockHeld", screenOn);
        ret.put("heartbeatMs", ForegroundWakeService.getHeartbeatMs());
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("serviceType", Build.VERSION.SDK_INT >= 34 ? "specialUse" : "legacy");
        ret.put("source", running ? "platform" : "none");
        return ret;
    }

    @Override
    public void onHeartbeat(long at, long uptimeMillis, long seq) {
        JSObject ev = new JSObject();
        ev.put("at", at);
        ev.put("uptimeMillis", uptimeMillis);
        ev.put("seq", seq);
        notifyListeners(EVENT_HEARTBEAT, ev);
    }

    @Override
    public void onReleased(String reason) {
        JSObject ev = new JSObject();
        ev.put("reason", reason);
        ev.put("at", System.currentTimeMillis());
        notifyListeners(EVENT_RELEASED, ev);
    }
}
