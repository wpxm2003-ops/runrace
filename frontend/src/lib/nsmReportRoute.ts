const REPORT_PATH = "/training/report";
const SHARE_PATH = `${REPORT_PATH}/shared`;

export function parseNsmBlockId(value: string | null): number | null {
  if (!value || !/^[1-9][0-9]*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function nsmReportHref(id: number): string {
  return `${REPORT_PATH}/preview?id=${id}`;
}

export function nsmReportShareUrl(origin: string, token: string): string {
  return `${origin}${SHARE_PATH}#${token}`;
}

export function parseNsmReportShareToken(hash: string): string | null {
  return /^#[A-Za-z0-9_-]{43}$/.test(hash) ? hash.slice(1) : null;
}

export function isNsmReportPath(path: string | null): boolean {
  return path === REPORT_PATH || path === `${REPORT_PATH}.html` || !!path?.startsWith(`${REPORT_PATH}/`);
}
