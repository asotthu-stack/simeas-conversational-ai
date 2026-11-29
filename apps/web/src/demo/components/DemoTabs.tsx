import { useRef, type KeyboardEvent } from "react";
import { t, type TranslationKey } from "../../i18n";
import styles from "./DemoTabs.module.css";

/** Auftrag E8-02 §3: generischer Baustein, damit `RealScenarioFlow` eigene (szenarioabhängige) Reiter registrieren kann, ohne eine zweite Tableiste zu bauen. */
export interface DemoTabDef<TabId extends string = string> {
  id: TabId;
  labelKey: TranslationKey;
}

interface DemoTabsProps<TabId extends string> {
  tabs: DemoTabDef<TabId>[];
  activeTab: TabId;
  unseenChanges: Record<TabId, boolean>;
  onSelect: (tab: TabId) => void;
}

export function tabPanelId(tab: string): string {
  return `demo-tabpanel-${tab}`;
}

function tabButtonId(tab: string): string {
  return `demo-tab-${tab}`;
}

/** Ansichtswahl (Konzept §19.3): role="tablist" mit Pfeiltasten-Navigation, siehe ScenarioCard für dasselbe Muster. */
export function DemoTabs<TabId extends string>({ tabs, activeTab, unseenChanges, onSelect }: DemoTabsProps<TabId>) {
  const listRef = useRef<HTMLDivElement>(null);
  const ids = tabs.map((tab) => tab.id);

  function focusTab(tab: TabId) {
    listRef.current?.querySelector<HTMLElement>(`#${tabButtonId(tab)}`)?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = ids.indexOf(activeTab);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % ids.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + ids.length) % ids.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = ids.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = ids[nextIndex];
      onSelect(nextTab);
      focusTab(nextTab);
    }
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={t("demoTabs.groupLabel")}
      className={styles.tablist}
      onKeyDown={handleKeyDown}
    >
      {tabs.map(({ id, labelKey }) => {
        const selected = id === activeTab;
        return (
          <button
            key={id}
            id={tabButtonId(id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={tabPanelId(id)}
            tabIndex={selected ? 0 : -1}
            className={styles.tab}
            onClick={() => onSelect(id)}
          >
            {t(labelKey)}
            {unseenChanges[id] ? <span className={styles.marker} aria-label={t("demoTabs.unseenChangesLabel")} /> : null}
          </button>
        );
      })}
    </div>
  );
}
