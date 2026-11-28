import type { Labels } from "@uwusuite/design";
import type { Language } from "./index";

/** The package brings German and English words of its own; the Russian ones come from here. */
const RUSSIAN: Labels = {
  close: "Закрыть",
  minimize: "Свернуть",
  maximize: "Развернуть",
  restore: "Свернуть в окно",
  settings: "Настройки",
  loading: "Загрузка…",
  back: "Назад",
  search: "Поиск",
  closeSearch: "Закрыть поиск",
  clearSearch: "Очистить поиск",
  pullToRefresh: "Потяните, чтобы обновить",
  releaseToRefresh: "Отпустите, чтобы обновить",
  refreshing: "Обновление…",
  decrease: "Меньше",
  increase: "Больше",
  sidebar: "Боковая панель",
  actions: "Действия",
  copy: "копировать",
  commands: "Команды",
  commandPlaceholder: "Поиск…",
  noResults: "Ничего не найдено",
  resultCount: "Найдено: {count}",
  commandHints: "↑ ↓ выбрать · Enter выполнить · Esc закрыть",
};

/** What `<UwuLabels>` takes for the app's language. */
export function designLabels(language: Language): "de" | "en" | Labels {
  return language === "ru" ? RUSSIAN : language;
}
