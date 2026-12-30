import { describe, expect, it } from "vitest";
import { CONFIG_VERSION, exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

const parseWith = (change: (file: Record<string, any>) => void) => {
  const file = JSON.parse(exportConfig(seedConfig));
  change(file);
  return parseConfigFile(JSON.stringify(file));
};

const errorsOf = (result: ReturnType<typeof parseConfigFile>) => (result.ok ? [] : result.errors);

const interval = {
  startsAt: "2026-03-02T06:00:01.123Z",
  expiresAt: "2026-03-16T00:00:00.000Z",
};
const revokedAt = "2026-03-01T22:30:01.456Z";

describe("экспорт и импорт конфигурации", () => {
  it("пишет в файл целочисленную версию формата", () => {
    const file = JSON.parse(exportConfig(seedConfig));

    expect(file.version).toBe(2);
  });

  it("возвращает ту же конфигурацию после экспорта и импорта", () => {
    const result = parseConfigFile(exportConfig(seedConfig));

    expect(result).toEqual({ ok: true, config: seedConfig });
  });

  it("сохраняет точные UTC-границы вместе с разрешениями без границ", () => {
    const config = {
      ...seedConfig,
      permissions: [
        ...seedConfig.permissions,
        { ...seedConfig.permissions[0], id: "p6", ...interval },
      ],
    };

    expect(parseConfigFile(exportConfig(config))).toEqual({ ok: true, config });
  });

  it("выбирает v3 только при наличии отзыва и сохраняет все моменты точно", () => {
    const config = {
      ...seedConfig,
      permissions: [
        ...seedConfig.permissions,
        { ...seedConfig.permissions[0], id: "p6", ...interval, revokedAt },
        { ...seedConfig.permissions[0], id: "p7", ...interval },
        {
          ...seedConfig.permissions[0],
          id: "p8",
          ...interval,
          revokedAt: "2026-03-17T00:00:00.000Z",
        },
      ],
    };
    const text = exportConfig(config);
    expect(JSON.parse(text)).toEqual({ version: 3, ...config });
    expect(parseConfigFile(text)).toEqual({ ok: true, config });
    expect(parseWith((file) => (file.version = 3))).toEqual({ ok: true, config: seedConfig });
    const withoutRevocations = JSON.parse(exportConfig(seedConfig));
    expect(withoutRevocations).toEqual({ version: 2, ...seedConfig });
    expect(withoutRevocations.permissions.every((item: object) => !("revokedAt" in item))).toBe(
      true,
    );
  });

  it.each([1, 0, -1])("читает постоянные разрешения прежней версии %s", (version) => {
    expect(parseWith((file) => (file.version = version))).toEqual({ ok: true, config: seedConfig });
  });

  it("принимает пустую конфигурацию", () => {
    const empty = { users: [], groups: [], services: [], permissions: [] };

    expect(parseConfigFile(exportConfig(empty))).toEqual({ ok: true, config: empty });
  });

  it("игнорирует неизвестные поля, чтобы файлы с будущими необязательными полями читались", () => {
    const result = parseWith((file) => {
      file.exportedBy = "later";
      file.users[0].nickname = "an";
    });

    expect(result).toEqual({ ok: true, config: seedConfig });
  });
});

describe("проверка файла импорта", () => {
  it.each([
    [1, [2, 3]],
    [2, [3]],
  ])("не теряет отзыв при чтении старой версии %s", (version, unsupported) => {
    const result = parseWith((file) => {
      file.version = version;
      Object.assign(file.permissions[1], { ...interval, revokedAt });
    });
    expect(errorsOf(result)).toEqual(
      unsupported.map((required) =>
        expect.stringMatching(new RegExp(`^permissions\\[1\\]: .*версии ${required}`)),
      ),
    );
  });

  it.each([
    ["постоянное разрешение", { revokedAt }],
    ["неполный срок", { startsAt: interval.startsAt, revokedAt }],
    ["null", { ...interval, revokedAt: null }],
    ["нет миллисекунд", { ...interval, revokedAt: "2026-03-02T06:00:00Z" }],
    ["местное время", { ...interval, revokedAt: "2026-03-02T06:00" }],
    ["смещение вместо Z", { ...interval, revokedAt: "2026-03-02T09:00:00.000+03:00" }],
    ["невозможная дата", { ...interval, revokedAt: "2026-02-30T06:00:00.000Z" }],
  ])("указывает индекс ошибки отзыва: %s", (_, fields) => {
    const result = parseWith((file) => {
      file.version = 3;
      Object.assign(file.permissions[1], fields);
    });
    expect(errorsOf(result)).toEqual([expect.stringMatching(/^permissions\[1\]: /)]);
  });
  it.each([
    ["нет конца", { startsAt: interval.startsAt }],
    ["нет начала", { expiresAt: interval.expiresAt }],
    ["null вместо границы", { ...interval, startsAt: null }],
    ["нет миллисекунд", { ...interval, startsAt: "2026-03-02T06:00:00Z" }],
    ["местное время", { ...interval, startsAt: "2026-03-02T06:00" }],
    ["смещение вместо Z", { ...interval, startsAt: "2026-03-02T09:00:00.000+03:00" }],
    ["несуществующая дата", { ...interval, startsAt: "2026-02-30T06:00:00.000Z" }],
    ["равные границы", { ...interval, expiresAt: interval.startsAt }],
    ["конец до начала", { ...interval, expiresAt: "2026-03-01T06:00:00.000Z" }],
  ])("указывает индекс ошибки интервала: %s", (_, fields) => {
    const result = parseWith((file) => Object.assign(file.permissions[1], fields));

    expect(errorsOf(result)).toEqual([expect.stringMatching(/^permissions\[1\]: /)]);
  });

  it("не принимает границы под старой версией формата", () => {
    const result = parseWith((file) => {
      file.version = 1;
      Object.assign(file.permissions[0], { expiresAt: interval.expiresAt });
    });

    expect(errorsOf(result)).toEqual([expect.stringMatching(/^permissions\[0\]: .*версии 2/)]);
  });

  it("отвергает текст, который не разбирается как JSON", () => {
    expect(errorsOf(parseConfigFile("{oops"))).toEqual(["Файл не разбирается как JSON"]);
  });

  it("отвергает корень, который не объект", () => {
    expect(errorsOf(parseConfigFile("[]"))).toEqual(["Файл должен содержать объект конфигурации"]);
    expect(errorsOf(parseConfigFile("null"))).toEqual([
      "Файл должен содержать объект конфигурации",
    ]);
  });

  it("отвергает файл без версии", () => {
    expect(errorsOf(parseWith((file) => delete file.version))).toEqual([
      "Нет поля version с целым числом",
    ]);
  });

  it("отвергает нецелую версию", () => {
    expect(errorsOf(parseWith((file) => (file.version = "1")))).toEqual([
      "Нет поля version с целым числом",
    ]);
  });

  it("отвергает версию новее поддерживаемой", () => {
    expect(CONFIG_VERSION).toBe(3);
    expect(errorsOf(parseWith((file) => (file.version = 4)))).toEqual([
      "Версия формата 4 новее поддерживаемой 3",
    ]);
  });

  it("отвергает отсутствующий список", () => {
    expect(errorsOf(parseWith((file) => delete file.groups))).toEqual([
      "Поле groups должно быть списком",
    ]);
  });

  it("отвергает запись неправильной формы с указанием места", () => {
    expect(errorsOf(parseWith((file) => (file.users[1].name = 5)))).toEqual([
      "users[1]: поле name должно быть непустой строкой",
    ]);
  });

  it("отвергает повтор идентификатора", () => {
    const result = parseWith((file) => (file.services[1].id = "ledger"));

    expect(errorsOf(result)).toContain("services[1]: идентификатор «ledger» уже занят");
  });

  it("отвергает разрешение на несуществующего пользователя", () => {
    const result = parseWith((file) => (file.permissions[0].subject.id = "nobody"));

    expect(errorsOf(result)).toEqual(["permissions[0]: нет пользователя «nobody»"]);
  });

  it("отвергает разрешение на несуществующую группу", () => {
    const result = parseWith((file) => (file.permissions[1].subject.id = "ghosts"));

    expect(errorsOf(result)).toEqual(["permissions[1]: нет группы «ghosts»"]);
  });

  it("отвергает разрешение на несуществующий сервис", () => {
    const result = parseWith((file) => (file.permissions[2].serviceId = "vault"));

    expect(errorsOf(result)).toEqual(["permissions[2]: нет сервиса «vault»"]);
  });

  it("отвергает пользователя в несуществующей группе", () => {
    const result = parseWith((file) => file.users[0].groupIds.push("ghosts"));

    expect(errorsOf(result)).toEqual(["users[0]: нет группы «ghosts»"]);
  });

  it("отвергает неизвестный тип субъекта", () => {
    const result = parseWith((file) => (file.permissions[0].subject.type = "team"));

    expect(errorsOf(result)).toEqual(["permissions[0]: тип субъекта должен быть user или group"]);
  });

  it("собирает все ошибки файла, а не только первую", () => {
    const result = parseWith((file) => {
      file.permissions[0].serviceId = "vault";
      file.permissions[1].subject.id = "ghosts";
    });

    expect(errorsOf(result)).toHaveLength(2);
  });
});
