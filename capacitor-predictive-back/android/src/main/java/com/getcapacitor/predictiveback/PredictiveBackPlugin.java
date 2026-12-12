package com.getcapacitor.predictiveback;

import android.app.Activity;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.webkit.WebView;
import android.window.BackEvent;
import android.window.OnBackAnimationCallback;
import android.window.OnBackInvokedCallback;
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

    /** OnBackInvokedDispatcher.java A17 r1 L91: PRIORITY_SYSTEM_NAVIGATION_OBSERVER = -2. */
    private static final int PRIORITY_SYSTEM_NAVIGATION_OBSERVER = -2;
    /** Our own read-only observer registered at -2 (A16 API). */
    private OnBackInvokedCallback systemObserver = null;
    /** The system-provided override callback installed during a handoff. */
    private OnBackInvokedCallback systemOverride = null;
    private String activeHandoff = null;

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
        if (!registerAnimationCallback(dispatcher)) {
            call.reject("registerOnBackInvokedCallback failed (see logcat).");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("registered", true);
        ret.put("alreadyRegistered", false);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    private boolean registerAnimationCallback(OnBackInvokedDispatcher dispatcher) {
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
            return true;
        } catch (Exception e) {
            callback = null;
            return false;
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

    /**
     * Probe the A16 system-callback APIs without registering anything.
     * SystemOnBackInvokedCallbacks is a public platform class since A16, but
     * compileSdk may be 34, so every reference is reflective.
     */
    @PluginMethod
    public void getSystemCallbackCapabilities(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("observerPriority", PRIORITY_SYSTEM_NAVIGATION_OBSERVER);
        ret.put("observerRegistered", systemObserver != null);
        ret.put("handoffActive", activeHandoff != null ? activeHandoff : org.json.JSONObject.NULL);
        try {
            Class<?> cls = Class.forName("android.window.SystemOnBackInvokedCallbacks");
            boolean mtb = false, fart = false;
            for (String name : new String[]{"moveTaskToBackCallback", "finishAndRemoveTaskCallback"}) {
                try {
                    Method m = cls.getMethod(name, Activity.class);
                    if (m != null) { if (name.startsWith("move")) mtb = true; else fart = true; }
                } catch (NoSuchMethodException ignored) { /* older platform */ }
            }
            ret.put("systemCallbacksClass", true);
            ret.put("moveTaskToBack", mtb);
            ret.put("finishAndRemoveTask", fart);
            ret.put("available", mtb || fart);
        } catch (Throwable t) {
            ret.put("systemCallbacksClass", false);
            ret.put("moveTaskToBack", false);
            ret.put("finishAndRemoveTask", false);
            ret.put("available", false);
            ret.put("reason", String.valueOf(t.getMessage()));
        }
        call.resolve(ret);
    }

    /**
     * Register our own read-only callback at PRIORITY_SYSTEM_NAVIGATION_OBSERVER.
     * A16 docs: the app "can receive regular onBackInvoked calls when the system
     * handles back navigation, without affecting the normal back navigation".
     * A17 r1 WindowOnBackInvokedDispatcher L433-438: observer is invoked when
     * isSystemCallback (or it is an ObserverOnBackAnimationCallback).
     * It receives NO progress (see docs/PREDICTIVE-BACK-AOSP.md §4).
     */
    @PluginMethod
    public void startSystemNavigationObserver(PluginCall call) {
        OnBackInvokedDispatcher dispatcher = getDispatcher();
        if (dispatcher == null) {
            call.reject("No OnBackInvokedDispatcher (check enableOnBackInvokedCallback).");
            return;
        }
        if (systemObserver != null) {
            JSObject exists = new JSObject();
            exists.put("registered", true);
            exists.put("alreadyRegistered", true);
            call.resolve(exists);
            return;
        }
        try {
            final JSObject observed = new JSObject();
            observed.put("reason", "system");
            systemObserver = () -> notifyListeners("systemNavigationObserved", observed);
            dispatcher.registerOnBackInvokedCallback(
                    PRIORITY_SYSTEM_NAVIGATION_OBSERVER, systemObserver);
            JSObject ret = new JSObject();
            ret.put("registered", true);
            ret.put("alreadyRegistered", false);
            call.resolve(ret);
        } catch (Exception e) {
            systemObserver = null;
            call.reject("observer registration failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopSystemNavigationObserver(PluginCall call) {
        boolean removed = false;
        if (systemObserver != null) {
            OnBackInvokedDispatcher d = getDispatcher();
            if (d != null) {
                try { d.unregisterOnBackInvokedCallback(systemObserver); removed = true; }
                catch (Exception ignored) { /* teardown race */ }
            }
            systemObserver = null;
        }
        JSObject ret = new JSObject();
        ret.put("unregistered", removed);
        call.resolve(ret);
    }

    /**
     * Hand the back gesture back to the system so it can play the A16
     * ahead-of-time "return home" / "cross task" animations.
     *
     * <p>Because getTopCallback() (L492) keeps only the last callback at
     * PRIORITY_DEFAULT, we must unregister our OnBackAnimationCallback first;
     * otherwise the system override branch is never reached. The override
     * callback comes from SystemOnBackInvokedCallbacks (A17 r1
     * SystemOnBackInvokedCallbacks.java L63 / L77); WindowOnBackInvokedDispatcher
     * L469-470 reads its overrideBehavior() into OnBackInvokedCallbackInfo,
     * and BackNavigationController L387 selects the corresponding animation.</p>
     *
     * <p>The Web layer is told via systemBackHandoff so it can show a
     * non-blocking hint. It must NOT draw a scale animation here: the system
     * window animation is now the only animator and no progress is delivered.</p>
     */
    @PluginMethod
    public void handoffToSystem(PluginCall call) {
        String behavior = call.getString("behavior");
        if (!"moveTaskToBack".equals(behavior) && !"finishAndRemoveTask".equals(behavior)) {
            call.reject("behavior must be 'moveTaskToBack' or 'finishAndRemoveTask'.");
            return;
        }
        OnBackInvokedDispatcher dispatcher = getDispatcher();
        if (dispatcher == null) {
            call.reject("No OnBackInvokedDispatcher (check enableOnBackInvokedCallback).");
            return;
        }
        try {
            Class<?> cls = Class.forName("android.window.SystemOnBackInvokedCallbacks");
            String method = "moveTaskToBack".equals(behavior)
                    ? "moveTaskToBackCallback" : "finishAndRemoveTaskCallback";
            Object cb = cls.getMethod(method, Activity.class).invoke(null, getActivity());
            if (!(cb instanceof OnBackInvokedCallback)) {
                call.reject("System callback factory returned an unexpected type.");
                return;
            }
            unregister(); // yields the PRIORITY_DEFAULT slot
            dispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, (OnBackInvokedCallback) cb);
            systemOverride = (OnBackInvokedCallback) cb;
            activeHandoff = behavior;
            JSObject event = new JSObject();
            event.put("behavior", behavior);
            event.put("progressAvailable", false);
            notifyListeners("systemBackHandoff", event);
            JSObject ret = new JSObject();
            ret.put("handedOff", true);
            ret.put("behavior", behavior);
            call.resolve(ret);
        } catch (Throwable t) {
            // Restore the Web-owned animation so a failed handoff cannot deadlock back.
            if (!registered) registerAnimationCallback(dispatcher);
            call.reject("handoffToSystem failed: " + t);
        }
    }

    /** Undo a handoff: remove the system override and re-register our animation callback. */
    @PluginMethod
    public void resume(PluginCall call) {
        OnBackInvokedDispatcher dispatcher = getDispatcher();
        boolean removed = false;
        if (systemOverride != null) {
            if (dispatcher != null) {
                try { dispatcher.unregisterOnBackInvokedCallback(systemOverride); removed = true; }
                catch (Exception ignored) { /* teardown race */ }
            }
            systemOverride = null;
            activeHandoff = null;
        }
        boolean rearmed = registered;
        if (!registered && dispatcher != null) rearmed = registerAnimationCallback(dispatcher);
        JSObject ret = new JSObject();
        ret.put("overrideRemoved", removed);
        ret.put("registered", rearmed);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        unregister();
        OnBackInvokedDispatcher d = getDispatcher();
        if (d != null) {
            if (systemObserver != null) { try { d.unregisterOnBackInvokedCallback(systemObserver); } catch (Exception ignored) {} }
            if (systemOverride != null) { try { d.unregisterOnBackInvokedCallback(systemOverride); } catch (Exception ignored) {} }
        }
        systemObserver = null;
        systemOverride = null;
        activeHandoff = null;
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
