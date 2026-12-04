import { useEffect, useSyncExternalStore } from "react";
import { currentTypePlatform, QUERIES, type ResolvedAppearance, useAppearance, useTypeScale } from "@uwusuite/design";
import type { Accent } from "@/lib/accent";
import { useSettings } from "@/state/settings";

/**
 * Settings → Darstellung → Design, Kontrast and Animationen, resolved against the system by
 * @uwusuite/design and mirrored onto <html data-theme data-contrast data-motion>, where the styles
 * switch, and the accent color onto data-accent (styles/accents.css). public/boot.js does the same
 * before the first paint. Call it once, in App.
 */
export function useApplyTheme(): ResolvedAppearance {
  const theme = useSettings((s) => s.theme);
  const contrast = useSettings((s) => s.contrast);
  const motion = useSettings((s) => s.motion);
  const accent = useAccent();
  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);
  return useAppearance({ theme, contrast, motion });
}

/**
 * Puts the platform's type scale on <html> (data-type, --uwu-type-optical, --uwu-type-scale), so the
 * size tokens and roles of @uwusuite/design follow macOS, iOS or Android and not the Windows scale.
 * The text size setting is not wired yet: the scale is the system's own. Call it once, in App.
 */
export function useApplyTypeScale() {
  const font = useSettings((s) => s.font);
  return useTypeScale({ platform: currentTypePlatform(import.meta.env.TAURI_ENV_PLATFORM), font });
}

function useSystemDark() {
  return useSyncExternalStore(
    (callback) => {
      const media = window.matchMedia(QUERIES.dark);
      media.addEventListener("change", callback);
      return () => media.removeEventListener("change", callback);
    },
    () => window.matchMedia(QUERIES.dark).matches,
  );
}

/** The theme the app shows right now: the setting, or the system's while it is followed. */
export function useResolvedTheme(): "light" | "dark" {
  const setting = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  if (setting === "system") return systemDark ? "dark" : "light";
  return setting;
}

/** The chosen accent, also for what can't read the app's variables, such as a mail's frame (lib/accent). */
export function useAccent(): Accent {
  return useSettings((s) => s.accent);
}
