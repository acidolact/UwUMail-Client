import clsx from "clsx";
import { Icon, type IconProps, ICONS } from "@uwusuite/design";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { mobile } from "@/backend/mobile";
import { LogoSymbol } from "@/components/ui/Logo";
import { useT } from "@/i18n";
import type { SwipeAction } from "@/state/settings";
import { MAIL } from "@/components/ui/MailIcon";

/** Past this share of the row width (but at most THRESHOLD_MAX_PX), letting go runs the action. */
const THRESHOLD = 0.3;
/** On a wide row the distance that arms the action never grows past this many pixels. */
const THRESHOLD_MAX_PX = 96;
/** A quick flick arms the action from this distance on ... */
const FLING_MIN_PX = 40;
/** ... when the finger moves faster than this many pixels per millisecond. */
const FLING_SPEED = 0.5;
/** The speed counts only between two moves at least this many milliseconds apart: closer events are noise. */
const FLING_MIN_DT_MS = 8;
/** Touches this close to the left edge open the drawer instead. */
export const EDGE_ZONE = 28;
const LONG_PRESS_MS = 450;
/** How long a click after a swipe or a long press is thrown away, when the WebView sends one. */
const SWALLOW_MS = 350;
/** How long the row slides out: the transition's `duration-200`. The action runs when it ends. */
const SLIDE_MS = 200;

const LOOKS: Record<Exclude<SwipeAction, "none">, { icon: IconProps["icon"]; className: string }> = {
  read: { icon: MAIL.unread, className: "bg-account-sky" },
  archive: { icon: MAIL.archive, className: "bg-account-mint" },
  spam: { icon: MAIL.junk, className: "bg-account-coral" },
  trash: { icon: MAIL.trash, className: "bg-danger" },
  flag: { icon: MAIL.flag, className: "bg-account-amber" },
  snooze: { icon: MAIL.bell, className: "bg-account-violet" },
};
/** "Spam" in junk takes the mail back out. */
const NOT_SPAM_LOOK = { icon: ICONS.notSpam, className: "bg-account-mint" };

interface SwipeRowProps {
  children: ReactNode;
  /** Runs when swiping right, revealed on the left. */
  right: SwipeAction;
  /** Runs when swiping left, revealed on the right. */
  left: SwipeAction;
  /** The thread is unread, so "read" marks it read instead of unread. */
  unread: boolean;
  /** The thread lies in junk, so "spam" moves it back out. */
  inJunk?: boolean;
  /** A result of `false` (or a rejection) means the action did not go through: the row slides back. */
  onSwipe: (action: Exclude<SwipeAction, "none">) => unknown;
  onLongPress: () => void;
  /** In selection mode taps select and nothing swipes. */
  selecting: boolean;
}

type Gesture = {
  pointerId: number;
  x: number;
  y: number;
  width: number;
  mode: "undecided" | "swipe" | "scroll";
  armed: boolean;
  /** Distance from the start to the last point of the finger. */
  dx: number;
  /** Distance and time (`event.timeStamp`) of the previous move, for the speed of the finger. */
  lastDx: number;
  lastT: number;
};

export function SwipeRow({
  children,
  right,
  left,
  unread,
  inJunk = false,
  onSwipe,
  onLongPress,
  selecting,
}: SwipeRowProps) {
  const { t } = useT();
  const [offset, setOffset] = useState(0);
  const [leaving, setLeaving] = useState<"left" | "right" | null>(null);
  const [armed, setArmed] = useState(false);
  /** Which way the colored underlay shows: it stays until the row has stopped moving. */
  const [under, setUnder] = useState<"left" | "right" | null>(null);
  const underTimer = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const pressTimer = useRef<number | null>(null);
  const swallowClick = useRef(false);
  const swallowTimer = useRef<number | null>(null);

  const clearSwallow = () => {
    if (swallowTimer.current !== null) window.clearTimeout(swallowTimer.current);
    swallowTimer.current = null;
    swallowClick.current = false;
  };

  /** Throws the next click away, but only for a moment: some WebViews send none. */
  const swallowNextClick = () => {
    if (swallowTimer.current !== null) window.clearTimeout(swallowTimer.current);
    swallowClick.current = true;
    swallowTimer.current = window.setTimeout(() => {
      swallowTimer.current = null;
      swallowClick.current = false;
    }, SWALLOW_MS);
  };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (underTimer.current !== null) window.clearTimeout(underTimer.current);
    };
  }, []);

  /** Takes the underlay away once the row has finished sliding back. */
  const hideUnderLater = () => {
    if (underTimer.current !== null) window.clearTimeout(underTimer.current);
    underTimer.current = window.setTimeout(() => {
      underTimer.current = null;
      setUnder(null);
    }, SLIDE_MS);
  };

  const stopPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };

  /** `slides`: the row slides out and stays away, so the underlay and its armed look stay too. */
  const reset = (slides = false) => {
    gesture.current = null;
    stopPress();
    setDragging(false);
    setOffset(0);
    if (slides) return;
    setArmed(false);
    hideUnderLater();
  };

  /** The row slides back after an action that did not go through. */
  const comeBack = () => {
    // The row may be gone from the list already (it left optimistically): then there is nothing to slide back.
    if (!mounted.current) return;
    setLeaving(null);
    setArmed(false);
    hideUnderLater();
  };

  const side = under === "right" ? right : left;
  const notSpam = side === "spam" && inJunk;
  const look = notSpam ? NOT_SPAM_LOOK : side !== "none" ? LOOKS[side] : null;
  const label =
    side === "read"
      ? t(unread ? "mobile.swipe.read" : "mobile.swipe.unread")
      : notSpam
        ? t("mobile.swipe.notSpam")
        : side !== "none"
          ? t(`mobile.swipe.${side}`)
          : "";
  const Glyph = side === "read" && !unread ? MAIL.unread : look?.icon;

  return (
    <div
      className="relative overflow-hidden"
      onContextMenu={(event) => event.preventDefault()}
      onClickCapture={(event) => {
        if (swallowClick.current) {
          event.preventDefault();
          event.stopPropagation();
          clearSwallow();
        }
      }}
    >
      {under !== null && look && Glyph && (
        <div
          aria-hidden
          className={clsx(
            "absolute inset-0 flex justify-center gap-1 px-6 text-[12px] font-semibold text-white transition-opacity",
            look.className,
            under === "right" ? "flex-col items-start" : "flex-col-reverse items-end",
            armed ? "opacity-100" : "opacity-75",
          )}
        >
          {under === "left" && <span>{label}</span>}
          <span className={clsx("relative transition-transform duration-150", armed && "scale-125")}>
            <Icon icon={Glyph} size="lg" />
            <LogoSymbol key={String(armed)} hop={armed ? 1 : 0} className="absolute -top-3.5 -right-3.5 h-4 w-auto" />
          </span>
          {under === "right" && <span>{label}</span>}
        </div>
      )}
      <div
        style={{
          transform: `translateX(${leaving === "right" ? "100%" : leaving === "left" ? "-100%" : `${offset}px`})`,
          touchAction: "pan-y",
        }}
        className={clsx("relative bg-surface", (!dragging || leaving) && "transition-transform duration-200 ease-out")}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          clearSwallow();
          if (underTimer.current !== null) window.clearTimeout(underTimer.current);
          underTimer.current = null;
          const nearEdge = event.clientX < EDGE_ZONE || event.clientX > window.innerWidth - EDGE_ZONE;
          gesture.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            width: event.currentTarget.offsetWidth,
            mode: selecting || nearEdge ? "scroll" : "undecided",
            armed: false,
            dx: 0,
            lastDx: 0,
            lastT: event.timeStamp,
          };
          stopPress();
          pressTimer.current = window.setTimeout(() => {
            pressTimer.current = null;
            if (gesture.current?.mode === "swipe") return;
            if (gesture.current) gesture.current.mode = "scroll";
            swallowClick.current = true;
            void mobile.haptic("medium");
            onLongPress();
          }, LONG_PRESS_MS);
        }}
        onPointerMove={(event) => {
          const current = gesture.current;
          if (!current || current.pointerId !== event.pointerId) return;
          const dx = event.clientX - current.x;
          const dy = event.clientY - current.y;
          const prevDx = current.lastDx;
          const prevT = current.lastT;
          current.dx = dx;
          current.lastDx = dx;
          current.lastT = event.timeStamp;
          if (Math.abs(dx) > 8 || Math.abs(dy) > 8) stopPress();
          if (current.mode === "undecided") {
            if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              current.mode = "swipe";
              setDragging(true);
              event.currentTarget.setPointerCapture(event.pointerId);
            } else if (Math.abs(dy) > 12) {
              current.mode = "scroll";
            }
          }
          if (current.mode !== "swipe") return;
          setUnder(dx > 0 ? "right" : "left");
          const action = dx > 0 ? right : left;
          if (action === "none") {
            setOffset(dx * 0.15);
            return;
          }
          const limit = current.width * 0.6;
          const eased = Math.sign(dx) * Math.min(Math.abs(dx), limit + (Math.abs(dx) - limit) * 0.25);
          setOffset(Math.abs(dx) > limit ? eased : dx);
          const dt = event.timeStamp - prevT;
          // Speed in the direction of the swipe, in pixels per millisecond; 0 for events too close in time.
          const speed = dt >= FLING_MIN_DT_MS ? ((dx - prevDx) * Math.sign(dx)) / dt : 0;
          const nowArmed =
            Math.abs(dx) > Math.min(current.width * THRESHOLD, THRESHOLD_MAX_PX) ||
            (Math.abs(dx) > FLING_MIN_PX && speed > FLING_SPEED);
          if (nowArmed !== current.armed) {
            current.armed = nowArmed;
            setArmed(nowArmed);
            void mobile.haptic("light");
          }
        }}
        onPointerUp={(event) => {
          const current = gesture.current;
          if (!current || current.pointerId !== event.pointerId) return;
          if (current.mode === "swipe" || swallowClick.current) swallowNextClick();
          let slid = false;
          if (current.mode === "swipe") {
            const action = current.dx > 0 ? right : left;
            if (current.armed && action !== "none") {
              const direction = current.dx > 0 ? "right" : "left";
              // "Read" and "flag" keep the row in place; the others slide it away and stay away:
              // the row goes with the list, and comes back only when the action did not go through.
              const slides = action === "archive" || action === "spam" || action === "trash";
              if (slides) {
                slid = true;
                setLeaving(direction);
              }
              window.setTimeout(
                () => {
                  const done = onSwipe(action);
                  if (!slides) return;
                  void Promise.resolve(done).then((result) => {
                    if (result === false) comeBack();
                  }, comeBack);
                },
                slides ? SLIDE_MS : 0,
              );
            }
          }
          reset(slid);
        }}
        onPointerCancel={() => {
          clearSwallow();
          reset();
        }}
      >
        {children}
      </div>
    </div>
  );
}
