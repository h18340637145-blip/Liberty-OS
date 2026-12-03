'use client';

import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react';

export interface TabDefinition {
  id: string;
  label: string;
  content: ReactNode;
}

interface AccessibleTabsProps {
  ariaLabel: string;
  tabs: ReadonlyArray<TabDefinition>;
  activeId: string;
  onChange: (id: string) => void;
}

export function AccessibleTabs({ ariaLabel, tabs, activeId, onChange }: AccessibleTabsProps) {
  const baseId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panelRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const cleanups: Array<() => void> = [];
    for (const tab of tabs) {
      const el = panelRefs.current[tab.id];
      if (!el) continue;
      const onBeforeMatch = () => onChange(tab.id);
      el.addEventListener('beforematch', onBeforeMatch);
      cleanups.push(() => el.removeEventListener('beforematch', onBeforeMatch));
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, [tabs, onChange]);

  const handleSelect = (id: string, moveFocus = false) => {
    onChange(id);
    const btn = tabRefs.current[id];
    if (btn) {
      if (moveFocus) btn.focus();
      if (typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          container: 'nearest',
        } as unknown as ScrollIntoViewOptions);
      }
    }
  };

  // Fallback roving arrow-key navigation when native focusgroup is unavailable
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
      return;
    }
    const curIdx = tabs.findIndex((t) => t.id === activeId);
    if (curIdx === -1) return;

    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;

    if (nextIdx >= 0 && tabs[nextIdx]) {
      e.preventDefault();
      handleSelect(tabs[nextIdx]!.id, true);
    }
  };

  return (
    <div className="tabs">
      <div
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={handleKeyDown}
        {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
        className="mwg-tablist"
      >
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tab.id] = node;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${tab.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              {...(selected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
              onClick={() => handleSelect(tab.id)}
              className="mwg-tab"
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div>
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <div
              key={tab.id}
              ref={(node) => {
                panelRefs.current[tab.id] = node;
              }}
              role="tabpanel"
              aria-labelledby={`${baseId}-tab-${tab.id}`}
              tabIndex={selected ? 0 : undefined}
              {...(!selected ? ({ hidden: 'until-found' } as Record<string, string>) : {})}
            >
              <div className={selected ? 'mwg-tabpanel-inner pt-5' : 'pt-5'}>{tab.content}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
