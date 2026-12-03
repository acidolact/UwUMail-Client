import "@/test/dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SwipeAction } from "@/state/settings";

const haptic = vi.hoisted(() => vi.fn());

vi.mock("@/backend/mobile", () => ({
  nativeMobile: true,
  mobile: { haptic },
}));

const { SwipeRow } = await import("./SwipeRow");

// jsdom lays nothing out: the row is 400 px wide, the window is 1024 px wide (jsdom default).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 400 });
  Element.prototype.setPointerCapture = () => {};
});

const onSwipe = vi.fn();
const onLongPress = vi.fn();
const onClick = vi.fn();

function show(right: SwipeAction = "archive", left: SwipeAction = "trash") {
  render(
    <SwipeRow right={right} left={left} unread={false} onSwipe={onSwipe} onLongPress={onLongPress} selecting={false}>
      <button onClick={onClick}>row</button>
    </SwipeRow>,
  );
  return screen.getByText("row").parentElement as HTMLElement;
}

const touch = (clientX: number, clientY = 100) => ({ pointerId: 1, pointerType: "touch", clientX, clientY });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("SwipeRow", () => {
  it("swipes left from the middle of the screen and runs the left action", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerMove(row, touch(300));
    fireEvent.pointerUp(row, touch(300));
    wait(300);
    expect(onSwipe).toHaveBeenCalledTimes(1);
    expect(onSwipe).toHaveBeenCalledWith("trash");
  });

  it("ignores a swipe that starts at the left edge", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(10));
    fireEvent.pointerMove(row, touch(250));
    expect(row.style.transform).toBe("translateX(0px)");
    fireEvent.pointerUp(row, touch(250));
    wait(300);
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("ignores a swipe that starts at the right edge", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(1020));
    fireEvent.pointerMove(row, touch(780));
    expect(row.style.transform).toBe("translateX(0px)");
    fireEvent.pointerUp(row, touch(780));
    wait(300);
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("swallows the click after a swipe, but not the next tap", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerMove(row, touch(300));
    fireEvent.pointerUp(row, touch(300));
    fireEvent.click(screen.getByText("row"));
    expect(onClick).not.toHaveBeenCalled();
    // The WebView sent no click this time: the next tap must still get through.
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerUp(row, touch(500));
    fireEvent.click(screen.getByText("row"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forgets the swallowed click after a short time", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerMove(row, touch(300));
    fireEvent.pointerUp(row, touch(300));
    wait(400);
    fireEvent.click(screen.getByText("row"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("runs the long press once and does not turn into a swipe afterwards", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    wait(460);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith("medium");
    fireEvent.pointerMove(row, touch(300));
    expect(row.style.transform).toBe("translateX(0px)");
    fireEvent.pointerUp(row, touch(300));
    wait(300);
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("swallows the click after a long press even when the finger stays down for long", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    wait(2000);
    fireEvent.pointerUp(row, touch(500));
    fireEvent.click(screen.getByText("row"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("takes the direction from the last point, not from the last render", () => {
    const row = show("archive", "trash");
    fireEvent.pointerDown(row, touch(500));
    act(() => {
      fireEvent.pointerMove(row, touch(300));
      fireEvent.pointerMove(row, touch(700));
      fireEvent.pointerUp(row, touch(700));
    });
    wait(300);
    expect(onSwipe).toHaveBeenCalledTimes(1);
    expect(onSwipe).toHaveBeenCalledWith("archive");
  });

  it("keeps the row away after a swipe and runs the action when the slide ends", () => {
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerMove(row, touch(300));
    fireEvent.pointerUp(row, touch(300));
    expect(row.style.transform).toBe("translateX(-100%)");
    wait(199);
    expect(onSwipe).not.toHaveBeenCalled();
    wait(1);
    expect(onSwipe).toHaveBeenCalledTimes(1);
    wait(1000);
    expect(row.style.transform).toBe("translateX(-100%)");
  });

  it("slides the row back when the action did not go through", async () => {
    onSwipe.mockResolvedValueOnce(false);
    const row = show();
    fireEvent.pointerDown(row, touch(500));
    fireEvent.pointerMove(row, touch(300));
    fireEvent.pointerUp(row, touch(300));
    await act(async () => void vi.advanceTimersByTime(200));
    expect(onSwipe).toHaveBeenCalledTimes(1);
    expect(row.style.transform).toBe("translateX(0px)");
  });

  it("cancels the system context menu", () => {
    const row = show();
    expect(fireEvent.contextMenu(row)).toBe(false);
  });
});
