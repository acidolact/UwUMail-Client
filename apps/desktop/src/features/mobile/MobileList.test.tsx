import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { MobilePlatform } from "@uwusuite/design";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import { i18n } from "@/i18n";
import { MobileList } from "./MobileList";

// jsdom paints nothing: these check which backgrounds the list asks for, not how they look.
const COVER = ["before:absolute", "before:top-0", "before:h-[calc(var(--uwu-safe-top)+78px)]", "before:bg-m3-surface"];

function show(platform: MobilePlatform, withSearchBar: boolean) {
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MobileList
        platform={platform}
        onBack={() => {}}
        searchBar={withSearchBar ? <div data-testid="search-bar" /> : undefined}
      />
    </QueryClientProvider>,
  );
  return {
    page: container.querySelector(".uwu-screen")!,
    filterRow: screen.getByRole("toolbar").parentElement!,
  };
}

describe("the top of the mail list on a phone", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(cleanup);

  it.each([
    { platform: "android", background: "bg-m3-surface" },
    { platform: "ios", background: "bg-canvas" },
  ] as const)("keeps the filter row opaque on $platform", ({ platform, background }) => {
    const { filterRow } = show(platform, platform === "android");
    expect([...filterRow.classList]).toEqual(expect.arrayContaining(["sticky", "top-0", "z-10", background]));
    expect(filterRow.classList.contains("bg-[inherit]")).toBe(false);
  });

  it("covers the strip around the Android search bar", () => {
    const { page } = show("android", true);
    expect(screen.getByTestId("search-bar")).toBeTruthy();
    expect([...page.classList]).toEqual(expect.arrayContaining(COVER));
  });

  it.each([
    { platform: "android", withSearchBar: false },
    { platform: "ios", withSearchBar: false },
    { platform: "ios", withSearchBar: true },
  ] as const)(
    "leaves the top to the package on $platform (search bar: $withSearchBar)",
    ({ platform, withSearchBar }) => {
      const { page } = show(platform, withSearchBar);
      expect([...page.classList].filter((name) => name.startsWith("before:"))).toEqual([]);
    },
  );
});
