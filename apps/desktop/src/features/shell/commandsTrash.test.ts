import { QueryClient } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "@/state/ui";
import { buildCommands } from "./commands";

const trashThreads = vi.hoisted(() =>
  vi.fn<(client: unknown, ids: string[], load: () => Promise<unknown>) => Promise<boolean>>(() =>
    Promise.resolve(true),
  ),
);
vi.mock("@/lib/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queries")>()),
  trashThreads,
}));

const t = (key: string) => key;
const shell = readFileSync(resolve("src/features/shell/MailShell.tsx"), "utf8");

function trashCommand() {
  return buildCommands(new QueryClient(), t).find((command) => command.id === "trash")!;
}

beforeEach(() => {
  trashThreads.mockClear();
  useUi.setState({ selectedThreadId: null, checkedThreadIds: [] });
});

describe("keys of the mail list", () => {
  it("Delete and # both trash", () => {
    expect(trashCommand().keys).toEqual(["#", "Delete"]);
  });

  it("Delete trashes the ticked conversations, also when no mail is open", () => {
    useUi.setState({ checkedThreadIds: ["a", "b"] });
    void trashCommand().run();
    expect(trashThreads).toHaveBeenCalledTimes(1);
    expect(trashThreads.mock.calls[0]?.[1]).toEqual(["a", "b"]);
  });

  it("Delete does nothing when nothing is ticked and no mail is open", () => {
    void trashCommand().run();
    expect(trashThreads).not.toHaveBeenCalled();
  });

  it("the arrows step through the list and Shift with them ticks a range", () => {
    expect(shell).toContain("map.ArrowDown = (event) => {");
    expect(shell).toContain("map.ArrowUp = (event) => {");
    expect(shell).toContain("ui.extendSelection(1)");
    expect(shell).toContain("ui.extendSelection(-1)");
    expect(shell).toContain("ui.selectRelative(1)");
    expect(shell).toContain("ui.selectRelative(-1)");
  });
});
