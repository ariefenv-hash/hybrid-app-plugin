# The audio-focus listener is referenced by the platform AudioManager while a
# request is active; keep the plugin class intact if the host shrinks aggressively.
-keep class com.getcapacitor.audiofocus.AudioFocusPlugin { *; }
