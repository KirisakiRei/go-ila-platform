# Pertahankan seluruh binding gomobile dan JavascriptInterface
-keep class mobilecore.** { *; }
-keep class go.** { *; }
-keepattributes *Annotation*
-keepclassmembers class com.rekavia.connector.ui.NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
