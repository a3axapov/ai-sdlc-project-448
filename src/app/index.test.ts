import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSimulator } from "./index";
import type { GrantResult, Permission, Simulator } from "./index";
import { exportConfig } from "./config-file";
import { REVISION_KEY, STORAGE_KEY } from "./storage";

const selectImport = (simulator: Simulator, text: string) =>
  simulator.selectImportFile(new File([text], "config.json"));

const applyImport = async (simulator: Simulator, text: string) => {
  const state = await selectImport(simulator, text);
  if (state?.status === "error") {
    return { ok: false, errors: state.errors };
  }
  if (state?.status !== "preview") {
    throw new Error("Файл не готов к подтверждению");
  }
  return simulator.confirmImport(state.preview);
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("согласует выбранный сервис с конфигурацией из другой вкладки", async () => {
  const { result } = renderHook(useSimulator);
  const original = result.current.config;
  const receive = async (text: string) => {
    await act(async () => {
      localStorage.setItem(STORAGE_KEY, text);
      window.dispatchEvent(
        new StorageEvent("storage", { key: STORAGE_KEY, storageArea: localStorage }),
      );
    });
  };
  act(() => result.current.selectService("ledger"));
  await receive(exportConfig({ ...original, permissions: [] }));
  expect(result.current.serviceId).toBe("ledger");
  expect(result.current.checkAccess("anna", "ledger")?.explanation).toEqual([]);

  await receive(
    exportConfig({
      ...original,
      services: original.services.filter(({ id }) => id !== "ledger"),
      permissions: [],
    }),
  );
  expect(result.current.serviceId).toBe("");
  await receive(exportConfig(original));
  expect(result.current.serviceId).toBe("");
});

it("сбрасывает сервис, даже если его вернули до обработки событий двух импортов", async () => {
  const { result: reader } = renderHook(useSimulator);
  const { result: writer } = renderHook(useSimulator);
  const original = writer.current.config;
  const withoutLedger = {
    ...original,
    services: original.services.filter(({ id }) => id !== "ledger"),
    permissions: original.permissions.filter(({ serviceId }) => serviceId !== "ledger"),
  };
  act(() => reader.current.selectService("ledger"));
  const initialConfig = localStorage.getItem(STORAGE_KEY);
  const initialRevision = localStorage.getItem(REVISION_KEY);
  await act(async () => {
    expect(await applyImport(writer.current, exportConfig(withoutLedger))).toEqual({ ok: true });
    const removedConfig = localStorage.getItem(STORAGE_KEY);
    const removedRevision = localStorage.getItem(REVISION_KEY);
    expect(await applyImport(writer.current, exportConfig(original))).toEqual({ ok: true });
    const restoredConfig = localStorage.getItem(STORAGE_KEY);
    const restoredRevision = localStorage.getItem(REVISION_KEY);

    for (const [key, oldValue, newValue] of [
      [STORAGE_KEY, initialConfig, removedConfig],
      [REVISION_KEY, initialRevision, removedRevision],
      [STORAGE_KEY, removedConfig, restoredConfig],
      [REVISION_KEY, removedRevision, restoredRevision],
    ]) {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key,
          oldValue,
          newValue,
          storageArea: localStorage,
        }),
      );
    }
  });

  expect(reader.current.config.services).toEqual(original.services);
  expect(reader.current.serviceId).toBe("");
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
])(
  "проверяет один и тот же интервал на местных часах в зоне %s",
  async (zone, startsAt, expiresAt) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-02T05:59:42Z"));
    const { result, rerender } = renderHook(useSimulator);
    await act(async () =>
      expect(
        await result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt,
          expiresAt,
        }),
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
  },
);

it.each([
  ["2026-03-02T09:00:42Z", "2026-03-02T11:00", "2026-03-02T09:00:00.000Z", "UTC"],
  ["2026-10-25T01:30:42Z", "2026-10-25T03:00", "2026-10-25T01:30:00.000Z", "Europe/Berlin"],
])(
  "при выдаче в %s берёт начало из часов, независимо от момента проверки",
  async (now, expiresAt, startsAt, zone) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { result } = renderHook(useSimulator);
    vi.setSystemTime(new Date(now));

    await act(async () =>
      expect(
        await result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt: "",
          expiresAt,
        }),
      ).toBe("granted"),
    );
    expect(result.current.config.permissions.at(-1)).toMatchObject({ startsAt });
    expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);
  },
);

it("различает первое и второе наступление 02:30 при проверке и выдаче", async () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-25T01:30:42Z"));
  const { result } = renderHook(useSimulator);
  await act(async () =>
    expect(
      await result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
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

it("отклоняет ошибочные границы без изменений конфигурации и сохранённой копии", async () => {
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
    await act(async () =>
      expect(
        await result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt,
          expiresAt,
        }),
      ).toBe(expected),
    );
    expect(result.current.config).toEqual(config);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  }
});

const temporaryPermission = {
  id: "temporary",
  subject: { type: "user", id: "anna" } as const,
  serviceId: "repository",
  startsAt: "2026-03-12T09:00:00.000Z",
  expiresAt: "2026-03-12T18:00:00.000Z",
};
const localRevocation = "2026-03-12T12:00:00.000Z";

it.each([
  [localRevocation, "2026-03-12T15:00:00.000Z", localRevocation],
  ["2026-03-12T15:00:00.000Z", localRevocation, localRevocation],
  ["9999-12-31T23:59:59.999Z", "+010000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"],
  ["+010000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z", "9999-12-31T23:59:59.999Z"],
])("выбирает более ранний отзыв: локальный %s, файловый %s", async (local, file, expected) => {
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  await act(async () => {
    await applyImport(
      result.current,
      exportConfig({ ...config, permissions: [{ ...temporaryPermission, revokedAt: local }] }),
    );
    await applyImport(
      result.current,
      exportConfig({ ...config, permissions: [{ ...temporaryPermission, revokedAt: file }] }),
    );
  });
  expect(result.current.config.permissions).toEqual([
    { ...temporaryPermission, revokedAt: expected },
  ]);
});

it.each<{ change: string; permission: Permission }>([
  { change: "ID записи", permission: { ...temporaryPermission, id: "another" } },
  {
    change: "ID субъекта",
    permission: { ...temporaryPermission, subject: { type: "user", id: "boris" } },
  },
  {
    change: "тип субъекта",
    permission: { ...temporaryPermission, subject: { type: "group", id: "anna" } },
  },
  { change: "сервис", permission: { ...temporaryPermission, serviceId: "mail" } },
  {
    change: "начало",
    permission: { ...temporaryPermission, startsAt: "2026-03-12T08:00:00.000Z" },
  },
  {
    change: "окончание",
    permission: { ...temporaryPermission, expiresAt: "2026-03-12T19:00:00.000Z" },
  },
  {
    change: "постоянное разрешение",
    permission: {
      id: temporaryPermission.id,
      subject: temporaryPermission.subject,
      serviceId: temporaryPermission.serviceId,
    },
  },
])("не переносит отзыв на другую запись: $change", async ({ permission }) => {
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const groups = [...config.groups, { id: "anna", name: "Другая группа" }];
  const imported = { ...config, groups, permissions: [permission] };
  await act(async () => {
    await applyImport(
      result.current,
      exportConfig({
        ...config,
        permissions: [{ ...temporaryPermission, revokedAt: localRevocation }],
      }),
    );
    await applyImport(result.current, exportConfig(imported));
  });
  expect(result.current.config).toEqual(imported);
});

it.each(["удаление", "импорт без записи", "чистый профиль"])(
  "применяет разрешение без отзыва, если локальной записи нет: %s",
  async (reason) => {
    vi.stubEnv("TZ", "UTC");
    const { result } = renderHook(useSimulator);
    const file = { ...result.current.config, permissions: [temporaryPermission] };
    if (reason !== "чистый профиль") {
      await act(async () => {
        await applyImport(
          result.current,
          exportConfig({
            ...file,
            permissions: [{ ...temporaryPermission, revokedAt: localRevocation }],
          }),
        );
      });
      await act(async () => {
        if (reason === "удаление") {
          await result.current.removePermission(temporaryPermission.id);
        } else {
          await applyImport(result.current, exportConfig({ ...file, permissions: [] }));
        }
      });
    }
    expect(result.current.config.permissions).not.toContainEqual({
      ...temporaryPermission,
      revokedAt: localRevocation,
    });
    await act(async () => {
      await applyImport(result.current, exportConfig(file));
      result.current.setEvaluationTime("2026-03-12T13:00");
    });
    expect(result.current.config).toEqual(file);
    expect(result.current.checkAccess("anna", "repository")?.granted).toBe(true);
  },
);

it("берёт поля, состав и членство из файла, сохраняя независимый групповой источник", async () => {
  vi.stubEnv("TZ", "UTC");
  const { result } = renderHook(useSimulator);
  const initial = result.current.config;
  const groupPermission = {
    id: "group",
    subject: { type: "group", id: "support" } as const,
    serviceId: "repository",
  };
  const file = {
    ...initial,
    users: initial.users.map((user) =>
      user.id === "anna" ? { ...user, name: "Анна", groupIds: ["support"] } : user,
    ),
    permissions: [groupPermission, temporaryPermission],
  };
  await act(async () => {
    await applyImport(
      result.current,
      exportConfig({
        ...initial,
        permissions: [
          { ...temporaryPermission, revokedAt: localRevocation },
          ...initial.permissions,
        ],
      }),
    );
    await applyImport(result.current, exportConfig(file));
    result.current.setEvaluationTime("2026-03-12T13:00");
  });
  expect(result.current.config).toEqual({
    ...file,
    permissions: [groupPermission, { ...temporaryPermission, revokedAt: localRevocation }],
  });
  expect(result.current.checkAccess("anna", "repository")?.sources).toEqual([
    { kind: "group", permissionId: "group", groupId: "support" },
  ]);
});

it("проверяет все записи импорта до замены существующей конфигурации", async () => {
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const saved = `\n${exportConfig(config)}`;
  localStorage.setItem(STORAGE_KEY, saved);
  const broken = {
    version: 3,
    ...config,
    permissions: [
      { ...config.permissions[0], startsAt: "2026-03-02T06:00:00.000Z" },
      {
        ...config.permissions[1],
        startsAt: "2026-03-02T06:00:00.000Z",
        expiresAt: "2026-03-02T06:00:00.000Z",
      },
      { ...config.permissions[3], revokedAt: "2026-03-02T06:00:00.000Z" },
      config.permissions[2],
    ],
  };

  await act(async () =>
    expect(await applyImport(result.current, JSON.stringify(broken))).toEqual({
      ok: false,
      errors: [
        expect.stringMatching(/^permissions\[0\]: /),
        expect.stringMatching(/^permissions\[1\]: /),
        expect.stringMatching(/^permissions\[2\]: /),
      ],
    }),
  );
  expect(result.current.config).toEqual(config);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});

it("подтверждает проверенные данные, даже если получатель предпросмотра изменил его строку", async () => {
  const { result } = renderHook(useSimulator);
  const file = {
    ...result.current.config,
    permissions: [...result.current.config.permissions, temporaryPermission],
  };
  await act(() => selectImport(result.current, exportConfig(file)));
  const shown = result.current.importState;
  expect(shown.status).toBe("preview");
  if (shown.status !== "preview") {
    throw new Error("Нет предпросмотра проверенного файла");
  }
  const added = shown.preview.rows.find(({ kind }) => kind === "added");
  expect(added).toBeDefined();
  if (added) {
    added.permission.serviceId = "unknown-service";
    added.permission.subject.id = "unknown-subject";
  }

  await act(() => result.current.confirmImport(shown.preview));
  expect(result.current.config).toEqual(file);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(file));
});

it("пересчитывает устаревший предпросмотр до события storage и ждёт нового подтверждения", async () => {
  vi.stubEnv("TZ", "UTC");
  const writer = renderHook(useSimulator);
  const original = exportConfig({
    ...writer.result.current.config,
    permissions: [temporaryPermission],
  });
  await act(() => applyImport(writer.result.current, original));
  const reader = renderHook(useSimulator);
  await act(() => selectImport(reader.result.current, original));
  const { importState, confirmImport } = reader.result.current;
  expect(importState.status).toBe("preview");
  if (importState.status !== "preview") {
    throw new Error("Нет предпросмотра старого файла");
  }
  expect(importState.preview.rows).toEqual([]);
  await act(() =>
    writer.result.current.revokePermission(temporaryPermission.id, "2026-03-12T12:00"),
  );
  const saved = writer.result.current.exportJson();
  const revision = localStorage.getItem(REVISION_KEY);
  expect(reader.result.current.exportJson()).toBe(original);

  const storageBefore = { ...localStorage };
  await act(async () => {
    await Promise.all([confirmImport(importState.preview), confirmImport(importState.preview)]);
  });
  expect({ ...localStorage }).toEqual(storageBefore);
  const updated = reader.result.current.importState;
  expect(updated.status).toBe("preview");
  if (updated.status !== "preview") {
    throw new Error("Нет обновлённого предпросмотра");
  }
  expect(updated.preview.rows).toMatchObject([
    { kind: "kept", permission: { id: temporaryPermission.id, revokedAt: localRevocation } },
  ]);
  await act(() => reader.result.current.confirmImport(updated.preview));
  act(() => reader.result.current.setEvaluationTime("2026-03-12T13:00"));
  expect(reader.result.current.checkAccess("anna", "repository")).toMatchObject({
    granted: false,
    sources: [],
  });
  expect(reader.result.current.exportJson()).toBe(saved);
  expect(JSON.parse(saved).version).toBe(3);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  const updatedRevision = localStorage.getItem(REVISION_KEY);
  expect(updatedRevision).not.toBe(revision);
  // Сохранённый JSON уже совпадает с результатом: событие изменения конфигурации не ожидается.
  expect(JSON.parse(updatedRevision ?? "{}").importId).not.toContain(":");
  expect(renderHook(useSimulator).result.current.exportJson()).toBe(saved);
});

it("отклоняет весь файл с ошибкой и совпадающей записью, не меняя сохранённый отзыв", async () => {
  const { result } = renderHook(useSimulator);
  const file = { ...result.current.config, permissions: [temporaryPermission] };
  await act(() =>
    applyImport(
      result.current,
      exportConfig({
        ...file,
        permissions: [{ ...temporaryPermission, revokedAt: localRevocation }],
      }),
    ),
  );
  const current = result.current.config;
  const saved = localStorage.getItem(STORAGE_KEY);
  const revision = localStorage.getItem(REVISION_KEY);
  const invalid = exportConfig({
    ...file,
    permissions: [
      temporaryPermission,
      { ...temporaryPermission, id: "broken", serviceId: "unknown-service" },
    ],
  });

  await act(async () => {
    expect(await applyImport(result.current, invalid)).toMatchObject({ ok: false });
  });
  expect(result.current.config).toBe(current);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  expect(localStorage.getItem(REVISION_KEY)).toBe(revision);
});

it.each([STORAGE_KEY, REVISION_KEY])(
  "применяет файл с сохранённым отзывом в текущей вкладке при сбое записи %s",
  async (failingKey) => {
    const { result } = renderHook(useSimulator);
    const file = { ...result.current.config, permissions: [temporaryPermission] };
    await act(() =>
      applyImport(
        result.current,
        exportConfig({
          ...file,
          permissions: [{ ...temporaryPermission, revokedAt: localRevocation }],
        }),
      ),
    );
    const saved = localStorage.getItem(STORAGE_KEY);
    const revision = localStorage.getItem(REVISION_KEY);
    const revised = {
      ...file,
      services: [{ id: "repository", name: "Новый репозиторий" }],
    };
    const setItem = Storage.prototype.setItem;
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === failingKey) {
        throw new DOMException("Недостаточно места", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    });
    try {
      await act(async () => {
        expect(await applyImport(result.current, exportConfig(revised))).toMatchObject({
          ok: true,
        });
      });
      expect(result.current.config).toEqual({
        ...revised,
        permissions: [{ ...temporaryPermission, revokedAt: localRevocation }],
      });
      expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
      expect(localStorage.getItem(REVISION_KEY)).toBe(revision);
    } finally {
      writes.mockRestore();
    }
  },
);

it("сохраняет первый отзыв даже при двух вызовах до перерисовки", async () => {
  vi.stubEnv("TZ", "UTC");
  const { result } = renderHook(useSimulator);
  await act(async () => {
    await result.current.grantPermission({ type: "user", id: "vera" }, "ledger", {
      startsAt: "2026-03-02T09:00",
      expiresAt: "2026-03-02T18:00",
    });
  });
  const writes = vi.spyOn(Storage.prototype, "setItem");
  try {
    await act(async () => {
      const { revokePermission } = result.current;
      expect(await revokePermission("p6", "2026-03-02T10:00")).toBe("revoked");
      const saved = localStorage.getItem(STORAGE_KEY);
      expect(await revokePermission("p6", "2026-03-02T15:00")).toBe("already-revoked");
      expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.current.config.permissions.at(-1)).toMatchObject({
      id: "p6",
      revokedAt: "2026-03-02T10:00:00.000Z",
    });
    const exported = result.current.exportJson();
    expect(JSON.parse(exported).version).toBe(3);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
    await act(() => result.current.removePermission("p6"));
    const withoutRevocations = result.current.exportJson();
    expect(JSON.parse(withoutRevocations).version).toBe(2);
    expect(withoutRevocations).not.toContain("revokedAt");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(withoutRevocations);
  } finally {
    writes.mockRestore();
  }
});

it("сохраняет отзывы обеих вкладок и отклоняет повторный отзыв из старой вкладки", async () => {
  vi.stubEnv("TZ", "UTC");
  const first = renderHook(useSimulator);
  const subject = { type: "user", id: "vera" } as const;
  await act(async () => {
    for (const serviceId of ["ledger", "mail"]) {
      expect(
        await first.result.current.grantPermission(subject, serviceId, {
          startsAt: "2026-03-02T09:00",
          expiresAt: "2026-03-02T18:00",
        }),
      ).toBe("granted");
    }
  });
  const second = renderHook(useSimulator);
  await act(async () => {
    const revokeFromSecond = second.result.current.revokePermission;
    expect(await first.result.current.revokePermission("p6", "2026-03-02T10:00")).toBe("revoked");
    expect(await revokeFromSecond("p7", "2026-03-02T15:00")).toBe("revoked");
    expect(await revokeFromSecond("p6", "2026-03-02T15:00")).toBe("already-revoked");
  });

  const reloaded = renderHook(useSimulator);
  expect(reloaded.result.current.config.permissions.slice(-2)).toMatchObject([
    { id: "p6", revokedAt: "2026-03-02T10:00:00.000Z" },
    { id: "p7", revokedAt: "2026-03-02T15:00:00.000Z" },
  ]);
});

it("не применяет действие к другому разрешению с тем же ID после импорта в другой вкладке", async () => {
  vi.stubEnv("TZ", "UTC");
  const first = renderHook(useSimulator);
  await act(async () => {
    expect(
      await first.result.current.grantPermission({ type: "user", id: "vera" }, "ledger", {
        startsAt: "2026-03-02T09:00",
        expiresAt: "2026-03-02T18:00",
      }),
    ).toBe("granted");
  });
  const second = renderHook(useSimulator);
  const { config, removePermission, revokePermission } = second.result.current;
  const replaced = exportConfig({
    ...config,
    users: config.users.map((user) => {
      if (user.id === "vera") return { ...user, id: "boris" };
      if (user.id === "boris") return { ...user, id: "vera" };
      return user;
    }),
    permissions: config.permissions.map((item) =>
      item.id === "p6" ? { ...item, subject: { type: "user", id: "boris" } } : item,
    ),
  });
  const grantFromOldView = second.result.current.grantPermission;
  await act(async () => {
    expect(await applyImport(first.result.current, replaced)).toEqual({ ok: true });
    expect(await revokePermission("p6", "2026-03-02T10:00")).toBe("not-revocable");
    await removePermission("p6");
    expect(await grantFromOldView({ type: "user", id: "vera" }, "mail")).toBe("changed-config");
  });
  expect(second.result.current.exportJson()).toBe(replaced);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(replaced);
});

it("не позволяет устаревшему действию изменить заново выданное разрешение с тем же ID", async () => {
  vi.stubEnv("TZ", "UTC");
  const first = renderHook(useSimulator);
  const grant = () =>
    first.result.current.grantPermission({ type: "user", id: "vera" }, "ledger", {
      startsAt: "2026-03-02T09:00",
      expiresAt: "2026-03-02T18:00",
    });
  await act(grant);
  const second = renderHook(useSimulator);
  const { removePermission, revokePermission } = second.result.current;
  const before = first.result.current.exportJson();
  await act(() => first.result.current.removePermission("p6"));
  await act(grant);
  expect(first.result.current.exportJson()).toBe(before);

  await act(async () => {
    expect(await revokePermission("p6", "2026-03-02T10:00")).toBe("not-revocable");
    await removePermission("p6");
  });
  expect(second.result.current.exportJson()).toBe(before);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
});

it("сохраняет оба удаления разных записей из одного снимка", async () => {
  const { result } = renderHook(useSimulator);
  const { removePermission } = result.current;
  await act(async () => {
    await Promise.all([removePermission("p1"), removePermission("p2")]);
  });
  expect(result.current.config.permissions.map(({ id }) => id)).toEqual(["p3", "p4", "p5"]);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(result.current.exportJson());
});

it("сохраняет удаление, освобождающее место для служебной записи", async () => {
  const { result } = renderHook(useSimulator);
  const saved = result.current.exportJson();
  localStorage.setItem(STORAGE_KEY, saved);
  const setItem = Storage.prototype.setItem;
  const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === REVISION_KEY && this.getItem(STORAGE_KEY) === saved) {
      throw new DOMException("Storage is full", "QuotaExceededError");
    }
    setItem.call(this, key, value);
  });
  try {
    await act(() => result.current.removePermission("p1"));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(result.current.exportJson());
    expect(renderHook(useSimulator).result.current.config.permissions.map(({ id }) => id)).toEqual([
      "p2",
      "p3",
      "p4",
      "p5",
    ]);
  } finally {
    writes.mockRestore();
  }
});

it("сохраняет импорт с исчезнувшим сервисом при прежнем бюджете служебной записи", async () => {
  const { result } = renderHook(useSimulator);
  const original = result.current.config;
  const imported = exportConfig({
    ...original,
    services: original.services.filter(({ id }) => id !== "ledger"),
    permissions: original.permissions.filter(({ serviceId }) => serviceId !== "ledger"),
  });
  localStorage.setItem(STORAGE_KEY, result.current.exportJson());
  const revisionBudget = JSON.stringify({
    importId: "4294967295-4294967295-4294967295-4294967295",
    removals: {},
  }).length;
  const setItem = Storage.prototype.setItem;
  const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === REVISION_KEY && value.length > revisionBudget) {
      throw new DOMException("Storage is full", "QuotaExceededError");
    }
    setItem.call(this, key, value);
  });
  try {
    await act(async () =>
      expect(await applyImport(result.current, imported)).toEqual({ ok: true }),
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBe(imported);
    expect(
      renderHook(useSimulator).result.current.config.services.some(({ id }) => id === "ledger"),
    ).toBe(false);
  } finally {
    writes.mockRestore();
  }
});

it("берёт актуальный момент проверки, только если момент отзыва не введён", async () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-25T01:30:42Z"));
  const { result } = renderHook(useSimulator);
  const subject = { type: "user", id: "vera" } as const;
  for (const serviceId of ["ledger", "mail", "repository"]) {
    await act(async () => {
      expect(
        await result.current.grantPermission(subject, serviceId, {
          startsAt: "2026-10-25T01:00",
          expiresAt: "2026-10-25T04:00",
        }),
      ).toBe("granted");
    });
  }
  const before = result.current.config;
  const saved = localStorage.getItem(STORAGE_KEY);
  await act(async () => {
    expect(await result.current.revokePermission("p6", "2026-03-29T02:30")).toBe("invalid-time");
  });
  expect(result.current.config).toBe(before);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);

  await act(async () => {
    expect(await result.current.revokePermission("p6", "")).toBe("revoked");
    expect(await result.current.revokePermission("p7", "2026-10-25T02:30")).toBe("revoked");
  });
  expect(result.current.config.permissions.slice(-3)).toMatchObject([
    { revokedAt: "2026-10-25T01:30:00.000Z" },
    { revokedAt: "2026-10-25T00:30:00.000Z" },
    { id: "p8" },
  ]);
  const withRevocations = result.current.config;
  const savedWithRevocations = localStorage.getItem(STORAGE_KEY);
  for (const invalid of ["", "2026-03-29T02:30"]) {
    act(() => result.current.setEvaluationTime(invalid));
    await act(async () => {
      expect(await result.current.revokePermission("p8", "")).toBe("invalid-evaluation-time");
    });
    expect(result.current.config).toBe(withRevocations);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(savedWithRevocations);
  }
  act(() => result.current.setEvaluationTime("2026-10-25T03:30"));
  await act(async () => {
    expect(await result.current.revokePermission("p8", "")).toBe("revoked");
  });
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    revokedAt: "2026-10-25T02:30:00.000Z",
  });
});

it("отбирает сотрудников по любому членству в выбранной группе", async () => {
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
  await act(async () => {
    expect(await applyImport(result.current, exportConfig(config))).toEqual({ ok: true });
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
