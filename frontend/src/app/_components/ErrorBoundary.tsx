"use client";

import { reportClientError } from "@/lib/api";
import { errorBoundaryText } from "@/lib/errorBoundaryText";
import { Component, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { hasError: boolean };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    void reportClientError({
      message: error.message,
      stack: `${error.stack ?? ""}\n\n--- componentStack ---${info.componentStack ?? ""}`,
      kind: "react",
    });
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    // i18n 컨텍스트 없이 렌더될 수 있으므로 저장된 언어·기기 언어로 정적 문구 표에서 고른다.
    const text = errorBoundaryText();
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <div className="text-lg font-semibold text-zinc-900">{text.title}</div>
        <p className="mt-2 text-sm text-zinc-600">{text.body}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 h-11 rounded-xl bg-zinc-900 px-6 text-sm text-white hover:bg-zinc-800"
        >
          {text.retry}
        </button>
      </div>
    );
  }
}
