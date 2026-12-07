// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import useSWR, { SWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { afterEach, expect, it } from "vitest";
import { dropDataWithoutKey } from "@/lib/swrNullKeyMiddleware";

afterEach(() => cleanup());

function Probe({ uid, log }: { uid: string | null; log: unknown[] }) {
  const me = useSWR(uid ? ["me", uid] : null, async () => ({ nickname: "행복한늑대" }), { keepPreviousData: true });
  const races = useSWRInfinite((i) => (uid ? ["races", uid, i] : null), async () => ["race-1"], {
    keepPreviousData: true,
  });
  log.push([me.data?.nickname ?? null, races.data?.[0]?.[0] ?? null]);
  return null;
}

function withConfig(children: React.ReactNode) {
  return <SWRConfig value={{ provider: () => new Map(), use: [dropDataWithoutKey] }}>{children}</SWRConfig>;
}

it("로그아웃으로 키가 없어지면 keepPreviousData여도 이전 계정 데이터를 돌려주지 않는다", async () => {
  const log: unknown[] = [];
  const view = render(withConfig(<Probe uid="a" log={log} />));
  await waitFor(() => expect(log.at(-1)).toEqual(["행복한늑대", "race-1"]));

  view.rerender(withConfig(<Probe uid={null} log={log} />));
  expect(log.at(-1)).toEqual([null, null]);
});
