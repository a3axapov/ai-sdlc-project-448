import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSimulator } from "./index";
import type { GrantResult } from "./index";
import { exportConfig } from "./config-file";
import { STORAGE_KEY } from "./storage";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ["Europe/Moscow", "2026-03-02T09:00"],
  ["Europe/Berlin", "2026-03-02T07:00"],
])("начинает проверку с местной минуты в зоне %s", (zone, localTime) => {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-02T06:00:42Z"));
  const { result, rerender } = renderHook(useSimulator);

  expect(result.current.evaluationTime).toBe(localTime);
  expect(result.current.checkAccess("anna", "ledger")?.granted).toBe(true);

  for (const invalid of ["", "2026-02-30T09:00", "2026-03-02T09:00:30"]) {
    act(() => result.current.setEvaluationTime(invalid));
    rerender();
    expect(result.current.evaluationTime).toBe(invalid);
    expect(result.current.checkAccess("anna", "ledger")).toBeNull();
  }
});

it.each([
  ["Europe/Moscow", "2026-03-02T09:00", "2026-03-02T10:00"],
  ["Europe/Berlin", "2026-03-02T07:00", "2026-03-02T08:00"],
])("проверяет один и тот же интервал на местных часах в зоне %s", (zone, startsAt, expiresAt) => {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-02T05:59:42Z"));
  const { result, rerender } = renderHook(useSimulator);
  act(() =>
    expect(
      result.current.grantPermission({ type: "user", id: "anna" }, "mail", { startsAt, expiresAt }),
    ).toBe("granted"),
  );
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    startsAt: "2026-03-02T06:00:00.000Z",
    expiresAt: "2026-03-02T07:00:00.000Z",
  });
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);

  act(() => result.current.setEvaluationTime(startsAt));
  vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
  rerender();
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(true);

  act(() => result.current.setEvaluationTime(expiresAt));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);
  act(() => result.current.setEvaluationTime("2026-03-02T09:00"));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(zone === "Europe/Moscow");
});

it.each([
  ["2026-03-02T09:00:42Z", "2026-03-02T11:00", "2026-03-02T09:00:00.000Z", "UTC"],
  ["2026-10-25T01:30:42Z", "2026-10-25T03:00", "2026-10-25T01:30:00.000Z", "Europe/Berlin"],
])(
  "при выдаче в %s берёт начало из часов, независимо от момента проверки",
  (now, expiresAt, startsAt, zone) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { result } = renderHook(useSimulator);
    vi.setSystemTime(new Date(now));

    act(() =>
      expect(
        result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt: "",
          expiresAt,
        }),
      ).toBe("granted"),
    );
    expect(result.current.config.permissions.at(-1)).toMatchObject({ startsAt });
    expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);
  },
);

it("различает первое и второе наступление 02:30 при проверке и выдаче", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-25T01:30:42Z"));
  const { result } = renderHook(useSimulator);
  act(() =>
    expect(
      result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
        startsAt: "2026-10-25T02:30",
        expiresAt: "2026-10-25T02:45",
      }),
    ).toBe("granted"),
  );
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    startsAt: "2026-10-25T00:30:00.000Z",
    expiresAt: "2026-10-25T00:45:00.000Z",
  });
  expect(result.current.evaluationTime).toBe("2026-10-25T02:30");
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);

  act(() => result.current.setEvaluationTime("2026-10-25T02:30"));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(true);
  act(() => result.current.setEvaluationTime("2026-03-29T02:30"));
  expect(result.current.checkAccess("anna", "mail")).toBeNull();
});

it("отклоняет ошибочные границы без изменений конфигурации и сохранённой копии", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-29T07:00:42Z"));
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const saved = `\n${exportConfig(config)}`;
  localStorage.setItem(STORAGE_KEY, saved);

  const cases: [string, string, GrantResult][] = [
    ["2026-03-29T09:00", "", "missing-expiry"],
    ["2026-03-29T02:30", "2026-03-29T10:00", "invalid-time"],
    ["2026-03-29T09:00", "2026-02-30T09:00", "invalid-time"],
    ["2026-03-29T09:00", "2026-03-29T09:00", "invalid-order"],
    ["2026-03-29T10:00", "2026-03-29T09:00", "invalid-order"],
    ["", "2026-03-29T09:00", "invalid-order"],
    ["", "2026-03-29T08:59", "invalid-order"],
  ];
  for (const [startsAt, expiresAt, expected] of cases) {
    act(() =>
      expect(
        result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt,
          expiresAt,
        }),
      ).toBe(expected),
    );
    expect(result.current.config).toEqual(config);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  }
});

it("проверяет все записи импорта до замены существующей конфигурации", () => {
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const saved = `\n${exportConfig(config)}`;
  localStorage.setItem(STORAGE_KEY, saved);
  const broken = {
    version: 2,
    ...config,
    permissions: [
      { ...config.permissions[0], startsAt: "2026-03-02T06:00:00.000Z" },
      {
        ...config.permissions[1],
        startsAt: "2026-03-02T06:00:00.000Z",
        expiresAt: "2026-03-02T06:00:00.000Z",
      },
      config.permissions[2],
    ],
  };

  act(() =>
    expect(result.current.importJson(JSON.stringify(broken))).toEqual({
      ok: false,
      errors: [
        expect.stringMatching(/^permissions\[0\]: /),
        expect.stringMatching(/^permissions\[1\]: /),
      ],
    }),
  );
  expect(result.current.config).toEqual(config);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});

it("отбирает сотрудников по любому членству в выбранной группе", () => {
  const { result } = renderHook(useSimulator);
  const config = {
    groups: [
      { id: "studio", name: "Северная" },
      { id: "support", name: "Поддержка" },
    ],
    users: [
      { id: "anna", name: "Анна", groupIds: ["support", "studio"] },
      { id: "boris", name: "Борис", groupIds: ["support"] },
      { id: "vera", name: "Вера", groupIds: ["studio"] },
      { id: "oleg", name: "Олег", groupIds: [] },
    ],
    services: [],
    permissions: [],
  };
  act(() => {
    expect(result.current.importJson(exportConfig(config))).toEqual({ ok: true });
  });
  act(() => result.current.selectGroup("studio"));

  expect(result.current.visibleUsers.map((user) => user.id)).toEqual(["anna", "vera"]);

  act(() => result.current.selectGroup(""));

  expect(result.current.visibleUsers.map((user) => user.id)).toEqual([
    "anna",
    "boris",
    "vera",
    "oleg",
  ]);
});
