"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { BottomSheet } from "./BottomSheet";
import { SheetHeader } from "./SheetHeader";
import { useLocale } from "@/lib/i18n";

export type SelectOption = {
  value: string;
  label: string;
};

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
      <path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
      <path d="M5 5 15 15M15 5 5 15" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 바텀시트 형태의 단일 선택 목록. title이 있으면 헤더(제목+닫기버튼)를 렌더링하고,
 * 없으면 목록만 보여준다(이 경우 panelClassName이 스크롤/여백을 직접 책임진다).
 */
export function SelectSheet({
  title,
  value,
  options,
  onSelect,
  onClose,
  zIndexClass,
  panelClassName,
  focusSelection = false,
}: {
  title?: string;
  value: string;
  options: SelectOption[];
  onSelect: (value: string) => void;
  onClose: () => void;
  zIndexClass?: string;
  panelClassName: string;
  focusSelection?: boolean;
}) {
  const { t } = useLocale();
  const selectedButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusSelection) selectedButton.current?.focus();
  }, [focusSelection]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
      const edge = event.shiftKey ? buttons.at(0) : buttons.at(-1);
      if (document.activeElement !== edge) return;
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons.at(0))?.focus();
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const selected = choices.findIndex((button) => button === document.activeElement);
    if (selected < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1
      : Math.max(0, Math.min(choices.length - 1, selected + (event.key === "ArrowUp" ? -1 : 1)));
    choices[target]?.focus();
  }

  return (
    <BottomSheet onClose={onClose} zIndexClass={zIndexClass} panelClassName={panelClassName} ariaLabel={title}
      onKeyDown={focusSelection ? onKeyDown : undefined}>
      {title ? (
        <SheetHeader title={title} onClose={onClose} bordered closeLabel={t.close} closeIcon={<CloseIcon />} />
      ) : null}
      <ul role="listbox" aria-label={title} className={title ? "min-h-0 overflow-y-auto overscroll-contain py-2" : undefined}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <li key={option.value}>
              <button
                type="button"
                ref={selected ? selectedButton : null}
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onSelect(option.value);
                  onClose();
                }}
                className={`flex w-full items-center justify-between px-5 py-3 text-left text-sm ${
                  selected ? "font-semibold text-zinc-900" : "text-zinc-700"
                } active:bg-zinc-100`}
              >
                <span className="min-w-0 break-words">{option.label}</span>
                {selected ? <CheckIcon /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </BottomSheet>
  );
}
