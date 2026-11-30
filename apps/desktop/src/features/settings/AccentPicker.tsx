import clsx from "clsx";
import { useT } from "@/i18n";
import { ACCENT_SWATCHES, ACCENTS, type Accent } from "@/lib/accent";
import { useResolvedTheme } from "@/lib/theme";
import { Row } from "./Row";

/** Settings → Appearance → Accent color: every choice with a dot in its own color. */
export function AccentPicker({ value, onChange }: { value: Accent; onChange: (accent: Accent) => void }) {
  const { t } = useT();
  const theme = useResolvedTheme();
  return (
    <Row label={t("settings.accent")} description={t("settings.accentDesc")}>
      <div role="radiogroup" aria-label={t("settings.accent")} className="flex flex-wrap gap-2">
        {ACCENTS.map((accent) => (
          <button
            key={accent}
            type="button"
            role="radio"
            aria-checked={value === accent}
            onClick={() => onChange(accent)}
            className={clsx(
              "flex h-9 items-center gap-2 rounded-full border pr-3.5 pl-2.5 text-[13px] font-semibold transition-colors",
              value === accent
                ? "border-pink bg-pink-tint text-pink-ink contrast-high:outline-2 contrast-high:-outline-offset-2 contrast-high:outline-ink"
                : "border-hairline text-ink hover:border-line hover:bg-canvas",
            )}
          >
            <span
              aria-hidden="true"
              className="size-4 shrink-0 rounded-full"
              style={{ backgroundColor: ACCENT_SWATCHES[accent][theme] }}
            />
            {t(`accent.${accent}`)}
          </button>
        ))}
      </div>
    </Row>
  );
}
