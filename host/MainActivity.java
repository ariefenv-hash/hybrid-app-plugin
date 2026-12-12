package com.ariefenv.sandtrix;

import android.os.Build;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;

/**
 * Generic hybrid host pairing for the three plugins in this repository.
 *
 * <p>Two back models, split by API level so they never fight over
 * WindowOnBackInvokedDispatcher.getTopCallback() (A17 r1 L492 keeps only the
 * LAST callback registered at PRIORITY_DEFAULT):</p>
 *
 * <ul>
 *   <li>API >= 34: capacitor-predictive-back registers OnBackAnimationCallback
 *       via PredictiveBack.start(). This class registers NOTHING. The plugin's
 *       onBackInvoked asks window.__HYBRID_BACK__() then goBack()/finish().</li>
 *   <li>API <  34: OnBackAnimationCallback does not exist, so this class keeps
 *       the boolean passthrough (capacitor-back-passthrough) through
 *       window.__STX_BACK__(). No progress, but no double-dispatch either.</li>
 * </ul>
 *
 * <p>The host manifest must contain
 * android:enableOnBackInvokedCallback="true" (see host/AndroidManifest.snippet.xml);
 * WindowOnBackInvokedDispatcher.Checker rejects any registration without it.</p>
 *
 * <p>Capacitor-version adaptation (mirrors mobile/scripts/setup-android.mjs):
 * if BridgeActivity no longer extends AppCompatActivity, drop the
 * OnBackPressedCallback branch and the androidx import; if getBridge() is not
 * exposed, use the protected `bridge` field instead.</p>
 */
public class MainActivity extends BridgeActivity {

    private boolean backPending = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT < 34) {
            registerLegacyPassthrough();
        }
        // >= 34: deliberately empty. PredictiveBack.start() owns the callback.
    }

    private void registerLegacyPassthrough() {
        getOnBackPressedDispatcher().addCallback(new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                passthroughBack();
            }
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (Build.VERSION.SDK_INT < 34) passthroughBack();
        else super.onBackPressed();
    }

    private void passthroughBack() {
        if (backPending) return;
        final Bridge b = getBridge();
        if (b == null || b.getWebView() == null) { finish(); return; }
        backPending = true;
        b.getWebView().evaluateJavascript(
                "(function(){try{return window.__STX_BACK__"
                        + "?String(!!window.__STX_BACK__()):'false'}catch(e){return 'false'}})()",
                value -> {
                    backPending = false;
                    boolean handled = value != null && value.contains("true");
                    if (handled) return;
                    if (b.getWebView().canGoBack()) b.getWebView().goBack();
                    else finish();
                });
    }
}
