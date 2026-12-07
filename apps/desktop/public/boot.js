// Before the first paint: font, accent, theme, contrast and motion from the stored settings, so a
// dark app never flashes white and a new one starts in the system font. A stored font is kept.
// Theme, contrast and motion resolve as in @uwusuite/design's bootScript(); an accent that is
// missing or unknown (a stored pink included) is blue, as in src/state/settings.ts. The settings sit
// under `state` because the store persists through zustand. A file of its own, because the CSP allows
// no inline script. The system stack is the package's (lib/fonts SYSTEM_STACK), not a new one.
(function () {
  var system = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif';
  var fontStacks = {
    uwu: '"UwU Sans", ' + system,
    manrope: '"Manrope Variable", ' + system,
    rubik: '"Rubik Variable", ' + system,
    dmsans: '"DM Sans Variable", ' + system,
    system: system,
  };
  var fontTracking = { uwu: "-0.008em", manrope: "-0.004em", rubik: "0em", dmsans: "-0.004em", system: "0em" };
  var r = document.documentElement;
  r.style.setProperty("--font-ui", system);
  r.style.setProperty("--tracking-ui", "0em");
  r.dataset.font = "system";
  try {
    var stored = JSON.parse(localStorage.getItem("uwumail.settings") || "{}");
    var s = (stored && stored.state) || {};
    if (fontStacks[s.font]) {
      r.style.setProperty("--font-ui", fontStacks[s.font]);
      r.style.setProperty("--tracking-ui", fontTracking[s.font]);
      r.dataset.font = s.font;
    }
    var m = function (q) {
      return matchMedia(q).matches;
    };
    var a = s.accent;
    r.dataset.accent = ["neutral", "blue", "teal", "violet"].indexOf(a) >= 0 ? a : "blue";
    var t = s.theme || "system";
    r.dataset.theme = t === "system" ? (m("(prefers-color-scheme: dark)") ? "dark" : "light") : t;
    var c = s.contrast || "system";
    r.dataset.contrast = c === "system" ? (m("(prefers-contrast: more)") ? "high" : "normal") : c;
    var o = s.motion || "system";
    r.dataset.motion =
      o === "system" ? (m("(prefers-reduced-motion: reduce)") ? "reduced" : "full") : o === "on" ? "full" : "reduced";
  } catch (e) {}
})();
