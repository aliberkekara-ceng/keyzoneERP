'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  MESSAGES,
  type InventoryMessages,
  type Locale,
} from './messages';

export interface LocaleContextValue {
  readonly locale: Locale;
  readonly setLocale: (next: Locale) => void;
  readonly t: InventoryMessages;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export interface LocaleProviderProps {
  readonly initialLocale?: Locale;
  readonly children: React.ReactNode;
}

/**
 * AGENTS.md §10 uyarınca global state yalnızca saf UI durumu (aktif dil tr/en) için tutulur.
 */
export function LocaleProvider({
  initialLocale = 'tr',
  children,
}: LocaleProviderProps): React.JSX.Element {
  const [locale, setLocale] = useState<Locale>(initialLocale);

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      t: MESSAGES[locale],
    }),
    [locale],
  );

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    throw new Error('useLocale must be used inside a LocaleProvider.');
  }
  return ctx;
}
