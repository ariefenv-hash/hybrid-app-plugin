package com.getcapacitor.audiofocus;

import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Capacitor bridge for Android audio focus and MediaSession.
 *
 * <p>AOSP r1 AudioManager.java: AUDIOFOCUS_GAIN = 1, AUDIOFOCUS_GAIN_TRANSIENT,
 * AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK, AUDIOFOCUS_REQUEST_GRANTED = 1 and
 * AUDIOFOCUS_REQUEST_DELAYED = 2. On API 26+ the request goes through
 * AudioFocusRequest.Builder; below that the deprecated requestAudioFocus()
 * overload is the only available one. Both paths share one
 * OnAudioFocusChangeListener so the WebView sees identical event names.</p>
 *
 * <p>The WebView owns its own gain ramps (linearRampToValueAtTime). This plugin
 * never touches AudioContext; it reports the platform's duck intent as a
 * suggested duckScale of 0.35, matching the web-side ducking target.</p>
 */
@CapacitorPlugin(name = "AudioFocus")
public class AudioFocusPlugin extends Plugin {

    private static final String EVENT_CHANGE = "audioFocusChange";
    private static final double DUCK_SCALE = 0.35;

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private MediaSession mediaSession;
    private boolean granted = false;
    private boolean hasFocus = false;
    private boolean ducked = false;
    private boolean sessionActive = false;

    private final AudioManager.OnAudioFocusChangeListener focusListener =
            focusChange -> onFocusChange(focusChange);

    private AudioManager manager() {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(android.content.Context.AUDIO_SERVICE);
        }
        return audioManager;
    }

    private String requestMethod() {
        if (Build.VERSION.SDK_INT >= 26) return "request";
        return "deprecated";
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("requestMethod", requestMethod());
        ret.put("mediaSessionAvailable", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void request(PluginCall call) {
        AudioAttributes attrs = buildAttributes(call);
        int result;
        if (Build.VERSION.SDK_INT >= 26) {
            AudioFocusRequest.Builder b = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusListener, new Handler(Looper.getMainLooper()));
            Boolean pauseDucked = call.getBoolean("willPauseWhenDucked");
            b.setWillPauseWhenDucked(pauseDucked != null && pauseDucked);
            Boolean delayed = call.getBoolean("acceptsDelayedFocus");
            b.setAcceptsDelayedFocusGain(delayed != null && delayed);
            focusRequest = b.build();
            result = manager().requestAudioFocus(focusRequest);
        } else {
            result = manager().requestAudioFocus(
                    focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
        granted = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        hasFocus = granted;
        ducked = false;
        ensureSession();
        call.resolve(state());
    }

    private AudioAttributes buildAttributes(PluginCall call) {
        int usage = AudioAttributes.USAGE_MEDIA;
        String u = call.getString("usage");
        if ("alarm".equals(u)) usage = AudioAttributes.USAGE_ALARM;
        else if ("game".equals(u)) usage = AudioAttributes.USAGE_GAME;
        else if ("assistance".equals(u)) usage = AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY;

        int type = AudioAttributes.CONTENT_TYPE_MUSIC;
        String c = call.getString("contentType");
        if ("speech".equals(c)) type = AudioAttributes.CONTENT_TYPE_SPEECH;
        else if ("sonification".equals(c)) type = AudioAttributes.CONTENT_TYPE_SONIFICATION;

        return new AudioAttributes.Builder()
                .setUsage(usage)
                .setContentType(type)
                .build();
    }

    private void ensureSession() {
        if (mediaSession != null) return;
        mediaSession = new MediaSession(getContext(), "CapacitorAudioFocus");
        mediaSession.setActive(true);
        sessionActive = true;
    }

    private void onFocusChange(int focusChange) {
        String change;
        double scale = 1.0;
        switch (focusChange) {
            case AudioManager.AUDIOFOCUS_GAIN:
                change = "gain"; hasFocus = true; ducked = false; break;
            case AudioManager.AUDIOFOCUS_GAIN_TRANSIENT:
                change = "gainTransient"; hasFocus = true; ducked = false; break;
            case AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK:
                change = "gainTransientMayDuck"; hasFocus = true; ducked = false; break;
            case AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE:
                change = "gainTransientExclusive"; hasFocus = true; ducked = false; break;
            case AudioManager.AUDIOFOCUS_LOSS:
                change = "loss"; hasFocus = false; ducked = false; break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                change = "lossTransient"; hasFocus = false; ducked = false; break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                change = "lossTransientCanDuck"; ducked = true; scale = DUCK_SCALE; break;
            default:
                change = "none"; break;
        }
        JSObject ev = new JSObject();
        ev.put("change", change);
        ev.put("at", System.currentTimeMillis());
        ev.put("duckScale", scale);
        ev.put("focusChangeInt", focusChange);
        notifyListeners(EVENT_CHANGE, ev);
    }

    @PluginMethod
    public void abandon(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) {
            if (focusRequest != null) manager().abandonAudioFocusRequest(focusRequest);
        } else {
            manager().abandonAudioFocus(focusListener);
        }
        focusRequest = null;
        granted = false;
        hasFocus = false;
        ducked = false;
        if (mediaSession != null) {
            mediaSession.setActive(false);
        }
        sessionActive = false;
        call.resolve(state());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void setMediaSessionMetadata(PluginCall call) {
        ensureSession();
        MediaMetadata.Builder b = new MediaMetadata.Builder();
        String title = call.getString("title");
        String artist = call.getString("artist");
        String album = call.getString("album");
        if (title != null) b.putString(MediaMetadata.METADATA_KEY_TITLE, title);
        if (artist != null) b.putString(MediaMetadata.METADATA_KEY_ARTIST, artist);
        if (album != null) b.putString(MediaMetadata.METADATA_KEY_ALBUM, album);
        mediaSession.setMetadata(b.build());
        call.resolve(applied());
    }

    @PluginMethod
    public void setPlaybackState(PluginCall call) {
        ensureSession();
        Boolean playing = call.getBoolean("playing");
        Double pos = call.getDouble("positionMs");
        long position = pos == null ? 0 : pos.longValue();
        int st = playing != null && playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        PlaybackState ps = new PlaybackState.Builder()
                .setState(st, position, 1.0f)
                .build();
        mediaSession.setPlaybackState(ps);
        call.resolve(applied());
    }

    private JSObject applied() {
        JSObject ret = new JSObject();
        ret.put("applied", true);
        return ret;
    }

    private JSObject state() {
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("hasFocus", hasFocus);
        ret.put("ducked", ducked);
        ret.put("requestMethod", requestMethod());
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("sessionActive", sessionActive);
        ret.put("duckScale", DUCK_SCALE);
        return ret;
    }

    @Override
    protected void handleOnDestroy() {
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            if (focusRequest != null) manager().abandonAudioFocusRequest(focusRequest);
        } else {
            manager().abandonAudioFocus(focusListener);
        }
        focusRequest = null;
        sessionActive = false;
        super.handleOnDestroy();
    }
}
