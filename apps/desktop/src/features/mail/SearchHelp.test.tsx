import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import { i18n } from "@/i18n";
import { ReaderToolbar } from "../shell/MailToolbar";

// jsdom paints nothing: these check the classes that decide what lies on top and how wide the popup gets.

/** Classes that give an element its own layer, so a popup inside it can't rise above what comes later. */
const OWN_LAYER =
  /(^|:)-?(z-|translate-|rotate-|scale-|transform|opacity-|blur|backdrop-|filter|isolate|will-change-|mix-blend-|animate-|contain-|sticky$|fixed$)/;
const POSITIONED = ["absolute", "relative", "fixed", "sticky"];

function openHelp() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReaderToolbar searchInTitleBar={false} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search tips" }));
  const menu = screen.getByRole("menu");
  const toolbar = menu.closest("header")!;
  const ancestors: HTMLElement[] = [];
  for (let node = menu.parentElement!; node !== toolbar; node = node.parentElement!) ancestors.push(node);
  return { menu, toolbar, ancestors: [...ancestors, toolbar] };
}

describe("the search help popup", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(cleanup);

  it("lies above the toolbar: nothing around it has a layer of its own", () => {
    const { menu, ancestors } = openHelp();
    expect([...menu.classList]).toEqual(expect.arrayContaining(["z-[var(--uwu-z-menu)]", "bg-surface"]));
    expect(ancestors.flatMap((node) => [...node.classList].filter((name) => OWN_LAYER.test(name)))).toEqual([]);
  });

  it("is placed against the whole search field and never wider than it", () => {
    const { menu, ancestors } = openHelp();
    const wrapper = menu.parentElement!;
    expect([...wrapper.classList]).toEqual(
      expect.arrayContaining(["static!", "pointer-events-auto", "[&>[role=menu]]:max-w-[min(360px,100%)]"]),
    );
    const box = ancestors.slice(1).find((node) => POSITIONED.some((name) => node.classList.contains(name)))!;
    expect([...box.classList]).toEqual(expect.arrayContaining(["pointer-events-none", "absolute", "inset-0"]));
    expect(box.parentElement!.querySelector("input[type=search]")).toBeTruthy();
  });

  it("adds the chosen operator to the search and keeps the buttons clickable", () => {
    openHelp();
    fireEvent.click(screen.getAllByRole("menuitem")[0]!);
    expect(screen.queryByRole("menu")).toBeNull();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("from:");
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear.classList.contains("pointer-events-auto")).toBe(true);
  });

  it("puts the search and the write button side by side, and no search in the title-bar case", () => {
    const { toolbar } = openHelp();
    expect(toolbar.tagName).toBe("HEADER");
    expect(toolbar.querySelector(".uwu-capsule")).toBeTruthy();
    cleanup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReaderToolbar searchInTitleBar />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Write" })).toBeTruthy();
  });
});
