"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/AuthProvider";
import { useLocale } from "@/lib/i18n";
import { firstUseAvailable } from "@/lib/firstUseEvents";
import {
  chooseFirstUse, firstUseStorageChanged, observeFirstUseUser,
  refreshFirstUse, useFirstUsePreference,
} from "@/lib/firstUsePreferences";
import { onAccessTokenStored, onLogoutStart } from "@/lib/accessToken";

const copy = {
  ko: ["첫 이용 분석 · 선택", "첫 이용 화면과 버튼 선택, 운동 성공 여부를 분석해 앱을 개선합니다. 위치 좌표와 사진, 이메일은 수집하지 않습니다. 앱을 그대로 이용하거나 설정에서 언제든 철회할 수 있습니다.", "동의", "동의 안 함", "동의 철회", "동의함", "꺼짐", "연결되면 설정을 다시 확인합니다."],
  en: ["First-use analytics · optional", "We measure first-use screens, button choices and workout outcomes to improve the app. We collect no coordinates, photos or email. You can continue using the app and withdraw in Settings anytime.", "Allow", "Decline", "Withdraw consent", "Allowed", "Off", "We’ll check your choice again when connected."],
  ja: ["初回利用の分析・任意", "アプリ改善のため、初回利用画面、ボタンの選択、運動の結果を計測します。位置座標、写真、メールは収集しません。そのまま利用でき、設定でいつでも撤回できます。", "同意する", "同意しない", "同意を撤回", "同意済み", "オフ", "接続時に設定を再確認します。"],
  zh: ["首次使用分析（可选）", "我们统计首次使用的页面、按钮选择和运动结果来改进应用。不收集坐标、照片或邮箱。你可以继续使用，并随时在设置中撤回同意。", "同意", "不同意", "撤回同意", "已同意", "已关闭", "联网后将重新确认设置。"],
  es: ["Análisis del primer uso · opcional", "Medimos las pantallas, las opciones elegidas y el resultado del ejercicio para mejorar la app. No recopilamos coordenadas, fotos ni correo. Puedes continuar y retirar el consentimiento en Ajustes cuando quieras.", "Aceptar", "Rechazar", "Retirar consentimiento", "Aceptado", "Desactivado", "Volveremos a comprobar tu elección cuando haya conexión."],
} as const;

export function FirstUseLifecycle() {
  const { user, loading } = useAuth();
  useEffect(() => {
    if (!loading) observeFirstUseUser(user);
  }, [user, loading]);
  useEffect(() => {
    const storage = (event: StorageEvent) => firstUseStorageChanged(event.key);
    const online = () => refreshFirstUse();
    const offToken = onAccessTokenStored(online);
    const offLogout = onLogoutStart(() => observeFirstUseUser(null));
    window.addEventListener("storage", storage);
    window.addEventListener("online", online);
    return () => {
      offToken();
      offLogout();
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", online);
    };
  }, []);
  return null;
}

const control = "min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold";

export function FirstUseConsent({ settings = false, compact = false }: { settings?: boolean; compact?: boolean }) {
  const { locale } = useLocale();
  const { user, loading } = useAuth();
  const [title, description, allow, decline, withdraw, allowed, off, waiting] = copy[locale];
  const state = useFirstUsePreference();
  const available = state.ready && firstUseAvailable();
  if (!settings && (loading || user || !available || state.choice !== null)) return null;
  const actions = (
    <>
      <p className="text-sm text-muted">{description}</p>
      {settings && <p role="status" className="mt-2 text-sm font-semibold">{state.allowed ? allowed : off}</p>}
      {state.pending && <p role="status" className="mt-2 text-sm text-muted">{waiting}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {available && state.choice !== true && <button type="button" className={control}
          onClick={() => chooseFirstUse(true)}>{allow}</button>}
        {(!settings || state.choice !== false) && <button type="button" className={control}
          onClick={() => chooseFirstUse(false)}>{settings ? withdraw : decline}</button>}
      </div>
    </>
  );
  if (!settings) return (
    <details className={`min-w-0 break-keep [overflow-wrap:anywhere] ${compact ? "mt-2" : "mb-4 rounded-card border border-line bg-panel px-4 pb-2"}`}>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{title}</summary>
      {actions}
    </details>
  );
  return (
    <section className="mt-4 rounded-card border border-line bg-panel p-4 break-keep [overflow-wrap:anywhere]">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {actions}
    </section>
  );
}
