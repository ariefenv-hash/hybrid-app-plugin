package com.getcapacitor.passthrough;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 混合开发「返回键穿透」插件。
 *
 * <p>主路径在 MainActivity：系统返回键先 evaluateJavascript 调用
 * window.__STX_BACK__()，Web 层（设置底页 / 关于弹窗 / history）返回 true
 * 即被消费，false 才回落到 WebView.goBack() 或 finish()。本插件提供
 * backPressed 事件广播与 consumeBack 回报通道，供其它混合页面订阅，
 * 并让 capability 可以被 JS 侧查询。</p>
 */
@CapacitorPlugin(name = "BackPassthrough")
public class BackPassthroughPlugin extends Plugin {

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void notifyBack(PluginCall call) {
        JSObject data = new JSObject();
        data.put("source", "native");
        notifyListeners("backPressed", data);
        JSObject ret = new JSObject();
        ret.put("sent", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeBack(PluginCall call) {
        boolean consumed = Boolean.TRUE.equals(call.getBoolean("consumed"));
        JSObject ret = new JSObject();
        ret.put("consumed", consumed);
        call.resolve(ret);
    }
}
