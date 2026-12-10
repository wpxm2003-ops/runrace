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

# ── Play Console edge-to-edge 검사 ──────────────────────────────────────
# Play는 난독화된 DEX를 그대로 본다(경고 위치가 "a3.b.r"처럼 난독화 이름으로 찍힌다).
#
# 1) "일부 사용자에게는 더 넓은 화면이 표시되지 않을 수 있습니다": Play는 권장 API
#    EdgeToEdge.enable() 호출을 찾는데, R8이 이름을 바꾸거나 호출부에 인라인하면 못 찾는다.
#    이름과 호출을 그대로 남긴다.
-keep class androidx.activity.EdgeToEdge {
    public static *** enable(...);
}
# 이름만 남기면 부족했다. 1.0.12는 enable이 남았는데도 같은 경고를 받았는데, 매개변수 타입이
# 난독화돼 서명이 enable(Landroidx/activity/q;Landroidx/activity/j0;…)로 바뀌어 있었다.
# Play가 enable(ComponentActivity, SystemBarStyle…) 서명으로 찾는다고 보고 타입 이름도 고정한다.
-keepnames class androidx.activity.ComponentActivity
-keepnames class androidx.activity.SystemBarStyle
#
# 2) "지원 중단된 LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES": androidx의 EdgeToEdgeApi28이
#    Android 9~10에서만 쓰는 값이다. minSdk가 24일 때는 R8이 그 대입(API 28 필드)을 합성 클래스
#    (…$$ExternalSyntheticApiModelOutline)로 빼냈고, 그 클래스가 androidx 밖 패키지(a3)에 떨어져
#    Play가 앱 코드로 보고 경고했다. androidx 안의 같은 종류 호출(setStatusBarColor 등)은 경고되지
#    않는다. minSdk를 28로 올려 빼내기가 없어졌고, 여기서 클래스 이름까지 고정해 대입이
#    androidx.activity.EdgeToEdgeApi28 안에 그대로 남게 한다.
-keep class androidx.activity.EdgeToEdgeApi28 { *; }

# ── Capacitor 플러그인 어노테이션 ───────────────────────────────────────
# Capacitor는 @CapacitorPlugin(permissions = @Permission(...))을 런타임에 리플렉션으로 읽어 플러그인
# 권한을 확인·요청한다. 어노테이션 객체는 런타임이 만들어 주고 코드에는 구현 클래스가 없어서, R8이
# "만들어질 수 없는 타입"으로 보고 getAnnotation 결과를 늘 null로 취급했다. 그래서 1.0.9~1.0.12
# 릴리스 빌드에서 권한 확인 반복문(Bridge.getPermissionStates·Plugin.getPermissionStringsForAliases)이
# 통째로 지워졌고, Android 13+에서 FirebaseMessaging.checkPermissions는 빈 값으로 풀리고
# requestPermissions는 OS 팝업 없이 멈췄다(푸시 토큰 미등록).
# 어노테이션 타입을 고정해 R8이 null로 가정하지 못하게 한다.
# 확인법: 빌드 후 mapping.txt에서 "Bridge.getPermissionStates(com.getcapacitor.Plugin)"의 원본 줄 번호에
# 1224~1262(어노테이션 반복문)가 남아 있어야 한다.
-keep @interface com.getcapacitor.annotation.** { *; }
-keep @interface com.getcapacitor.PluginMethod { *; }
-keep @interface com.getcapacitor.NativePlugin { *; }
