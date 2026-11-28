import { describe, expect, it, vi } from "vitest";
import { BackendError, TransferError } from "./backend";
import { demoImport, demoPreview, demoTransfer } from "./demo-transfer";
import { TauriBackend, transferError } from "./tauri";

const invoke = vi.fn<(command: string, args?: unknown) => Promise<unknown>>();

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: (command: string, args?: unknown) => invoke(command, args),
}));

describe("the transfer commands", () => {
  it("are called with the choice and the settings", async () => {
    invoke.mockResolvedValue(null);
    const tauri = new TauriBackend();
    const choice = { passwords: true, signatures: false };
    expect(await tauri.transferShow(choice, { theme: "dark" })).toBeNull();
    expect(invoke).toHaveBeenLastCalledWith("transfer_show", { choice, settings: { theme: "dark" } });
    await tauri.transferHide();
    expect(invoke).toHaveBeenLastCalledWith("transfer_hide", undefined);
  });

  it("keep the kind of a transfer error", async () => {
    invoke.mockRejectedValue({ kind: "tooBig" });
    const failed = new TauriBackend().transferShow({ passwords: true, signatures: true }, {});
    await expect(failed).rejects.toBeInstanceOf(TransferError);
    await expect(failed).rejects.toMatchObject({ kind: "tooBig" });
  });

  it("hand any other failure on as the engine's error", () => {
    const error = transferError({ code: "internal", message: "no" });
    expect(error).toBeInstanceOf(BackendError);
    expect(error).not.toBeInstanceOf(TransferError);
    expect(error).toMatchObject({ code: "internal", message: "no" });
  });
});

describe("the demo's transfer", () => {
  it("is made up, with square codes and nothing protected", () => {
    const view = demoTransfer({ passwords: true, signatures: true });
    expect(view.code).toBe("DEMO-DEMO-DEMO-DEMO");
    expect(view.screenProtected).toBe(false);
    expect(view.codes).toHaveLength(3);
    for (const { size, rows } of view.codes) {
      expect(rows).toHaveLength(size);
      for (const row of rows) expect(row).toMatch(new RegExp(`^[01]{${size}}$`));
    }
    expect(new Set(view.codes.map((code) => code.rows.join(""))).size).toBe(3);
    expect(view.notes.map((note) => note.item)).toEqual(["alias", "password"]);
    expect(demoTransfer({ passwords: false, signatures: true }).notes.map((note) => note.item)).toEqual(["alias"]);
  });
});

describe("the commands that receive a transfer", () => {
  it("hand over the scanned text, the typed code, and the preview's number with the choice", async () => {
    invoke.mockResolvedValue(undefined);
    const tauri = new TauriBackend();
    await tauri.transferAddFrame("UWUM1:frame");
    expect(invoke).toHaveBeenLastCalledWith("transfer_add_frame", { text: "UWUM1:frame" });
    await tauri.transferOpen("typed code");
    expect(invoke).toHaveBeenLastCalledWith("transfer_open", { code: "typed code" });
    await tauri.transferImport("number", [0, 2]);
    expect(invoke).toHaveBeenLastCalledWith("transfer_import", { number: "number", chosen: [0, 2] });
    await tauri.transferImport("number", []);
    expect(invoke).toHaveBeenLastCalledWith("transfer_import", { number: "number", chosen: [] });
    await tauri.transferCancel();
    expect(invoke).toHaveBeenLastCalledWith("transfer_cancel", undefined);
  });

  it("hand on what Rust answers", async () => {
    invoke.mockResolvedValue({ received: 1, total: 3 });
    expect(await new TauriBackend().transferAddFrame("frame")).toEqual({ received: 1, total: 3 });
  });

  it.each([
    ["a scanned code", (tauri: TauriBackend) => tauri.transferAddFrame("frame")],
    ["the typed code", (tauri: TauriBackend) => tauri.transferOpen("code")],
    ["the import", (tauri: TauriBackend) => tauri.transferImport("number", [])],
  ])("keep the kind of a transfer error of %s", async (_what, run) => {
    invoke.mockRejectedValue({ kind: "wrongCode" });
    const failed = run(new TauriBackend());
    await expect(failed).rejects.toBeInstanceOf(TransferError);
    await expect(failed).rejects.toMatchObject({ kind: "wrongCode" });
  });

  it("hand on the engine's error, as for a transfer that is no longer open", async () => {
    invoke.mockRejectedValue({ code: "not_found", message: "gone" });
    const failed = new TauriBackend().transferImport("old", []);
    await expect(failed).rejects.toMatchObject({ code: "not_found", message: "gone" });
    await expect(failed).rejects.not.toBeInstanceOf(TransferError);
  });
});

describe("the demo's received transfer", () => {
  it("has a mailbox in each state a person can act on", () => {
    expect(demoPreview().accounts.map((account) => account.state)).toEqual(["new", "needsSignIn", "exists"]);
  });

  it("adds only the new mailbox among the chosen ones", () => {
    const { accounts } = demoImport([2, 1, 0]);
    expect(accounts.map(({ index, state, accountId }) => [index, state, accountId])).toEqual([
      [0, "added", "demo-transfer-0"],
      [1, "needsSignIn", null],
      [2, "exists", null],
    ]);
    expect(accounts[0]?.skippedAliases).toEqual(["miku@example.org"]);
  });

  it("hands on the signatures when nothing is chosen", () => {
    const result = demoImport([]);
    expect(result.accounts).toEqual([]);
    expect(result.signatures).toEqual(demoPreview().signatures);
  });
});
