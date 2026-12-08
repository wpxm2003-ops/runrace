"use client";

import Link from "next/link";

const ROW_CLASS =
  "flex w-full items-center justify-between rounded-card border border-line bg-panel px-4 py-3.5 text-left shadow-card transition-colors hover:border-brand/30 hover:bg-brand-soft";

function RowContent({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <>
      <div className="min-w-0">
        <div className="text-base font-semibold text-ink">{title}</div>
        {subtitle ? <div className="mt-0.5 text-xs text-muted">{subtitle}</div> : null}
      </div>
      <span aria-hidden className="shrink-0 text-brand">
        ›
      </span>
    </>
  );
}

/** 우측 › 셰브런으로 다른 화면으로 이동하는 행 버튼. 선택적 부제목(2줄) 지원. */
export function NavRowButton({
  title,
  subtitle,
  onClick,
  className,
}: {
  title: string;
  subtitle?: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${ROW_CLASS}${className ? ` ${className}` : ""}`}
    >
      <RowContent title={title} subtitle={subtitle} />
    </button>
  );
}

/** NavRowButton과 같은 모양의 링크 — 크롤러가 따라갈 수 있는 `<a href>`가 필요한 목록용. */
export function NavRowLink({
  title,
  subtitle,
  href,
  className,
}: {
  title: string;
  subtitle?: string;
  href: string;
  className?: string;
}) {
  return (
    <Link href={href} className={`${ROW_CLASS}${className ? ` ${className}` : ""}`}>
      <RowContent title={title} subtitle={subtitle} />
    </Link>
  );
}
