import clsx from "clsx";
import { useT } from "@/i18n";
import { ACCENT_SWATCHES, ACCENTS, type Accent } from "@/lib/accent";
import { useResolvedTheme } from "@/lib/theme";
import { Row } from "./Row";

/** Drops the sentence about the logo, which no longer has a colour of its own. */
function accentDescription(text: string): string {
  const end = text.indexOf(". ");
  return end === -1 ? text : text.slice(0, end + 1);
}

/** Settings → Appearance → Accent color: every choice with a dot in its own color. */
export function AccentPicker({ value, onChange }: { value: Accent; onChange: (accent: Accent) => void }) {
  const { t } = useT();
  const theme = useResolvedTheme();
  return (
    <Row label={t("settings.accent")} description={accentDescription(t("settings.accentDesc"))}>
      <div role="radiogroup" aria-label={t("settings.accent")} className="flex flex-wrap gap-2">
        {ACCENTS.map((accent) => (
          <button
            key={accent}
            type="button"
            role="radio"
            aria-checked={value === accent}
            onClick={() => onChange(accent)}
            className={clsx(
              "flex h-7 items-center gap-1.5 rounded-md border pr-2.5 pl-2 text-[13px] font-medium transition-colors min-[700px]:font-normal",
              value === accent
                ? "border-pink bg-pink-tint text-pink-ink contrast-high:outline-2 contrast-high:-outline-offset-2 contrast-high:outline-ink"
                : "border-transparent text-ink hover:bg-canvas",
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
