package com.runrace.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.widget.Button
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity

/**
 * Health Connect 권한 근거(개인정보 처리 안내) 화면.
 *
 * <p>Health Connect는 권한 화면의 "개인정보처리방침" 링크를 누르면 이 화면을 연다. 이 화면이 없으면
 * Health Connect가 권한 요청 자체를 띄우지 않는다. Android 13 이하는
 * {@code androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE}, Android 14 이상은
 * {@code VIEW_PERMISSION_USAGE}(activity-alias)로 들어온다 — AndroidManifest 참고.
 */
class HealthPermissionsRationaleActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // MainActivity와 같이 Android 14 이하에서도 edge-to-edge로 그린다(Android 15+는 이미 강제).
        // 시스템 바 영역은 레이아웃 루트의 fitsSystemWindows가 피한다. 테마가 늘 라이트라 다크 모드에서도
        // 아이콘을 어둡게 고정한다 — auto 스타일이면 다크 모드에서 흰 배경 위 흰 아이콘이 된다.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(
                Color.argb(0xe6, 0xFF, 0xFF, 0xFF),
                Color.argb(0x80, 0x1b, 0x1b, 0x1b),
            ),
        )
        setContentView(R.layout.activity_health_permissions_rationale)
        setTitle(R.string.hc_rationale_title)
        findViewById<Button>(R.id.hc_rationale_privacy).setOnClickListener {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(getString(R.string.hc_privacy_url))))
            } catch (e: ActivityNotFoundException) {
                // 브라우저가 없는 기기 — 화면의 안내문만으로도 필요한 내용은 다 담겨 있다.
            }
        }
        findViewById<Button>(R.id.hc_rationale_close).setOnClickListener { finish() }
    }
}
