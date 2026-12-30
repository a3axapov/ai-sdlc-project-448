import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useSimulator } from "./index";
import { exportConfig } from "./config-file";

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
