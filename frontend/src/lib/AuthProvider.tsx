"use client";

import { onAuthStateChanged, type User } from "firebase/auth";
import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import { clearAccessToken, isLoggingOut, noteAuthUser, onLogoutFailed, onLogoutStart } from "./accessToken";
import { auth } from "./firebase";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";
import { setWorkoutInsightsOwner } from "./workoutInsightsStore";

interface AuthState {
  user: User | null;
  loading: boolean;
  /**
   * 이전에 로그인한 적이 있어 곧 user가 복원될 것으로 기대되는 낙관 플래그.
   * 하드 내비게이션·콜드 스타트로 Provider가 재마운트되어 authStateReady를 다시 기다리는 동안,
   * 헤더 등이 스켈레톤 대신 로그인 상태를 미리 표시해 깜빡임을 막는다.
   */
  hint: boolean;
}

/** localStorage key — 앱 재시작 후에도 "이전에 로그인했음"을 기억한다 */
export const AUTH_HINT_KEY = "runrace_logged_in";


/**
 * 로그인 성공 직후, 페이지 이동 전에 호출.
 * 다음 페이지 로드 시 AuthProvider가 loading=true 로 시작해 redirect를 막는다.
 */
export function markLoggedIn() {
  if (typeof window !== "undefined") {
    localStorage.setItem(AUTH_HINT_KEY, "1");
  }
}

/**
 * Firebase 인증 결과를 localStorage에 반영한다(로그인 기록 set/remove).
 * 로그아웃 상태로 확인되면 저장된 자체 JWT도 지운다 — 사용자가 없으면 어떤 요청에도 이전 계정의
 * JWT가 붙지 않게(publicFetch는 user 없이도 저장 JWT를 쓰므로).
 */
function syncAuthHint(user: User | null) {
  setWorkoutInsightsOwner(user?.uid ?? null);
  if (user) {
    localStorage.setItem(AUTH_HINT_KEY, "1");
  } else {
    localStorage.removeItem(AUTH_HINT_KEY);
    clearAccessToken();
  }
}

const AuthContext = createContext<AuthState>({ user: null, loading: true, hint: false });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    // Firebase가 이미 메모리에 초기화돼 있으면(앱 재개·SPA 이동 등 WebView 유지 상황)
    // auth.currentUser를 동기적으로 읽어 authStateReady() 비동기 대기를 건너뛴다.
    // → waitForAuth=false가 즉시 확정돼 상세 화면이 fetch 완료 즉시 뜬다.
    if (typeof window !== "undefined") {
      const current = auth.currentUser;
      if (current) {
        syncAuthHint(current);
        return { user: current, loading: false, hint: false };
      }
    }
    return { user: null, loading: true, hint: false };
  });

  // 페인트 전에 이전 로그인 힌트를 반영 → 인증 복원을 기다리는 동안 로그인 상태를 낙관적으로 표시.
  useIsomorphicLayoutEffect(() => {
    if (localStorage.getItem(AUTH_HINT_KEY) === "1") {
      setState((s) => (s.loading ? { ...s, hint: true } : s));
    }
  }, []);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    // 로그아웃을 시작하는 즉시 사용자 상태를 내린다 — signOut이 끝날 때까지 기다리지 않는다.
    const unsubLogout = onLogoutStart(() => {
      setWorkoutInsightsOwner(null, auth.currentUser?.uid);
      setState({ user: null, loading: false, hint: false });
    });
    // signOut이 실패하면 남아 있는 Firebase 사용자로 되돌려 다시 로그아웃할 수 있게 한다.
    const unsubLogoutFailed = onLogoutFailed(() => {
      const current = auth.currentUser;
      noteAuthUser(current?.uid ?? null);
      syncAuthHint(current);
      setState({ user: current, loading: false, hint: false });
    });

    void auth.authStateReady().then(() => {
      noteAuthUser(auth.currentUser?.uid ?? null);
      const current = isLoggingOut() ? null : auth.currentUser;
      syncAuthHint(current);
      setState({ user: current, loading: false, hint: false });

      unsub = onAuthStateChanged(auth, (u) => {
        // 계정이 바뀌거나 사라지면(다른 탭 포함) 인증 세대를 올린다 — Firebase가 알려 준 그대로 기록.
        noteAuthUser(u?.uid ?? null);
        // 로그아웃 중에 이전 계정으로 다시 알려 와도 무시한다.
        const next = isLoggingOut() ? null : u;
        syncAuthHint(next);
        setState({ user: next, loading: false, hint: false });
      });
    });

    return () => {
      unsub?.();
      unsubLogout();
      unsubLogoutFailed();
    };
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
