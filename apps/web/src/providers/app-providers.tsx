'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ApiProblemError,
  InventoryApiClient,
} from '../lib/api/inventory-api.client';
import { LocaleProvider } from '../lib/i18n/locale-context';
import type { Locale } from '../lib/i18n/messages';

export interface ApiAuthContextValue {
  readonly accessToken: string;
  readonly setAccessToken: (token: string) => void;
  readonly apiClient: InventoryApiClient;
}

const ApiAuthContext = createContext<ApiAuthContextValue | null>(null);

export function useInventoryApi(): ApiAuthContextValue {
  const ctx = useContext(ApiAuthContext);
  if (!ctx) {
    throw new Error('useInventoryApi must be used inside AppProviders.');
  }
  return ctx;
}

function createDefaultQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          // 4xx iş/doğrulama/yetki hatalarında otomatik tekrar deneme yapılmaz.
          if (
            error instanceof ApiProblemError &&
            error.problem.status >= 400 &&
            error.problem.status < 500
          ) {
            return false;
          }
          return failureCount < 1;
        },
      },
    },
  });
}

export interface AppProvidersProps {
  readonly children: React.ReactNode;
  readonly initialLocale?: Locale;
  readonly initialAccessToken?: string;
  readonly customApiClient?: InventoryApiClient;
}

/**
 * RootLayout bir Server Component olarak kalır; yalnızca client-side provider'lar
 * bu yaprak sarmalayıcı içinde birleştirilir (AGENTS.md §10).
 */
export function AppProviders({
  children,
  initialLocale = 'tr',
  initialAccessToken,
  customApiClient,
}: AppProvidersProps): React.JSX.Element {
  const [queryClient] = useState<QueryClient>(createDefaultQueryClient);
  const [accessToken, setAccessToken] = useState<string>(
    initialAccessToken ?? process.env.NEXT_PUBLIC_DEV_ACCESS_TOKEN ?? '',
  );

  const apiAuthValue = useMemo<ApiAuthContextValue>(() => {
    const client =
      customApiClient ??
      new InventoryApiClient({
        getAccessToken: () => accessToken,
      });

    return {
      accessToken,
      setAccessToken,
      apiClient: client,
    };
  }, [accessToken, customApiClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <LocaleProvider initialLocale={initialLocale}>
        <ApiAuthContext.Provider value={apiAuthValue}>
          {children}
        </ApiAuthContext.Provider>
      </LocaleProvider>
    </QueryClientProvider>
  );
}
