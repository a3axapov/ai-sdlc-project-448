import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportConfig } from "../app/config-file";
import type { Config } from "../app";
import { seedConfig } from "../app/seed";
import { STORAGE_KEY } from "../app/storage";
import { App } from "./App";

const renderApp = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );

const pick = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

const optionLabels = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByRole("option")
    .map((option) => option.textContent);

const confirmImport = async () => {
  await userEvent.setup().click(await screen.findByTestId("import-confirm"));
  return screen.findByTestId("import-status");
};

const uploadConfig = (text: string) =>
  userEvent
    .setup()
    .upload(
      screen.getByTestId("import-input"),
      new File([text], "config.json", { type: "application/json" }),
    );

const previewPermissionRows = () =>
  within(screen.getByTestId("import-preview"))
    .queryAllByTestId(/^import-preview-(added|removed|changed|kept)-/)
    .map((row) => row.dataset.testid);

const configWithExtraGroups = {
  ...seedConfig,
  groups: [...seedConfig.groups, { id: "empty", name: "Пустая группа" }],
  users: [
    { ...seedConfig.users[0], groupIds: ["accounting", "support"] },
    ...seedConfig.users.slice(1),
  ],
};

describe("фильтр сотрудников", () => {
  it("при открытии показывает все группы и всех сотрудников", () => {
    renderApp();

    expect(screen.getByTestId("group-filter")).toHaveValue("");
    expect(optionLabels("group-filter")).toEqual([
      "Все группы",
      "Бухгалтерия",
      "Разработка",
      "Поддержка",
    ]);
    expect(
      within(screen.getByTestId("group-filter")).getByRole("option", { name: "Все группы" }),
    ).toHaveAttribute("value", "");
    expect(optionLabels("user-select")).toEqual([
      "Не выбран",
      "Анна Белова",
      "Борис Каримов",
      "Вера Лисицына",
    ]);
  });

  it("показывает только участников группы и восстанавливает полный список", async () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(configWithExtraGroups));
    renderApp();
    const events = userEvent.setup();
    const allUsers = optionLabels("user-select");

    await events.selectOptions(screen.getByTestId("group-filter"), "Поддержка");
    expect(optionLabels("user-select")).toEqual(["Не выбран", "Анна Белова", "Борис Каримов"]);

    await events.selectOptions(screen.getByTestId("group-filter"), "Все группы");
    expect(optionLabels("user-select")).toEqual(allUsers);
  });

  it("показывает только «Не выбран» для пустой группы", async () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(configWithExtraGroups));
    renderApp();

    await userEvent.setup().selectOptions(screen.getByTestId("group-filter"), "Пустая группа");

    expect(optionLabels("user-select")).toEqual(["Не выбран"]);
  });

  it("сохраняет сотрудника, сервис, результат и отдельные источники при фильтрации", async () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(configWithExtraGroups));
    renderApp();
    await pick("Анна Белова", "Учёт");
    const sources = () =>
      Array.from(screen.getByTestId("access-sources").children, (source) => source.textContent);
    const expectedSources = ["Прямое разрешение", "Группа «Бухгалтерия»"];
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(sources()).toEqual(expectedSources);

    await userEvent.setup().selectOptions(screen.getByTestId("group-filter"), "Поддержка");

    expect(screen.getByTestId("user-select")).toHaveValue("anna");
    expect(screen.getByTestId("service-select")).toHaveValue("ledger");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(sources()).toEqual(expectedSources);
  });

  it("сбрасывает исключённого сотрудника и не возвращает его при снятии фильтра", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");
    const events = userEvent.setup();

    await events.selectOptions(screen.getByTestId("group-filter"), "Поддержка");

    expect(screen.getByTestId("user-select")).toHaveValue("");
    expect(screen.getByTestId("service-select")).toHaveValue("ledger");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();

    await events.selectOptions(screen.getByTestId("group-filter"), "Все группы");

    expect(screen.getByTestId("user-select")).toHaveValue("");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
  });

  it.each([
    {
      scenario: "сменился состав выбранной группы",
      groups: seedConfig.groups,
      users: [
        { id: "anna", name: "Анна Белова", groupIds: ["support"] },
        { id: "maria", name: "Мария", groupIds: ["accounting"] },
      ],
      expectedGroup: "accounting",
    },
    {
      scenario: "выбранные группа и сотрудник исчезли",
      groups: [{ id: "support", name: "Поддержка" }],
      users: [{ id: "maria", name: "Мария", groupIds: ["support"] }],
      expectedGroup: "",
    },
  ])("согласует выбор после импорта, если $scenario", async ({ groups, users, expectedGroup }) => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("group-filter"), "Бухгалтерия");
    await pick("Анна Белова", "Учёт");
    const config: Config = { groups, users, services: seedConfig.services, permissions: [] };
    const file = new File([exportConfig(config)], "config.json", { type: "application/json" });

    await events.upload(screen.getByTestId("import-input"), file);
    await confirmImport();

    expect(screen.getByTestId("group-filter")).toHaveValue(expectedGroup);
    expect(optionLabels("group-filter")).toEqual([
      "Все группы",
      ...groups.map((group) => group.name),
    ]);
    expect(optionLabels("user-select")).toEqual(["Не выбран", "Мария"]);
    expect(screen.getByTestId("user-select")).toHaveValue("");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");

    await events.selectOptions(screen.getByTestId("group-filter"), "Все группы");

    expect(optionLabels("user-select")).toEqual(["Не выбран", ...users.map((user) => user.name)]);
    expect(screen.getByTestId("user-select")).toHaveValue("");
  });
});

describe("экран расчёта доступа", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("не меняет доступ, экспорт и хранилище до подтверждения импорта", async () => {
    const config = { ...seedConfig, permissions: [seedConfig.permissions[0]] };
    const imported = exportConfig({ ...config, permissions: [] });
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    renderApp();
    await pick("Анна Белова", "Учёт");
    const events = userEvent.setup();
    const before = { ...localStorage };
    const exportHref = screen.getByTestId("export-link").getAttribute("href");
    const file = new File([imported], "config.json", { type: "application/json" });

    await events.upload(screen.getByTestId("import-input"), file);
    await waitFor(() => {
      expect(
        screen.queryByTestId("import-preview") ?? screen.queryByTestId("import-status"),
      ).toBeInTheDocument();
    });

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("export-link")).toHaveAttribute("href", exportHref);
    expect({ ...localStorage }).toEqual(before);
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.getByTestId("import-preview")).toBeInTheDocument();

    await events.click(screen.getByTestId("import-confirm"));
    expect(await screen.findByTestId("import-status")).toHaveTextContent("Конфигурация заменена");
    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("export-link")).toHaveAttribute(
      "href",
      `data:application/json;charset=utf-8,${encodeURIComponent(imported)}`,
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBe(imported);
  });

  it.each(["отмена", "перезагрузка"])("отбрасывает предпросмотр: %s", async (action) => {
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    const app = renderApp();
    await pick("Анна Белова", "Учёт");
    const before = { ...localStorage };
    const exportHref = screen.getByTestId("export-link").getAttribute("href");
    await uploadConfig(exportConfig({ ...seedConfig, permissions: [] }));
    await screen.findByTestId("import-preview");

    if (action === "отмена") {
      await userEvent.setup().click(screen.getByTestId("import-cancel"));
    } else {
      app.unmount();
      renderApp();
      await pick("Анна Белова", "Учёт");
    }

    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("export-link")).toHaveAttribute("href", exportHref);
    expect({ ...localStorage }).toEqual(before);
  });

  it("показывает ровно различия разрешений, которые применит подтверждение", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:vera");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "mail");
    await events.click(screen.getByTestId("permission-add"));
    await events.click(screen.getByTestId("permission-remove-p5"));
    const imported = exportConfig({
      ...seedConfig,
      permissions: seedConfig.permissions.map((permission) =>
        permission.id === "p3" ? { ...permission, serviceId: "mail" } : permission,
      ),
    });

    await uploadConfig(imported);
    await screen.findByTestId("import-preview");
    expect(previewPermissionRows().sort()).toEqual([
      "import-preview-added-p5",
      "import-preview-changed-p3",
      "import-preview-removed-p6",
    ]);

    await confirmImport();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(imported);
  });

  it("предупреждает об изменении членства и даёт групповой доступ только после подтверждения", async () => {
    renderApp();
    await pick("Вера Лисицына", "Почта");
    const updated = {
      ...seedConfig,
      users: seedConfig.users.map((user) =>
        user.id === "vera" ? { ...user, groupIds: ["development", "support"] } : user,
      ),
    };

    await uploadConfig(exportConfig(updated));
    expect(await screen.findByTestId("import-preview")).toHaveTextContent(
      "Изменятся сотрудники, группы, сервисы или членство в группах.",
    );
    expect(previewPermissionRows()).toEqual([]);
    expect(screen.queryByTestId("import-preview-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");

    await confirmImport();
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Поддержка»");
  });

  it("отличает совпадающий файл от перестановки записей", async () => {
    renderApp();
    await uploadConfig(JSON.stringify({ version: 1, ...seedConfig }));
    expect(await screen.findByTestId("import-preview-empty")).toBeInTheDocument();
    expect(previewPermissionRows()).toEqual([]);
    fireEvent.change(screen.getByTestId("import-input"), { target: { files: [] } });
    expect(screen.getByTestId("import-preview-empty")).toBeInTheDocument();

    const reordered = exportConfig({
      ...seedConfig,
      permissions: seedConfig.permissions.toReversed(),
    });
    await uploadConfig(reordered);
    expect(await screen.findByText("Изменится порядок разрешений.")).toBeInTheDocument();
    expect(screen.queryByTestId("import-preview-empty")).not.toBeInTheDocument();
    expect(previewPermissionRows()).toEqual([]);
    await confirmImport();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(reordered);
  });

  it("различает два момента одного местного времени при переводе часов", async () => {
    vi.stubEnv("TZ", "Europe/Berlin");
    const permission = {
      ...seedConfig.permissions[0],
      startsAt: "2026-10-25T00:30:00.000Z",
      expiresAt: "2026-10-25T04:30:00.000Z",
    };
    const current = { ...seedConfig, permissions: [permission] };
    localStorage.setItem(STORAGE_KEY, exportConfig(current));
    renderApp();

    await uploadConfig(
      exportConfig({
        ...current,
        permissions: [{ ...permission, startsAt: "2026-10-25T01:30:00.000Z" }],
      }),
    );
    const row = await screen.findByTestId("import-preview-changed-p1");
    expect(row).toHaveTextContent("2026-10-25T00:30:00.000Z");
    expect(row).toHaveTextContent("2026-10-25T01:30:00.000Z");
  });

  it("не возвращает старый файл после ошибки или после чтения нового файла", async () => {
    renderApp();
    await uploadConfig(exportConfig(seedConfig));
    await screen.findByTestId("import-preview-empty");

    const delayed = new File([""], "delayed.json");
    let finishReading!: (text: string) => void;
    const read = new Promise<string>((resolve) => {
      finishReading = resolve;
    });
    vi.spyOn(delayed, "text").mockReturnValue(read);
    await userEvent.setup().upload(screen.getByTestId("import-input"), delayed);
    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
    await uploadConfig("{oops");
    await screen.findByTestId("import-error");
    expect(screen.queryByTestId("import-confirm")).not.toBeInTheDocument();

    const latest = exportConfig({ ...seedConfig, permissions: seedConfig.permissions.slice(1) });
    await uploadConfig(latest);
    await screen.findByTestId("import-preview-removed-p1");
    finishReading(exportConfig(seedConfig));
    await read;
    expect(previewPermissionRows()).toEqual(["import-preview-removed-p1"]);
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    await confirmImport();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(latest);
  });

  it("обновляет предпросмотр после выдачи в той же вкладке", async () => {
    renderApp();
    await uploadConfig(exportConfig(seedConfig));
    await screen.findByTestId("import-preview-empty");
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:vera");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "mail");
    await events.click(screen.getByTestId("permission-add"));
    expect(await screen.findByTestId("import-preview-removed-p6")).toBeInTheDocument();
    expect(screen.getByTestId("import-preview")).toHaveTextContent("Конфигурация изменилась");
    expect(screen.getByTestId("permission-item-p6")).toBeInTheDocument();
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    await confirmImport();
    expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
  });

  it("автоповтор Enter не подтверждает обновлённый предпросмотр", async () => {
    const config = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, config);
    renderApp();
    await uploadConfig(exportConfig({ ...seedConfig, permissions: [] }));
    const confirm = await screen.findByTestId("import-confirm");
    const externalChange = exportConfig({
      ...seedConfig,
      permissions: seedConfig.permissions.slice(1),
    });
    localStorage.setItem(STORAGE_KEY, externalChange);
    const before = { ...localStorage };
    const events = userEvent.setup();
    confirm.focus();

    await events.keyboard("{Enter>2/}");
    expect(screen.getByTestId("import-preview")).toHaveTextContent("Конфигурация изменилась");
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect({ ...localStorage }).toEqual(before);

    await events.keyboard("{Enter}");
    expect(await screen.findByTestId("import-status")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").permissions).toEqual([]);
  });

  it.each(["пробел", "указатель"])(
    "не подтверждает предпросмотр, обновлённый между нажатием и отпусканием: %s",
    async (input) => {
      localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
      renderApp();
      await uploadConfig(exportConfig({ ...seedConfig, permissions: [] }));
      const confirm = await screen.findByTestId("import-confirm");
      const events = userEvent.setup();
      confirm.focus();
      if (input === "пробел") {
        await events.keyboard("[Space>]");
      } else {
        await events.pointer({ target: confirm, keys: "[MouseLeft>]" });
      }

      act(() => {
        localStorage.setItem(
          STORAGE_KEY,
          exportConfig({ ...seedConfig, permissions: seedConfig.permissions.slice(1) }),
        );
        window.dispatchEvent(
          new StorageEvent("storage", { key: STORAGE_KEY, storageArea: localStorage }),
        );
      });
      expect(await screen.findByText(/Конфигурация изменилась/)).toBeInTheDocument();
      const before = { ...localStorage };
      if (input === "пробел") {
        await events.keyboard("[/Space]");
      } else {
        await events.pointer({ target: confirm, keys: "[/MouseLeft]" });
      }
      expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
      expect({ ...localStorage }).toEqual(before);

      await events.keyboard("[Space]");
      expect(await screen.findByTestId("import-status")).toBeInTheDocument();
    },
  );

  it("сохраняет отзыв временного разрешения после импорта файла, скачанного до отзыва", async () => {
    vi.stubEnv("TZ", "Europe/Moscow");
    const config: Config = {
      groups: [{ id: "studio", name: "Северная" }],
      users: [{ id: "contractor", name: "Подрядчик", groupIds: ["studio"] }],
      services: [{ id: "repository", name: "Репозиторий" }],
      permissions: [],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    renderApp();
    const events = userEvent.setup();
    const setTime = (field: string, time: string) =>
      fireEvent.change(screen.getByTestId(field), {
        target: { value: `2026-03-12T${time}` },
      });

    await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:contractor");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "repository");
    setTime("permission-starts-at", "09:00");
    setTime("permission-expires-at", "18:00");
    await events.click(screen.getByTestId("permission-add"));
    expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");

    await pick("Подрядчик", "Репозиторий");
    setTime("evaluation-time", "11:00");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");

    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    const exportedJson = decodeURIComponent(href.slice(href.indexOf(",") + 1));
    const file = new File([exportedJson], "access-policy-config.json", {
      type: "application/json",
    });

    setTime("permission-revoked-at", "12:00");
    await events.click(screen.getByTestId(/^permission-revoke-/));
    setTime("evaluation-time", "13:00");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();

    await events.upload(screen.getByTestId("import-input"), file);
    expect(await screen.findByTestId("import-preview-kept-p1")).toBeInTheDocument();
    expect(previewPermissionRows()).toEqual(["import-preview-kept-p1"]);
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    await confirmImport();
    expect(screen.getByTestId("evaluation-time")).toHaveValue("2026-03-12T13:00");

    expect({
      result: screen.getByTestId("access-result").textContent,
      sources: screen.queryByTestId("access-sources")?.textContent ?? null,
    }).toEqual({ result: "Доступа нет", sources: null });
  });

  it("пересчитывает независимые источники до и на границе последовательных отзывов", async () => {
    vi.stubEnv("TZ", "UTC");
    const interval = {
      startsAt: "2026-03-06T00:00:00.000Z",
      expiresAt: "2026-03-20T00:00:00.000Z",
    };
    const config: Config = {
      ...configWithExtraGroups,
      permissions: [
        { ...seedConfig.permissions[4], ...interval },
        { id: "p6", subject: { type: "user", id: "anna" }, serviceId: "mail", ...interval },
        {
          id: "p7",
          subject: { type: "user", id: "anna" },
          serviceId: "mail",
          ...interval,
          expiresAt: "2026-03-18T00:00:00.000Z",
        },
      ],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    renderApp();
    const events = userEvent.setup();
    const checkAt = (value: string) =>
      fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value } });
    const sources = () =>
      within(screen.getByTestId("access-sources"))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    const group = "Группа «Поддержка»";
    const direct = "Прямое разрешение";
    const expectExplanation = (rows: string[][]) => {
      const container = screen.getByTestId("access-explanation");
      const items = within(container).getAllByTestId(/^explanation-item-/);
      expect(items.map((item) => [item.dataset.testid, item.dataset.status])).toEqual(rows);
      expect(container.compareDocumentPosition(screen.getByTestId("access-result"))).toBe(
        Node.DOCUMENT_POSITION_PRECEDING,
      );
      expect(items.filter((item) => item.dataset.status === "active")).toHaveLength(
        screen.queryByTestId("access-sources")?.children.length ?? 0,
      );
    };

    await pick("Анна Белова", "Почта");
    await events.selectOptions(screen.getByTestId("group-filter"), "Бухгалтерия");
    checkAt("2026-03-05T23:59");
    expectExplanation([
      ["explanation-item-p6", "pending"],
      ["explanation-item-p7", "pending"],
      ["explanation-item-p5", "pending"],
    ]);
    expect(screen.getByTestId("explanation-item-p6")).toHaveTextContent(
      "Прямое разрешение — ещё не началось",
    );
    checkAt("2026-03-13T00:00");
    expect(sources()).toEqual([direct, direct, group]);
    expectExplanation([
      ["explanation-item-p6", "active"],
      ["explanation-item-p7", "active"],
      ["explanation-item-p5", "active"],
    ]);
    expect(screen.getByTestId("explanation-item-p5")).toHaveTextContent(
      "Группа «Поддержка» — действует",
    );
    await events.click(screen.getByTestId("permission-revoke-p7"));
    await events.click(screen.getByTestId("permission-revoke-p6"));
    expect(sources()).toEqual([group]);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expectExplanation([
      ["explanation-item-p6", "revoked"],
      ["explanation-item-p7", "revoked"],
      ["explanation-item-p5", "active"],
    ]);
    expect(screen.getByTestId("explanation-item-p6")).toHaveTextContent(
      "Прямое разрешение — отозвано",
    );
    await events.click(screen.getByTestId("permission-revoke-p5"));
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expectExplanation([
      ["explanation-item-p6", "revoked"],
      ["explanation-item-p7", "revoked"],
      ["explanation-item-p5", "revoked"],
    ]);
    expect(screen.getByTestId("explanation-item-p5")).toHaveTextContent(
      "Группа «Поддержка» — отозвано",
    );
    await events.selectOptions(screen.getByTestId("group-filter"), "Все группы");
    await pick("Борис Каримов", "Почта");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expectExplanation([["explanation-item-p5", "revoked"]]);
    checkAt("2026-03-12T23:59");
    expect(sources()).toEqual([group]);

    await pick("Анна Белова", "Почта");
    expect(sources()).toEqual([direct, direct, group]);
    checkAt("2026-03-20T00:00");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expectExplanation([
      ["explanation-item-p6", "expired"],
      ["explanation-item-p7", "expired"],
      ["explanation-item-p5", "expired"],
    ]);
    expect(screen.getByTestId("explanation-item-p6")).toHaveTextContent(
      "Прямое разрешение — истекло",
    );
  });

  it("сразу пересчитывает доступ в первый и последний день по нативному полю времени", async () => {
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-02T08:59:42Z"));
    const config = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[2],
          startsAt: "2026-03-02T09:00:00.000Z",
          expiresAt: "2026-03-16T00:00:00.000Z",
        },
      ],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    renderApp();
    const time = screen.getByTestId("evaluation-time");
    expect(time).toHaveAttribute("type", "datetime-local");
    expect(time).toHaveValue("2026-03-02T08:59");
    await pick("Борис Каримов", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");

    for (const value of ["2026-03-02T09:00", "2026-03-15T23:59"]) {
      fireEvent.change(time, { target: { value } });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    }
    for (const value of ["2026-03-16T00:00", "2026-03-16T00:01"]) {
      fireEvent.change(time, { target: { value } });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    }

    fireEvent.change(time, { target: { value: "" } });
    expect(screen.getByTestId("access-result")).toHaveTextContent(
      "Укажите допустимый момент проверки",
    );
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    const explanation = screen.getByTestId("access-explanation");
    expect(explanation).toHaveTextContent("Укажите допустимый момент проверки");
    expect(within(explanation).queryAllByTestId(/^explanation-item-/)).toHaveLength(0);
    expect(explanation).not.toHaveTextContent("Разрешений для этой пары нет");
    fireEvent.change(time, { target: { value: "2026-03-02T09:00" } });
    expect(screen.getByTestId("explanation-item-p3")).toHaveAttribute("data-status", "active");
  });

  it("предлагает выбрать сотрудника и сервис до расчёта", () => {
    renderApp();

    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
  });

  it("показывает доступ по прямому разрешению", async () => {
    renderApp();
    await pick("Борис Каримов", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  });

  it("показывает доступ по разрешению группы", async () => {
    renderApp();
    await pick("Вера Лисицына", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
  });

  it("показывает прямой и групповой источники вместе", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");

    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
  });

  it("сообщает об отсутствии доступа", async () => {
    renderApp();
    await pick("Вера Лисицына", "Учёт");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    const explanation = screen.getByTestId("access-explanation");
    expect(explanation).toHaveTextContent("Разрешений для этой пары нет");
    expect(within(explanation).queryAllByTestId(/^explanation-item-/)).toHaveLength(0);
  });

  it.each([
    ["08:00", "07:59", "pending", "pending"],
    ["12:00", "11:59", "active", "revoked"],
    ["18:00", "17:59", "active", "expired"],
    ["19:00", "18:59", "expired", "expired"],
  ])(
    "показывает местный момент отзыва %s после его наступления",
    async (revocation, earlier, before, after) => {
      vi.stubEnv("TZ", "Europe/Moscow");
      const permission = {
        ...seedConfig.permissions[2],
        startsAt: "2026-03-02T06:00:00.000Z",
        expiresAt: "2026-03-02T15:00:00.000Z",
        revokedAt: new Date(`2026-03-02T${revocation}:00+03:00`).toISOString(),
      };
      localStorage.setItem(STORAGE_KEY, exportConfig({ ...seedConfig, permissions: [permission] }));
      renderApp();
      await pick("Борис Каримов", "Репозиторий");
      const checkAt = (time: string) =>
        fireEvent.change(screen.getByTestId("evaluation-time"), {
          target: { value: `2026-03-02T${time}` },
        });
      const row = screen.getByTestId("explanation-item-p3");

      checkAt(earlier);
      expect(row).toHaveAttribute("data-status", before);
      expect(row).toHaveTextContent("с 2026-03-02 09:00 до 2026-03-02 18:00");
      expect(row).not.toHaveTextContent("отозвано с");
      checkAt(revocation);
      expect(row).toHaveAttribute("data-status", after);
      expect(row).toHaveTextContent(`отозвано с 2026-03-02 ${revocation}`);
      checkAt("19:01");
      expect(row).toHaveAttribute("data-status", "expired");
      expect(row).toHaveTextContent(`отозвано с 2026-03-02 ${revocation}`);
    },
  );

  it("объясняет импортированные постоянные записи v1 на разных датах", async () => {
    renderApp();
    const file = new File([JSON.stringify({ version: 1, ...seedConfig })], "v1.json");
    await userEvent.setup().upload(screen.getByTestId("import-input"), file);
    expect(await confirmImport()).toHaveTextContent("Конфигурация заменена");
    await pick("Анна Белова", "Учёт");
    for (const value of ["2000-01-01T10:00", "2099-12-31T12:00"]) {
      fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value } });
      const explanation = screen.getByTestId("access-explanation");
      const rows = within(explanation).getAllByTestId(/^explanation-item-/);
      expect(rows.map((row) => row.textContent)).toEqual([
        "Прямое разрешение — действует",
        "Группа «Бухгалтерия» — действует",
      ]);
      expect(rows.map((row) => row.dataset.status)).toEqual(["active", "active"]);
      expect(screen.getByTestId("access-sources").children).toHaveLength(2);
    }
  });

  it("сообщает только об отзывах, изменённых относительно файла, и сбрасывает уведомление", async () => {
    const [first, second, equal, earlier] = seedConfig.permissions
      .slice(0, 4)
      .map((permission) => ({
        ...permission,
        startsAt: "2026-03-12T09:00:00.000Z",
        expiresAt: "2026-03-12T18:00:00.000Z",
      }));
    const revokedAt = "2026-03-12T12:00:00.000Z";
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [first, second, equal, earlier].map((permission) => ({
          ...permission,
          revokedAt,
        })),
      }),
    );
    const file = {
      ...seedConfig,
      permissions: [
        first,
        { ...second, revokedAt: "2026-03-12T15:00:00.000Z" },
        { ...equal, revokedAt },
        { ...earlier, revokedAt: "2026-03-12T10:00:00.000Z" },
      ],
    };
    const reconciled = {
      ...file,
      permissions: [
        { ...first, revokedAt },
        { ...second, revokedAt },
        ...file.permissions.slice(2),
      ],
    };
    renderApp();
    const events = userEvent.setup();
    const upload = (json: string) =>
      events.upload(
        screen.getByTestId("import-input"),
        new File([json], "config.json", { type: "application/json" }),
      );
    const message =
      "Учтены локальные отзывы. Разрешений с добавленным или более ранним отзывом, чем в файле: 2";

    await upload(exportConfig(file));
    await screen.findByTestId("import-preview-kept-p1");
    expect(previewPermissionRows().sort()).toEqual([
      "import-preview-changed-p4",
      "import-preview-kept-p1",
      "import-preview-kept-p2",
    ]);
    await confirmImport();
    expect(await screen.findByText(message)).toBe(screen.getByRole("status"));
    expect(screen.getByTestId("import-status")).toHaveTextContent("Конфигурация заменена");

    await upload(exportConfig(reconciled));
    await confirmImport();
    await waitFor(() =>
      expect(screen.queryByText(/Учтены локальные отзывы/)).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("import-status")).toHaveTextContent("Конфигурация заменена");

    await upload(exportConfig(file));
    await confirmImport();
    await screen.findByText(message);
    await upload(exportConfig({ ...file, services: [] }));
    expect(await screen.findByTestId("import-error")).toBeInTheDocument();
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.queryByText(/Учтены локальные отзывы/)).not.toBeInTheDocument();

    await upload(exportConfig(reconciled));
    expect(await confirmImport()).toBeInTheDocument();
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  });

  it("сбрасывает исчезнувший при импорте сервис и не восстанавливает его сам", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");
    const events = userEvent.setup();
    const upload = async (config: Config) => {
      const file = new File([exportConfig(config)], "config.json", { type: "application/json" });
      await events.upload(screen.getByTestId("import-input"), file);
      expect(await confirmImport()).toHaveTextContent("Конфигурация заменена");
    };

    await upload({ ...seedConfig, permissions: [] });
    expect(screen.getByTestId("service-select")).toHaveValue("ledger");
    expect(screen.getByTestId("access-explanation")).toHaveTextContent(
      "Разрешений для этой пары нет",
    );

    for (const config of [
      {
        ...seedConfig,
        services: seedConfig.services.filter(({ id }) => id !== "ledger"),
        permissions: [],
      },
      seedConfig,
    ]) {
      await upload(config);
      expect(screen.getByTestId("user-select")).toHaveValue("anna");
      expect(screen.getByTestId("service-select")).toHaveValue("");
      expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
      expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
      expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    }
  });
});
