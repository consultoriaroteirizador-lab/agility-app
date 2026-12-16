import React, { useMemo, type ReactNode } from 'react'

import { useQueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'

import { useOutboxOwner } from '@/services/outbox'

import { PERSIST_MAX_AGE_MS, createRoutePersister, persistBuster, shouldPersistQuery } from './queryPersister'

/**
 * Restaura e grava o cache da rota. O `PersistQueryClientProvider` lê o `buster` uma vez, na montagem,
 * então ele só entra com o dono conhecido (sessão aberta) e é remontado quando o dono muda (`key`): montar
 * "anônimo" durante o boot da auth descartaria o cache gravado. Sem sessão ou na web (sem persister), só repassa.
 */
export function PersistedQueryGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const owner = useOutboxOwner()
  const persister = useMemo(() => createRoutePersister(), [])

  if (!persister || !owner) return <>{children}</>

  const buster = persistBuster(owner)
  return (
    <PersistQueryClientProvider
      key={buster}
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: PERSIST_MAX_AGE_MS,
        buster,
        dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
        // O que volta do disco não pode ser coletado em 5 min sem observador: é a rota que o motorista ainda não abriu.
        hydrateOptions: { defaultOptions: { queries: { gcTime: PERSIST_MAX_AGE_MS } } },
      }}
    >
      {children}
    </PersistQueryClientProvider>
  )
}
