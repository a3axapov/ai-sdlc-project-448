import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportConfig } from "../app/config-file";
import { seedConfig } from "../app/seed";
import { STORAGE_KEY } from "../app/storage";
import { App } from "./App";

const renderApp = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );

const pickAccess = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

const upload = async (text: string) => {
  const file = new File([text], "config.json", { type: "application/json" });
  await userEvent.setup().upload(screen.getByTestId("import-input"), file);
};

const confirmImport = async () => {
  await userEvent.setup().click(await screen.findByTestId("import-confirm"));
  return screen.findByTestId("import-status");
};

const fillTime = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });

afterEach(() => vi.unstubAllEnvs());

describe("досрочный отзыв разрешений", () => {
  const interval = {
    startsAt: "2026-03-05T21:00:00.000Z",
    expiresAt: "2026-03-19T21:00:00.000Z",
  };
  const config = {
    ...seedConfig,
    permissions: [
      ...seedConfig.permissions,
      { ...seedConfig.permissions[0], ...interval, id: "p6" },
      { ...seedConfig.permissions[1], ...interval, id: "p7" },
    ],
  };

  it("оставляет строку, исходный срок и общий момент после одного нажатия", async () => {
    vi.stubEnv("TZ", "Europe/Moscow");
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    const first = renderApp();
    const events = userEvent.setup();
    const field = screen.getByTestId("permission-revoked-at");
    expect(field).toHaveAttribute("type", "datetime-local");
    expect(field).not.toBeRequired();
    expect(screen.getAllByTestId(/^permission-revoke-/)).toHaveLength(2);
    fillTime("permission-revoked-at", "2026-03-13T00:00");
    await events.click(screen.getByTestId("permission-revoke-p6"));

    const row = screen.getByTestId("permission-item-p6");
    expect(screen.getByTestId("permission-message")).toHaveTextContent(/^Разрешение отозвано$/);
    expect(row).toHaveTextContent("с 2026-03-06 00:00 до 2026-03-20 00:00");
    expect(row).toHaveTextContent("Отозвано с 2026-03-13 00:00");
    expect(screen.queryByTestId("permission-revoke-p6")).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-revoke-p7")).toBeInTheDocument();
    expect(field).toHaveValue("2026-03-13T00:00");
    await events.click(screen.getByTestId("permission-revoke-p7"));
    expect(screen.getByTestId("permission-item-p7")).toHaveTextContent(
      "Отозвано с 2026-03-13 00:00",
    );
    first.unmount();
    renderApp();
    expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
      "Отозвано с 2026-03-13 00:00",
    );
    await events.click(screen.getByTestId("permission-remove-p6"));
    expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-item-p7")).toBeInTheDocument();
  });

  it("показывает ошибку отзыва и позволяет независимо выдать разрешение", async () => {
    vi.stubEnv("TZ", "Europe/Berlin");
    const saved = exportConfig(config);
    localStorage.setItem(STORAGE_KEY, saved);
    renderApp();
    const events = userEvent.setup();
    const button = screen.getByTestId("permission-revoke-p6");
    fillTime("evaluation-time", "");
    await events.click(button);
    expect(screen.getByTestId("permission-message")).toHaveTextContent(
      "Укажите допустимое время проверки",
    );
    fillTime("permission-revoked-at", "2026-03-29T02:30");
    await events.click(button);
    expect(screen.getByTestId("permission-message")).toHaveTextContent(
      "Укажите допустимое местное время",
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:vera");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "ledger");
    await events.click(screen.getByTestId("permission-add"));
    expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");
  });

  it("показывает сообщение, если второй клик дошёл до операции до перерисовки", async () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    renderApp();
    fillTime("evaluation-time", "2026-03-13T00:00");
    const button = screen.getByTestId("permission-revoke-p6");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение уже отозвано");
    expect(button).not.toBeInTheDocument();
  });
});

describe("редактирование разрешений", () => {
  it("сбрасывает выбранного получателя и сервис, когда импорт переиспользует ID", async () => {
    renderApp();
    const events = userEvent.setup();
    const recipient = screen.getByTestId("permission-subject-select");
    const service = screen.getByTestId("permission-service-select");
    const grant = screen.getByTestId("permission-add");
    await events.selectOptions(recipient, "user:vera");
    await events.selectOptions(service, "ledger");
    expect(grant).toBeEnabled();

    await upload(
      exportConfig({
        ...seedConfig,
        users: seedConfig.users.map((user) => {
          if (user.id === "vera") return { ...user, id: "boris" };
          if (user.id === "boris") return { ...user, id: "vera" };
          return user;
        }),
      }),
    );
    await confirmImport();

    expect(recipient).toHaveValue("");
    expect(service).toHaveValue("");
    expect(grant).toBeDisabled();
  });

  it.each([
    ["user:boris", "Прямое разрешение", "2026-03-16T00:01"],
    ["group:support", "Группа «Поддержка»", "2026-03-16T00:00"],
  ])("выдаёт временное разрешение %s рядом с постоянным", async (subject, source, after) => {
    vi.stubEnv("TZ", "Europe/Moscow");
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), subject);
    await events.selectOptions(screen.getByTestId("permission-service-select"), "repository");
    expect(screen.getByTestId("permission-starts-at")).toHaveAttribute("type", "datetime-local");
    expect(screen.getByTestId("permission-expires-at")).toHaveAttribute("type", "datetime-local");
    fillTime("permission-starts-at", "2026-03-02T09:00");
    fillTime("permission-expires-at", "2026-03-16T00:00");
    await events.click(screen.getByTestId("permission-add"));
    expect(screen.getByTestId("permission-message").textContent).toBe("Разрешение выдано");
    expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
      "с 2026-03-02 09:00 до 2026-03-16 00:00",
    );

    await pickAccess("Борис Каримов", "Репозиторий");
    const sources = () =>
      Array.from(screen.getByTestId("access-sources").children, (item) => item.textContent);
    fillTime("evaluation-time", "2026-03-15T23:59");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(sources()).toEqual(["Прямое разрешение", source]);

    fillTime("evaluation-time", after);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(sources()).toEqual(["Прямое разрешение"]);

    fillTime("evaluation-time", "2026-03-15T23:59");
    await events.click(screen.getByTestId("permission-remove-p6"));
    expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-item-p3")).toBeInTheDocument();
    expect(sources()).toEqual(["Прямое разрешение"]);
  });

  it("оставляет начало в форме и не выдаёт разрешение без окончания", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Вера Лисицына");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    fillTime("permission-starts-at", "2026-03-02T09:00");
    await events.click(screen.getByTestId("permission-add"));

    expect(screen.getByTestId("permission-message")).toHaveTextContent("Укажите окончание");
    expect(screen.getByTestId("permission-starts-at")).toHaveValue("2026-03-02T09:00");
    expect(screen.getByTestId("permission-expires-at")).toHaveValue("");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
  });

  it("выдаёт разрешение выбранному сотруднику с двоеточием в идентификаторе", async () => {
    vi.stubEnv("TZ", "UTC");
    renderApp();
    const config = {
      ...seedConfig,
      users: [
        { id: "staff", name: "Сотрудник", groupIds: [] },
        { id: "staff:studio", name: "Подрядчик", groupIds: [] },
      ],
      permissions: [],
    };
    await upload(exportConfig(config));
    await confirmImport();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Подрядчик");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    fillTime("permission-starts-at", "2026-03-02T09:00");
    fillTime("permission-expires-at", "2026-03-16T00:00");
    await events.click(screen.getByTestId("permission-add"));
    fillTime("evaluation-time", "2026-03-02T09:00");

    await pickAccess("Подрядчик", "Учёт");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    await pickAccess("Сотрудник", "Учёт");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent("Подрядчик: Учёт");
  });

  it.each([
    ["Europe/Moscow", "2026-03-02 09:00:01.123", "2026-03-02 10:00"],
    ["Europe/Berlin", "2026-03-02 07:00:01.123", "2026-03-02 08:00"],
  ])("показывает сохранённый интервал в зоне %s", (zone, start, end) => {
    vi.stubEnv("TZ", zone);
    const config = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          startsAt: "2026-03-02T06:00:01.123Z",
          expiresAt: "2026-03-02T07:00:00.000Z",
        },
      ],
    };
    const saved = exportConfig(config);
    localStorage.setItem(STORAGE_KEY, saved);
    renderApp();

    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent(`с ${start} до ${end}`);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  });

  it("показывает все разрешения конфигурации", () => {
    renderApp();

    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Борис Каримов");
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Репозиторий");
  });

  it("добавляет разрешение, и расчёт сразу его учитывает", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Вера Лисицына");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    await events.click(screen.getByTestId("permission-add"));
    expect(screen.getByTestId("permission-message").textContent).toBe("Разрешение выдано");
    await pickAccess("Вера Лисицына", "Учёт");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    const item = screen.getByTestId("permission-item-p6");
    expect(within(item).getByText("Вера Лисицына: Учёт", { exact: true })).toBeInTheDocument();
    expect(item).not.toHaveTextContent(/\b\d{4}-\d{2}-\d{2}\b/);
  });

  it("сообщает о повторной выдаче и не создаёт дубль", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Анна Белова");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    await events.click(screen.getByTestId("permission-add"));

    expect(screen.getByTestId("permission-message")).toHaveTextContent("уже выдано");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
  });

  it("удаление одного разрешения сохраняет независимый источник доступа", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p1"));
    await pickAccess("Анна Белова", "Учёт");

    expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
    expect(screen.getByTestId("access-sources")).not.toHaveTextContent("Прямое разрешение");
  });

  it("изменения переживают перезагрузку страницы", async () => {
    const first = renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p3"));
    first.unmount();
    renderApp();

    expect(screen.queryByTestId("permission-item-p3")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(4);
  });
});

describe("импорт конфигурации", () => {
  const imported = {
    ...seedConfig,
    permissions: [seedConfig.permissions[4]],
  };

  it("заменяет конфигурацию целиком и сохраняет её в браузере", async () => {
    renderApp();
    await upload(exportConfig(imported));
    await confirmImport();

    const items = screen.getAllByTestId(/^permission-item-/);
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText(/Поддержка/)).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(imported));
  });

  it("импортирует v1 и даёт прежние источники в разные моменты", async () => {
    renderApp();
    await upload(JSON.stringify({ version: 1, ...imported }));
    expect((await confirmImport()).textContent).toBe("Конфигурация заменена");
    await pickAccess("Борис Каримов", "Почта");
    for (const value of ["2026-02-01T10:00", "2026-12-01T10:00"]) {
      fillTime("evaluation-time", value);
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.getByTestId("access-sources").textContent).toBe("Группа «Поддержка»");
    }
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(imported));
  });

  it("ошибки интервалов не меняют список и уже сохранённую конфигурацию", async () => {
    renderApp();
    await upload(exportConfig(imported));
    await confirmImport();
    const texts = () => screen.getAllByTestId(/^permission-item-/).map((item) => item.textContent);
    const before = texts();
    const saved = localStorage.getItem(STORAGE_KEY);
    await upload(
      JSON.stringify({
        version: 2,
        ...seedConfig,
        permissions: [
          seedConfig.permissions[0],
          { ...seedConfig.permissions[1], startsAt: "2026-03-02T06:00:00.000Z" },
          { ...seedConfig.permissions[2], expiresAt: "2026-03-16T00:00:00Z" },
        ],
      }),
    );

    const errors = await screen.findByTestId("import-error");
    expect(errors).toHaveTextContent("permissions[1]");
    expect(errors).toHaveTextContent("permissions[2]");
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(texts()).toEqual(before);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  });

  it("отвергает некорректный файл, показывает причину и не меняет конфигурацию", async () => {
    renderApp();
    const broken = JSON.parse(exportConfig(seedConfig));
    broken.permissions[0].serviceId = "vault";
    await upload(JSON.stringify(broken));

    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      "permissions[0]: нет сервиса «vault»",
    );
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("после ошибки следующий корректный файл принимается и сообщение об ошибке уходит", async () => {
    renderApp();
    await upload("{oops");
    await screen.findByTestId("import-error");
    await upload(exportConfig(imported));

    expect(await screen.findByTestId("import-preview")).toBeInTheDocument();
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  });
});

describe("экспорт конфигурации", () => {
  it("отдаёт текущую конфигурацию для скачивания в формате файла импорта", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p5"));

    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    const expected = {
      ...seedConfig,
      permissions: seedConfig.permissions.slice(0, 4),
    };
    expect(decodeURIComponent(href)).toBe(
      `data:application/json;charset=utf-8,${exportConfig(expected)}`,
    );
    expect(screen.getByTestId("export-link")).toHaveAttribute(
      "download",
      "access-policy-config.json",
    );
  });
});
