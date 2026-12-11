import type { ReactNode } from "react";

type PageLayoutProps = {
  title?: string;
  /** 제목 텍스트 바로 오른쪽에 붙는 요소(아이콘 버튼 등). 우측 끝 배치는 actions 사용. */
  titleSuffix?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  maxWidth?: "max-w-2xl" | "max-w-md";
  className?: string;
};

export function PageLayout({
  title,
  titleSuffix,
  actions,
  children,
  maxWidth = "max-w-2xl",
  className,
}: PageLayoutProps) {
  return (
    <div
      className={`mx-auto w-full px-5 py-6 sm:px-6 sm:py-8 ${maxWidth}${className ? ` ${className}` : ""}`}
    >
      {(title || actions) ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-center gap-1">
            <h1 className="min-w-0 break-words text-2xl font-bold tracking-[-0.035em] text-ink">{title}</h1>
            {titleSuffix}
          </div>
          {actions ? (
            <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
