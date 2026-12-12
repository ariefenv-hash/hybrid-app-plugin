package com.getcapacitor.predictiveback;

import android.app.Activity;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.webkit.WebView;
import android.window.BackEvent;
import android.window.OnBackAnimationCallback;
import android.window.OnBackInvokedDispatcher;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.reflect.Method;

/**
 * Bridges Android's predictive back gesture into a Capacitor WebView.
 *
 * <p>Registering an {@link OnBackAnimationCallback} is what makes the framework
 * choose the "App is handling back animation" branch
 * (BackAnimationController.java, A17 r1 L730) instead of
 * ShellBackAnimationRegistry's cross-activity runner. In other words: the
 * system window animation yields, and the Web layer becomes the only animator.
 * The same registration is also what delivers spring-smoothed progress to the
 * app process (BackProgressAnimator: values are always in [0, 1]).</p>
 *
 * <p>Prerequisites (see docs/INTEGRATION.md):
 * <ul>
 *   <li>android:enableOnBackInvokedCallback="true" in the host manifest,
 *       otherwise WindowOnBackInvokedDispatcher.Checker refuses registration
 *       and the platform falls back to a one-shot KEYCODE_BACK.</li>
 *   <li>API 34+ for OnBackAnimationCallback. Below that this plugin stays
 *       inert and capacitor-back-passthrough should own the back key.</li>
 *   <li>The host Activity must NOT register another OnBackPressedCallback /
 *       OnBackInvokedCallback at PRIORITY_DEFAULT: getTopCallback() keeps only
 *       the last one registered (WindowOnBackInvokedDispatcher A17 r1 L492).</li>
 * </ul></p>
 *
 * <p>Events are emitted through Capacitor's keepAlive listener channel, so one
 * addListener subscription can receive per-frame progress without re-registering
 * (Plugin.java addListener -> call.setKeepAlive(true)).</p>
 */
@CapacitorPlugin(name = "PredictiveBack")
public class PredictiveBackPlugin extends Plugin {

    /** Minimum interval between progress events, ms. ~60fps Choreographer input. */
    private static final long MIN_EMIT_INTERVAL_MS = 8;
    /** Minimum progress delta that forces an emit regardless of the interval. */
    private static final float MIN_EMIT_DELTA = 0.005f;

    private OnBackAnimationCallback callback;
    private boolean registered = false;
    private boolean decisionEnabled = true;
    private long lastEmitMs = 0L;
    private float lastEmittedProgress = -1f;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", isPlatformSupported() && getDispatcher() != null);
        ret.put("platformSupported", isPlatformSupported());
        ret.put("dispatcherPresent", getDispatcher() != null);
        ret.put("registered", registered);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    /**
     * Register the animation callback. Idempotent. Must be called once the Web
     * layer has installed its decision handler (window.__HYBRID_BACK__).
     */
    @PluginMethod
    public void start(PluginCall call) {
        if (!isPlatformSupported()) {
            call.reject("Predictive back requires API 34+ (Android 14 / U).");
            return;
        }
        OnBackInvokedDispatcher dispatcher = getDispatcher();
        if (dispatcher == null) {
            call.reject("No OnBackInvokedDispatcher. Set "
                    + "android:enableOnBackInvokedCallback=\"true\" in the host manifest.");
            return;
        }
        if (registered) {
            JSObject ret = new JSObject();
            ret.put("registered", true);
            ret.put("alreadyRegistered", true);
            call.resolve(ret);
            return;
        }
        try {
            callback = new OnBackAnimationCallback() {
                @Override
                public void onBackStarted(BackEvent backEvent) {
                    lastEmitMs = 0L;
                    lastEmittedProgress = -1f;
                    notifyListeners("backStarted", toPayload(backEvent));
                }

                @Override
                public void onBackProgressed(BackEvent backEvent) {
                    long now = SystemClock.uptimeMillis();
                    float p = backEvent.getProgress();
                    if (now - lastEmitMs < MIN_EMIT_INTERVAL_MS
                            && Math.abs(p - lastEmittedProgress) < MIN_EMIT_DELTA) {
                        return;
                    }
                    lastEmitMs = now;
                    lastEmittedProgress = p;
                    notifyListeners("backProgressed", toPayload(backEvent));
                }

                @Override
                public void onBackCancelled() {
                    lastEmitMs = 0L;
                    lastEmittedProgress = -1f;
                    notifyListeners("backCancelled", new JSObject());
                }

                @Override
                public void onBackInvoked() {
                    notifyListeners("backInvoked", new JSObject());
                    decideBack();
                }
            };
            dispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            registered = true;
            JSObject ret = new JSObject();
            ret.put("registered", true);
            ret.put("alreadyRegistered", false);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } catch (Exception e) {
            callback = null;
            call.reject("registerOnBackInvokedCallback failed: " + e.getMessage());
        }
    }

    /** Unregister; the system animation branch becomes eligible again. */
    @PluginMethod
    public void stop(PluginCall call) {
        boolean removed = unregister();
        JSObject ret = new JSObject();
        ret.put("unregistered", removed);
        call.resolve(ret);
    }

    /**
     * Toggle the native fallback decision. When false, onBackInvoked only
     * broadcasts the event and the Web layer owns goBack/finish entirely.
     */
    @PluginMethod
    public void setDecision(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        decisionEnabled = enabled == null || Boolean.TRUE.equals(enabled);
        JSObject ret = new JSObject();
        ret.put("enabled", decisionEnabled);
        call.resolve(ret);
    }

    /** Web layer reports the result of its own decision (secondary channel). */
    @PluginMethod
    public void reportConsumed(PluginCall call) {
        boolean consumed = Boolean.TRUE.equals(call.getBoolean("consumed"));
        JSObject ret = new JSObject();
        ret.put("consumed", consumed);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        unregister();
        super.handleOnDestroy();
    }

    private boolean unregister() {
        if (!registered || callback == null) return false;
        OnBackInvokedDispatcher dispatcher = getDispatcher();
        if (dispatcher != null) {
            try {
                dispatcher.unregisterOnBackInvokedCallback(callback);
            } catch (Exception ignored) {
                // Activity teardown races are harmless.
            }
        }
        callback = null;
        registered = false;
        return true;
    }

    private boolean isPlatformSupported() {
        return Build.VERSION.SDK_INT >= 34;
    }

    private OnBackInvokedDispatcher getDispatcher() {
        Activity a = getActivity();
        if (a == null || !isPlatformSupported()) return null;
        try {
            return a.getOnBackInvokedDispatcher();
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Mirrors the boolean passthrough of capacitor-back-passthrough, but from
     * the new back model: onBackInvoked is the only commit point, so asking the
     * Web layer here avoids the async listener race of a broadcast-only design.
     */
    private void decideBack() {
        if (!decisionEnabled || bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView == null) return;
        bridge.eval(
                "(function(){try{return window.__HYBRID_BACK__"
                        + "?String(!!window.__HYBRID_BACK__()):'false'}catch(e){return 'false'}})()",
                value -> {
                    boolean handled = value != null && value.contains("true");
                    if (handled) return;
                    WebView wv = bridge.getWebView();
                    if (wv != null && wv.canGoBack()) {
                        wv.goBack();
                    } else {
                        Activity a = getActivity();
                        if (a != null) a.finish();
                    }
                });
    }

    private JSObject toPayload(BackEvent ev) {
        JSObject o = new JSObject();
        o.put("progress", (double) ev.getProgress());
        // BackEvent edge codes: 0=left, 1=right, 2=none. Numeric mapping
        // avoids referencing the "none" constant (flagged API on some SDKs).
        int edge = ev.getSwipeEdge();
        o.put("swipeEdge", edge == 0 ? "left" : (edge == 1 ? "right" : "none"));
        o.put("edgeCode", edge);
        o.put("touchX", (double) ev.getTouchX());
        o.put("touchY", (double) ev.getTouchY());
        o.put("frameTimeMillis", frameTimeMillis(ev));
        return o;
    }

    /**
     * getFrameTimeMillis() is a flagged API on A16 SDKs and stable on A17.
     * Reflect so the plugin compiles against compileSdk 34..36 alike; falls
     * back to uptimeMillis, which is adequate for web-side rAF interpolation.
     */
    private static long frameTimeMillis(BackEvent ev) {
        try {
            Method m = BackEvent.class.getMethod("getFrameTimeMillis");
            Object v = m.invoke(ev);
            if (v instanceof Number) return ((Number) v).longValue();
        } catch (Throwable ignored) {
            // Flagged/hidden on this SDK level.
        }
        return SystemClock.uptimeMillis();
    }
}
