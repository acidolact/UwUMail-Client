import { describe, expect, it, vi } from "vitest";
import { BackendError, TransferError } from "./backend";
import { demoTransfer } from "./demo-transfer";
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
