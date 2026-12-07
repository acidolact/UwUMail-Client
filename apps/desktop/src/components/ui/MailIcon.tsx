import type { IconProps } from "@uwusuite/design";
import clsx from "clsx";
import { forwardRef, type SVGProps } from "react";

/**
 * Own 24-grid icons (mockup sheet «Знаки и шрифты»). Line weight lives in CSS
 * (1.25), not on the element, so a wrapper cannot force 1.8. Filled only: the
 * flag, and the dots the sheet marks with class `f`.
 */
export const MAIL_ICON_SIZES = [12, 16, 18, 20, 22] as const;

const PATHS = {
  sidebar: `<rect x="3" y="5" width="18" height="14" rx="3.5"/><path d="M9.5 5v14M5.5 8.5h1.5M5.5 11h1.5"/>`, // Боковая панель — sidebar.left
  filter: `<path d="M4.5 7.5h15M7.5 12h9M10.5 16.5h3"/>`, // Фильтр — line.3.horizontal.decrease
  more: `<circle class="f" cx="6" cy="12" r="1.4"/><circle class="f" cx="12" cy="12" r="1.4"/><circle class="f" cx="18" cy="12" r="1.4"/>`, // Ещё — ellipsis
  compose: `<path d="M19.5 13v4.5a3 3 0 0 1-3 3h-10a3 3 0 0 1-3-3v-10a3 3 0 0 1 3-3H11"/><path d="M17.8 3.6l2.6 2.6-8.2 8.2-3.2.6.6-3.2z"/>`, // Написать — square.and.pencil
  reply: `<path d="M10 8V4.5L3.5 11l6.5 6.5V14c5 0 8 1.5 10.500 5.500 0-6.500-3.500-11.500-10.500-11.500z"/>`, // Ответить — arrowshape.turn.up.left
  replyAll: `<path d="M13 8V4.500L6.500 11l6.500 6.500V14c4 0 6.500 1.500 8.500 5.500 0-6.500-2.500-11.500-8.500-11.500z"/><path d="M8 5.500L2.500 11 8 16.500"/>`, // Ответить всем — arrowshape.turn.up.left.2
  forward: `<path d="M14 8V4.500l6.500 6.500-6.500 6.500V14c-5 0-8 1.500-10.500 5.500 0-6.500 3.500-11.500 10.500-11.500z"/>`, // Переслать — arrowshape.turn.up.right
  archive: `<rect x="3" y="4.500" width="18" height="4.500" rx="1.500"/><path d="M4.500 9v8a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V9M10 13h4"/>`, // Архив — archivebox
  trash: `<path d="M4 6.500h16M9.500 6.500V5A1.500 1.500 0 0 1 11 3.500h2A1.500 1.500 0 0 1 14.500 5v1.500M6 6.500l.8 11.200A2.500 2.500 0 0 0 9.300 20h5.400a2.500 2.500 0 0 0 2.500-2.300L18 6.500M10 10.500v5.500M14 10.500v5.500"/>`, // Удалить — trash
  junk: `<rect x="3" y="4.500" width="18" height="4.500" rx="1.500"/><path d="M4.500 9v8a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V9M10 12.500l4 4M14 12.500l-4 4"/>`, // Удалить навсегда / спам — xmark.bin
  folder: `<path d="M3 8a2.500 2.500 0 0 1 2.500-2.500h3.300a2 2 0 0 1 1.500.7l.9 1.100a2 2 0 0 0 1.500.7h5.800A2.500 2.500 0 0 1 21 10.500V16a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z"/>`, // Папка — folder
  flag: `<path d="M5.500 21V4"/><path d="M5.500 4.500h12l-2.700 4.500 2.700 4.500h-12z"/>`, // Флажок — flag.fill
  chevD: `<path d="M6 9.500l6 6 6-6"/>`, // Раскрытие — chevron.down
  chevR: `<path d="M9.500 6l6 6-6 6"/>`, // Переход — chevron.right
  chevUD: `<path d="M7 9.500l5-5 5 5M7 14.500l5 5 5-5"/>`, // Выпадающий список — chevron.up.chevron.down
  search: `<circle cx="10.500" cy="10.500" r="6"/><path d="M15 15l5 5"/>`, // Поиск — magnifyingglass
  inbox: `<path d="M3.500 13.500l2.600-7.200a2.500 2.500 0 0 1 2.300-1.600h7.200a2.500 2.500 0 0 1 2.300 1.600l2.600 7.200"/><path d="M3.500 13.500V17A2.500 2.500 0 0 0 6 19.500h12a2.500 2.500 0 0 0 2.500-2.500v-3.500h-5a3.500 3.500 0 0 1-7 0z"/>`, // Входящие — tray
  envelope: `<rect x="3" y="5.500" width="18" height="13" rx="3"/><path d="M3.500 8.500l7 5a2.500 2.500 0 0 0 3 0l7-5"/>`, // Почта — envelope
  unread: `<path d="M14 5.500H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V12"/><path d="M3.500 8.500l7 5a2.500 2.500 0 0 0 3 0l2.500-1.800"/><circle class="f" cx="19" cy="6" r="2.800"/>`, // Непрочитанные — envelope.badge
  doc: `<path d="M7.500 3.500H13l5.500 5.500v9A2.500 2.500 0 0 1 16 20.500H8A2.500 2.500 0 0 1 5.500 18V5.500a2 2 0 0 1 2-2z"/><path d="M13 3.500V9h5.500"/>`, // Черновики / документ — doc
  plane: `<path d="M20.500 3.500l-17 6.800 6.700 3 3 6.700z"/><path d="M10.200 13.300l4.300-4.300"/>`, // Отправить — paperplane
  tag: `<path d="M3.500 11.600V5.500a2 2 0 0 1 2-2h6.100a2 2 0 0 1 1.400.6l7 7a2 2 0 0 1 0 2.800l-6.100 6.100a2 2 0 0 1-2.800 0l-7-7a2 2 0 0 1-.6-1.400z"/><circle class="f" cx="8" cy="8" r="1.300"/>`, // Ярлык — tag
  paperclip: `<path d="M19 11.500l-7.200 7.200a4.600 4.600 0 0 1-6.500-6.500l7.900-7.900a3.100 3.100 0 0 1 4.400 4.400L10 16.300a1.600 1.600 0 0 1-2.200-2.200l6.600-6.600"/>`, // Вложение — paperclip
  gear: `<circle cx="12" cy="12" r="3"/><path d="M12 2.800l1.300 2.600 2.800-.9.500 2.900 2.900.5-.9 2.800 2.600 1.300-2.600 1.300.9 2.800-2.900.5-.5 2.900-2.800-.9-1.300 2.600-1.300-2.600-2.800.9-.5-2.900-2.900-.5.9-2.800L2.800 12l2.600-1.300-.9-2.800 2.900-.5.500-2.900 2.800.9z"/>`, // Настройки — gearshape
  halfCircle: `<circle cx="12" cy="12" r="8.500"/><path class="f" d="M12 3.500a8.500 8.500 0 0 1 0 17z"/>`, // Оформление — circle.lefthalf.filled
  book: `<path d="M3.500 5.500c3-1.100 5.800-.7 8.500 1v13c-2.700-1.700-5.500-2.100-8.500-1zM20.500 5.500c-3-1.100-5.800-.7-8.500 1v13c2.700-1.700 5.500-2.100 8.500-1z"/>`, // Чтение — book
  person: `<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20c.8-3.800 3.800-6 7.500-6s6.700 2.200 7.500 6"/>`, // Контакт, ящик — person
  at: `<circle cx="12" cy="12" r="3.500"/><path d="M15.500 8.500v4.800a2.300 2.300 0 0 0 4.500.4c.9-4.600-2.300-9.200-8-9.200a8.500 8.500 0 1 0 4.500 15.700"/>`, // Учётные записи — at
  signature: `<path d="M3 16.500c3-6 5-9.500 6.500-9.500s-1 8.500 1 8.500 2.500-4 4-4 1 3 2.500 3H21M3 20h18"/>`, // Подписи — signature
  info: `<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5.500"/><circle class="f" cx="12" cy="7.800" r="1.100"/>`, // О программе — info.circle
  arrowUp: `<path d="M12 19.500V5M6 11l6-6 6 6"/>`, // Отправить вверх — arrow.up
  textformat: `<path d="M3 18.500L7.500 6h1L13 18.500M4.700 14.500h6.600"/><path d="M20.500 12.500v6M20.500 15.500a2.800 3 0 1 1-5.600 0 2.800 3 0 0 1 5.600 0z"/>`, // Формат — textformat
  photo: `<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.500" cy="10" r="1.700"/><path d="M4 17.500l5-4.500 3.500 3 3-2.500 4.500 4"/>`, // Фото — photo
  plus: `<path d="M12 5v14M5 12h14"/>`, // Добавить — plus
  calendar: `<rect x="3.500" y="5" width="17" height="15" rx="3"/><path d="M3.500 10h17M8 3v4M16 3v4"/>`, // Календарь — calendar
  bubble: `<path d="M5.500 5h13A2.500 2.500 0 0 1 21 7.500v7a2.500 2.500 0 0 1-2.500 2.500H12l-4.500 3.500V17h-2A2.500 2.500 0 0 1 3 14.500v-7A2.500 2.500 0 0 1 5.500 5z"/>`, // Комментарий — bubble.left
  bell: `<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15zM10 20.500a2.200 2.200 0 0 0 4 0"/>`, // Уведомления — bell
  chevL: `<path d="M14.500 6l-6 6 6 6"/>`, // Назад — chevron.left
  chevU: `<path d="M6 14.500l6-6 6 6"/>`, // Предыдущее — chevron.up
  check: `<path d="M5.500 12.500l4.500 4.500 8.500-10"/>`, // Отметка выбора — checkmark
  moreCircle: `<circle cx="12" cy="12" r="8.500"/><circle class="f" cx="8" cy="12" r="1.100"/><circle class="f" cx="12" cy="12" r="1.100"/><circle class="f" cx="16" cy="12" r="1.100"/>`, // Ещё в круге — ellipsis.circle
  envelopeOpen: `<path d="M3 10.200a2 2 0 0 1 .9-1.700l6.500-4.300a3 3 0 0 1 3.200 0l6.500 4.300a2 2 0 0 1 .9 1.700V17a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z"/><path d="M3.500 10.500l7 4.600a2.800 2.800 0 0 0 3 0l7-4.600"/>`, // Прочитано — envelope.open
  repeat: `<path d="M17 3.5l3 3-3 3M4 11.5v-1a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3M20 12.5v1a4 4 0 0 1-4 4H4"/>`, // Повтор — repeat
  pin: `<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>`, // Место — mappin
  clock: `<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>`, // Время — clock
  people: `<circle cx="9" cy="9" r="3.3"/><path d="M2.8 19c.6-3.2 3.1-5 6.2-5s5.6 1.8 6.2 5"/><path d="M15.5 5.9a3.3 3.3 0 0 1 0 6.2M17.5 14.3c2 .6 3.3 2.3 3.7 4.7"/>`, // Группа — person.2
  phone: `<path d="M6.2 3.5h2.3a1 1 0 0 1 1 .8l.8 3.5a1 1 0 0 1-.5 1.1L8 10c1.200 2.600 3.400 4.800 6 6l1.100-1.800a1 1 0 0 1 1.100-.5l3.500.8a1 1 0 0 1 .8 1v2.300a2.700 2.700 0 0 1-2.700 2.700C10 20 4 14 3.500 6.200a2.700 2.700 0 0 1 2.700-2.700z"/>`, // Позвонить — phone
  xmark: `<path d="M6 6l12 12M18 6L6 18"/>`, // Закрыть — xmark
  minus: `<path d="M5 12h14"/>`, // Убрать поле — minus
  summary: `<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M7.5 9.5h9M7.5 12.5h9M7.5 15.5h5"/>`, // ИИ-помощник — text.justify.left
  pencilLine: `<path d="M16.8 3.8l3.4 3.4L9.5 17.900l-4.300.9.9-4.300z"/><path d="M13 20.200h7.500"/>`, // Помощь в написании — pencil.line
  shield: `<path d="M12 3l7.500 2.800v5.400c0 4.600-3 8.300-7.500 9.800-4.500-1.500-7.500-5.200-7.500-9.800V5.800z"/><path d="M12 8v4.500"/><circle class="f" cx="12" cy="15.600" r="1"/>`, // Предупреждение о спаме — exclamationmark.shield
  thumbUp: `<path d="M7.500 10.500v9h9.400a2 2 0 0 0 2-1.600l1.200-6.500a2 2 0 0 0-2-2.400h-4.200l.7-3.500a1.900 1.900 0 0 0-3.500-1.300z"/><path d="M7.500 10.500H5A1.500 1.500 0 0 0 3.500 12v6A1.500 1.500 0 0 0 5 19.500h2.500"/>`, // Сводка полезна — hand.thumbsup
  thumbDown: `<g transform="rotate(180 12 12)"><path d="M7.500 10.500v9h9.400a2 2 0 0 0 2-1.600l1.200-6.500a2 2 0 0 0-2-2.400h-4.200l.7-3.500a1.900 1.900 0 0 0-3.500-1.300z"/><path d="M7.500 10.500H5A1.500 1.500 0 0 0 3.500 12v6A1.500 1.500 0 0 0 5 19.500h2.500"/></g>`, // Сводка бесполезна — hand.thumbsdown
  refresh: `<path d="M19.500 12a7.500 7.500 0 1 1-2.400-5.500"/><path d="M19.500 3.500v4h-4"/>`, // Обновить — arrow.clockwise
  box: `<path d="M12 3.500l7.500 4v9l-7.500 4-7.500-4v-9z"/><path d="M4.500 7.500l7.500 4 7.500-4M12 11.500v9"/>`, // Ярлык «Доставка» — shippingbox
  briefcase: `<rect x="3.500" y="7.500" width="17" height="12" rx="3"/><path d="M9 7.500V6a1.500 1.500 0 0 1 1.500-1.500h3A1.500 1.500 0 0 1 15 6v1.500M3.500 12.500h17"/>`, // Ярлык «Работа» — briefcase
  newspaper: `<rect x="3.500" y="5" width="17" height="14" rx="3"/><path d="M7 9h5v4H7zM15 9h2M15 12h2M7 16h10"/>`, // Ярлык «Рассылки» — newspaper
  card: `<rect x="3" y="5.500" width="18" height="13" rx="3"/><path d="M3 10h18M6.500 14.500h4"/>`, // Ярлык «Счета» — creditcard
  lock: `<rect x="5.500" y="10.500" width="13" height="9.500" rx="2.500"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/>`, // Приватность — lock
  desktop: `<rect x="3.500" y="4.500" width="17" height="11.500" rx="2.500"/><path d="M9 20h6M12 16v4"/>`, // Модель на устройстве — desktopcomputer
  cloud: `<path d="M7.500 18.500h9.500a3.500 3.500 0 0 0 .6-6.950A5.500 5.500 0 0 0 7 10.600a4 4 0 0 0 .5 7.900z"/>`, // Облачная модель — cloud
  undo: `<path d="M8.500 5l-4 4 4 4"/><path d="M4.500 9H14a5.500 5.500 0 0 1 0 11H9"/>`, // Отменить — arrow.uturn.backward
  globe: `<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c2.500 2.500 3.500 5.300 3.500 8.500s-1 6-3.500 8.500c-2.500-2.500-3.500-5.300-3.500-8.500s1-6 3.500-8.500z"/>`, // Перевод — globe
  warn: `<path d="M12 4.3l8.2 14.2a.9.9 0 0 1-.8 1.3H4.6a.9.9 0 0 1-.8-1.3z"/><path d="M12 10v4.5"/><circle class="f" cx="12" cy="17" r=".9"/>`, // Предупреждение — exclamationmark.triangle
  wifiOff: `<path d="M4 4l16 16"/><path d="M3 9.5a13 13 0 0 1 4.2-2.7M10.6 5.6A13 13 0 0 1 21 9.5M6.3 13a8.5 8.5 0 0 1 3.2-1.9M14.4 11.1a8.5 8.5 0 0 1 3.3 1.9M9.6 16.3a4 4 0 0 1 4.8 0"/><circle class="f" cx="12" cy="19" r="1"/>`, // Нет сети — wifi.slash
  download: `<path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14"/>`, // Загрузка — arrow.down.to.line
  checkCircle: `<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.6 2.6 4.8-5.4"/>`, // Готово — checkmark.circle
  share: `<path d="M12 14.5v-11M8 7l4-3.5L16 7M7.5 10.5h-2v9h13v-9h-2"/>`, // Поделиться — square.and.arrow.up
  play: `<path class="f" d="M8 5.5v13l11-6.500z"/>`, // Воспроизвести — play.fill
  copy: `<rect x="8" y="8" width="11.5" height="11.5" rx="2.5"/><path d="M5 15.5v-9a2 2 0 0 1 2-2h8.5"/>`, // Скопировать — doc.on.doc
} as const;

export type MailIconName = keyof typeof PATHS;
export const MAIL_ICON_NAMES = Object.keys(PATHS) as MailIconName[];

type GlyphProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  size?: number | string;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
  color?: string;
};

function glyph(name: MailIconName): IconProps["icon"] {
  const Drawn = forwardRef<SVGSVGElement, GlyphProps>(function Drawn(
    { size = 16, strokeWidth: _strokeWidth, absoluteStrokeWidth: _absolute, color, className, style, ...rest },
    ref,
  ) {
    const px = typeof size === "number" ? size : Number.parseFloat(String(size)) || 16;
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={px}
        height={px}
        focusable="false"
        className={clsx("uwu-mail-icon", name === "flag" && "uwu-mail-flag", className)}
        style={color ? { ...style, color } : style}
        dangerouslySetInnerHTML={{ __html: PATHS[name] }}
        {...rest}
      />
    );
  });
  Drawn.displayName = `MailIcon.${name}`;
  return Drawn as IconProps["icon"];
}

/** Same shapes as `<MailIcon>`, shaped so `icon={MAIL.flag}` fits Button and IconButton. */
export const MAIL = Object.fromEntries(MAIL_ICON_NAMES.map((name) => [name, glyph(name)])) as {
  [K in MailIconName]: IconProps["icon"];
};

export function MailIcon({
  name,
  size = 16,
  className,
  label,
}: {
  name: MailIconName;
  /** 12 in a row, 16 in the sidebar, 18 in the toolbar, 20 and 22 on tabs. */
  size?: (typeof MAIL_ICON_SIZES)[number] | number;
  className?: string;
  label?: string;
}) {
  const Glyph = MAIL[name];
  return (
    <Glyph
      size={size}
      className={className}
      aria-label={label}
      role={label ? "img" : undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}
