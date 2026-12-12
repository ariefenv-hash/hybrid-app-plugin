package com.getcapacitor.insets;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.graphics.Insets;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * Exposes the real Android WindowInsets values to the Web layer.
 *
 * <p>Android 16 (API 36) enforces edge-to-edge for apps targeting 36+:
 * R.attr#windowOptOutEdgeToEdgeEnforcement is deprecated and disabled, so
 * @capacitor/status-bar's overlaysWebView / backgroundColor stop working. The
 * web layer therefore has to consume insets itself. Rather than duplicating
 * Capacitor's SystemBars handling, this plugin reports the authoritative
 * per-type insets (WindowInsets.Type.*), the system-bar appearance bits and
 * the density used to convert px -> dp, so a single CSS-variable layer can
 * consume one source of truth.</p>
 *
 * <p>Type bitmask and accessor line numbers refer to AOSP
 * android-17.0.0_r1 core/java/android/view/WindowInsets.java (L1893-1901,
 * L2027-2156); appearance bits to WindowInsetsController.java (L65-71).</p>
 *
 * <p>Requires androidx.core:core (WindowInsetsCompat / ViewCompat), which
 * ships with Capacitor 6+ templates. No Kotlin, no theme changes.</p>
 */
@CapacitorPlugin(name = "SystemInsets")
public class SystemInsetsPlugin extends Plugin {

    private boolean listening = false;
    private JSObject last = null;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", getWebView() != null);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("edgeToEdgeEnforced", isEdgeToEdgeEnforced());
        ret.put("listening", listening);
        call.resolve(ret);
    }

    /** One-shot read of the current insets (px + dp, per type). */
    @PluginMethod
    public void getInsets(PluginCall call) {
        View v = getWebView();
        if (v == null) {
            call.reject("WebView is not ready yet.");
            return;
        }
        WindowInsets platform = v.getRootWindowInsets();
        JSObject payload = platform != null
                ? collect(WindowInsetsCompat.toWindowInsetsCompat(platform, v))
                : (last != null ? last : emptyPayload("no-root-insets"));
        call.resolve(payload);
    }

    /** Capability / environment probe without touching the view hierarchy. */
    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("targetSdk", targetSdk());
        ret.put("edgeToEdgeEnforced", isEdgeToEdgeEnforced());
        ret.put("windowInsetsControllerAvailable", Build.VERSION.SDK_INT >= 30);
        ret.put("androidxCoreInsetsAvailable", androidxCoreInsetsAvailable());
        call.resolve(ret);
    }

    /** System-bar icon appearance (light icons == dark foreground on light bars). */
    @PluginMethod
    public void getSystemBarsAppearance(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < 30) {
            ret.put("available", false);
            call.resolve(ret);
            return;
        }
        Activity a = getActivity();
        Window w = a != null ? a.getWindow() : null;
        if (w == null) {
            ret.put("available", false);
            call.resolve(ret);
            return;
        }
        try {
            WindowInsetsController c = w.getInsetsController();
            if (c == null) {
                ret.put("available", false);
                call.resolve(ret);
                return;
            }
            int bits = c.getSystemBarsAppearance();
            // WindowInsetsController.java L65 APPEARANCE_LIGHT_STATUS_BARS = 1 << 3
            // WindowInsetsController.java L71 APPEARANCE_LIGHT_NAVIGATION_BARS = 1 << 4
            final int LIGHT_STATUS = 1 << 3;
            final int LIGHT_NAV = 1 << 4;
            ret.put("available", true);
            ret.put("appearanceBits", bits);
            ret.put("lightStatusBars", (bits & LIGHT_STATUS) != 0);
            ret.put("lightNavigationBars", (bits & LIGHT_NAV) != 0);
        } catch (Throwable t) {
            ret.put("available", false);
            ret.put("reason", String.valueOf(t.getMessage()));
        }
        call.resolve(ret);
    }

    /** Subscribe to per-change insets events (keepAlive listener channel). */
    @PluginMethod
    public void start(PluginCall call) {
        View v = getWebView();
        if (v == null) {
            call.reject("WebView is not ready yet.");
            return;
        }
        if (!listening) {
            ViewCompat.setOnApplyWindowInsetsListener(v, (view, compat) -> {
                JSObject payload = collect(compat);
                last = payload;
                notifyListeners("insetsChanged", payload);
                return compat;
            });
            ViewCompat.requestApplyInsets(v);
            listening = true;
        }
        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("alreadyStarted", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (listening) {
            View v = getWebView();
            if (v != null) ViewCompat.setOnApplyWindowInsetsListener(v, null);
            listening = false;
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    /**
     * Optional convenience: inject --aosp-inset-* CSS variables on <html>.
     * Values are integers only, so no JS string escaping is needed.
     */
    @PluginMethod
    public void applyCssVariables(PluginCall call) {
        JSObject p = last;
        if (p == null) {
            View v = getWebView();
            WindowInsets platform = v != null ? v.getRootWindowInsets() : null;
            p = platform != null && v != null
                    ? collect(WindowInsetsCompat.toWindowInsetsCompat(platform, v))
                    : emptyPayload("no-root-insets");
        }
        StringBuilder js = new StringBuilder("(function(){var s=document.documentElement.style;");
        appendVars(js, p);
        js.append("return true})()");
        if (bridge != null) bridge.eval(js.toString(), null);
        JSObject ret = new JSObject();
        ret.put("applied", true);
        ret.put("source", p.optString("source", "platform"));
        call.resolve(ret);
    }

    private void appendVars(StringBuilder js, JSObject p) {
        JSONObject px = p.optJSONObject("px");
        JSONObject dp = p.optJSONObject("dp");
        if (px == null || dp == null) return;
        for (String type : TYPES) {
            JSONObject t = px.optJSONObject(type);
            JSONObject d = dp.optJSONObject(type);
            if (t == null || d == null) continue;
            for (String side : SIDES) {
                js.append("s.setProperty('--aosp-inset-").append(type).append('-').append(side)
                        .append("','").append(t.optInt(side, 0)).append("px');");
                js.append("s.setProperty('--aosp-inset-").append(type).append('-').append(side)
                        .append("-dp','").append(d.optInt(side, 0)).append("');");
            }
        }
        js.append("s.setProperty('--aosp-inset-density','").append(p.optDouble("density", 1.0)).append("');");
    }

    private static final String[] TYPES = {
            "statusBars", "navigationBars", "captionBar", "ime", "systemGestures",
            "mandatorySystemGestures", "tappableElement", "displayCutout",
            "systemOverlays", "systemBars",
    };
    private static final String[] SIDES = { "left", "top", "right", "bottom" };

    private JSObject collect(WindowInsetsCompat compat) {
        JSObject p = new JSObject();
        JSObject px = new JSObject();
        JSObject dp = new JSObject();
        float density = getContext().getResources().getDisplayMetrics().density;
        if (density <= 0) density = 1f;

        put(px, dp, "statusBars", compat.getInsets(WindowInsetsCompat.Type.statusBars()), density);
        put(px, dp, "navigationBars", compat.getInsets(WindowInsetsCompat.Type.navigationBars()), density);
        put(px, dp, "captionBar", compat.getInsets(WindowInsetsCompat.Type.captionBar()), density);
        put(px, dp, "ime", compat.getInsets(WindowInsetsCompat.Type.ime()), density);
        put(px, dp, "systemGestures", compat.getInsets(WindowInsetsCompat.Type.systemGestures()), density);
        put(px, dp, "mandatorySystemGestures",
                compat.getInsets(WindowInsetsCompat.Type.mandatorySystemGestures()), density);
        put(px, dp, "tappableElement", compat.getInsets(WindowInsetsCompat.Type.tappableElement()), density);
        put(px, dp, "displayCutout", compat.getInsets(WindowInsetsCompat.Type.displayCutout()), density);
        put(px, dp, "systemOverlays", compat.getInsets(WindowInsetsCompat.Type.systemOverlays()), density);
        put(px, dp, "systemBars", compat.getInsets(WindowInsetsCompat.Type.systemBars()), density);

        p.put("source", "platform");
        p.put("available", true);
        p.put("px", px);
        p.put("dp", dp);
        p.put("density", (double) density);
        p.put("sdkInt", Build.VERSION.SDK_INT);
        p.put("edgeToEdgeEnforced", isEdgeToEdgeEnforced());
        return p;
    }

    private JSObject emptyPayload(String reason) {
        JSObject p = new JSObject();
        JSObject px = new JSObject();
        JSObject dp = new JSObject();
        for (String type : TYPES) {
            JSObject t = new JSObject();
            JSObject d = new JSObject();
            for (String side : SIDES) { t.put(side, 0); d.put(side, 0); }
            px.put(type, t); dp.put(type, d);
        }
        p.put("source", reason);
        p.put("available", false);
        p.put("px", px);
        p.put("dp", dp);
        p.put("density", (double) getContext().getResources().getDisplayMetrics().density);
        p.put("sdkInt", Build.VERSION.SDK_INT);
        p.put("edgeToEdgeEnforced", isEdgeToEdgeEnforced());
        return p;
    }

    private static void put(JSObject px, JSObject dp, String key, Insets in, float density) {
        JSObject t = new JSObject();
        JSObject d = new JSObject();
        t.put("left", in.left);
        t.put("top", in.top);
        t.put("right", in.right);
        t.put("bottom", in.bottom);
        d.put("left", Math.round(in.left / density));
        d.put("top", Math.round(in.top / density));
        d.put("right", Math.round(in.right / density));
        d.put("bottom", Math.round(in.bottom / density));
        px.put(key, t);
        dp.put(key, d);
    }

    private View getWebView() {
        return bridge != null ? bridge.getWebView() : null;
    }

    private boolean isEdgeToEdgeEnforced() {
        // A16 behavior change applies to apps targeting 36+ running on 36+.
        return Build.VERSION.SDK_INT >= 36 && targetSdk() >= 36;
    }

    private int targetSdk() {
        Activity a = getActivity();
        return a != null ? a.getApplicationInfo().targetSdkVersion : 0;
    }

    private boolean androidxCoreInsetsAvailable() {
        try {
            Class.forName("androidx.core.view.WindowInsetsCompat");
            return true;
        } catch (Throwable t) {
            return false;
        }
    }
}
