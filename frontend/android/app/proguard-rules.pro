# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Keep line numbers so Play Console crash reports (retraced with the bundled
# mapping.txt) point at exact lines. Does not affect the obfuscation ratio.
-keepattributes SourceFile,LineNumberTable

# Firebase Authentication includes an optional Facebook provider as a
# compile-only dependency. This app only enables Google sign-in, so R8 can
# safely ignore the unavailable Facebook classes.
#
# Keep these even while minifyEnabled is false. Without them R8 aborts with
# "Missing class com.facebook.*" the moment minification is switched back on,
# which in turn makes shrinkResources — and therefore res/raw/keep.xml —
# impossible to enable at all.
-dontwarn com.facebook.CallbackManager$Factory
-dontwarn com.facebook.CallbackManager
-dontwarn com.facebook.FacebookCallback
-dontwarn com.facebook.login.LoginManager
-dontwarn com.facebook.login.widget.LoginButton

# Hide original source file names in the shipped DEX; mapping.txt restores them.
-renamesourcefileattribute SourceFile
