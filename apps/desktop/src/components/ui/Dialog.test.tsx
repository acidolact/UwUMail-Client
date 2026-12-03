import "@/test/dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHONE_QUERY } from "@/lib/device";
import { useAppLock } from "@/state/lock";
import { Dialog } from "./Dialog";

const originalMatchMedia = window.matchMedia;

/** Makes the window a phone (or a wide screen) for the media query the dialog reads. */
function setPhone(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const marked = () => (window.history.state as { uwuLayer?: boolean } | null)?.uwuLayer === true;

/** The back gesture: the browser leaves the marker entry and tells the page. */
async function goBack() {
  await act(async () => {
    window.history.replaceState(null, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

describe("Dialog", () => {
  beforeEach(() => setPhone(false));

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "");
    window.matchMedia = originalMatchMedia;
    useAppLock.setState({ locked: false });
  });

  it("closes only the inner one on Escape when a dialog is opened from another", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Dialog open onClose={outer} title="Außen">
        <Dialog open onClose={inner} title="Innen">
          <p>Sicher?</p>
        </Dialog>
      </Dialog>,
    );
    const dialog = screen.getByText("Sicher?").closest("dialog")!;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("waits while the app lock covers the window", () => {
    useAppLock.setState({ locked: true });
    render(
      <Dialog open onClose={() => {}} title="Einstellungen">
        <p>Inhalt</p>
      </Dialog>,
    );
    expect(screen.getByText("Inhalt").closest("dialog")!.open).toBe(false);
    useAppLock.setState({ locked: false });
  });

  it("is a layer of the back stack on a phone: going back closes it once", async () => {
    setPhone(true);
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Titel">
        <p>Inhalt</p>
      </Dialog>,
    );
    await waitFor(() => expect(marked()).toBe(true));
    await goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes a dialog opened from another one first when going back", async () => {
    setPhone(true);
    const outer = vi.fn();
    const inner = vi.fn();
    const view = (innerOpen: boolean) => (
      <Dialog open onClose={outer} title="Außen">
        <Dialog open={innerOpen} onClose={inner} title="Innen">
          <p>Sicher?</p>
        </Dialog>
      </Dialog>
    );
    const { rerender } = render(view(false));
    await waitFor(() => expect(marked()).toBe(true));
    rerender(view(true));
    await goBack();
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("is no layer while it is closed", async () => {
    setPhone(true);
    render(
      <Dialog open={false} onClose={() => {}} title="Titel">
        <p>Inhalt</p>
      </Dialog>,
    );
    await act(async () => {});
    expect(marked()).toBe(false);
  });

  it("is no layer on a wide screen", async () => {
    render(
      <Dialog open onClose={() => {}} title="Titel">
        <p>Inhalt</p>
      </Dialog>,
    );
    await act(async () => {});
    expect(marked()).toBe(false);
  });

  it("is no layer while the app lock holds it", async () => {
    setPhone(true);
    useAppLock.setState({ locked: true });
    render(
      <Dialog open onClose={() => {}} title="Titel">
        <p>Inhalt</p>
      </Dialog>,
    );
    await act(async () => {});
    expect(marked()).toBe(false);
  });

  it("is no layer when its owner keeps its own", async () => {
    setPhone(true);
    render(
      <Dialog open onClose={() => {}} backLayer={false} title="Titel">
        <p>Inhalt</p>
      </Dialog>,
    );
    await act(async () => {});
    expect(marked()).toBe(false);
  });
});
