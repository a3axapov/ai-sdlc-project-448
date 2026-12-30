import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
    await screen.findByTestId("import-status");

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

    await pick("Анна Белова", "Почта");
    checkAt("2026-03-13T00:00");
    expect(sources()).toEqual([direct, direct, group]);
    await events.click(screen.getByTestId("permission-revoke-p6"));
    expect(sources()).toEqual([direct, group]);
    await events.click(screen.getByTestId("permission-revoke-p5"));
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(sources()).toEqual([direct]);
    await pick("Борис Каримов", "Почта");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    checkAt("2026-03-12T23:59");
    expect(sources()).toEqual([group]);

    await pick("Анна Белова", "Почта");
    expect(sources()).toEqual([direct, direct, group]);
    checkAt("2026-03-13T00:00");
    await events.click(screen.getByTestId("permission-revoke-p7"));
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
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
  });

  it("предлагает выбрать сотрудника и сервис до расчёта", () => {
    renderApp();

    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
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
  });
});
