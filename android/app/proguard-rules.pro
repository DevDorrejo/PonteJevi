# Keep Capacitor bridge, plugins, and WebView JS interfaces
-keep public class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class com.pontejevi.app.** { *; }
-keep class org.apache.cordova.** { *; }

# Keep AndroidX Credentials & Google Sign-In reflection classes
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
