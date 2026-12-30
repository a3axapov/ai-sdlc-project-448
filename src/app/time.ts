import type { PermissionInterval } from "../domain/model";

const pad = (part: number): string => String(part).padStart(2, "0");

export const formatLocalMinute = (at: Date): string => {
  const year = at.getFullYear();
  const localYear = year < 0 ? `-${String(-year).padStart(4, "0")}` : String(year).padStart(4, "0");
  return `${localYear}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

/** Нативная форма без пояса читается в местной зоне на дату события. */
export const parseLocalMinute = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || value.startsWith("0000")) {
    return null;
  }
  // Date выбирает первое наступление повторяющейся минуты и сдвигает минуты
  // из пропуска. Обратная проверка отклоняет сдвиг и невозможные даты.
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && formatLocalMinute(at) === value ? at : null;
};

export const currentMinute = (): Date => new Date(Math.floor(Date.now() / 60_000) * 60_000);

export const formatLocalInstant = (value: string): string => {
  const at = new Date(value);
  const minute = formatLocalMinute(at).replace("T", " ");
  const seconds = at.getSeconds();
  const milliseconds = at.getMilliseconds();
  if (milliseconds) {
    return `${minute}:${pad(seconds)}.${String(milliseconds).padStart(3, "0")}`;
  }
  return seconds ? `${minute}:${pad(seconds)}` : minute;
};

export const describePermissionInterval = ({
  startsAt,
  expiresAt,
}: PermissionInterval | { startsAt?: never; expiresAt?: never }): string =>
  startsAt === undefined
    ? ""
    : `с ${formatLocalInstant(startsAt)} до ${formatLocalInstant(expiresAt)}`;
