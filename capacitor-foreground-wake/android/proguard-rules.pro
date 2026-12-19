# Keep the service class: it is declared in the merged manifest and instantiated
# by the system, not referenced from the plugin's code path.
-keep class com.getcapacitor.foregroundwake.ForegroundWakeService { *; }
