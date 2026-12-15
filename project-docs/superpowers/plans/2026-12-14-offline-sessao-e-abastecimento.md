# App do motorista offline — Parte 1: sessão sem rede e abastecimento offline

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o motorista continua logado sem rede e consegue lançar um abastecimento offline, que é enviado sozinho quando a conexão volta.

**Architecture:** a sessão só é apagada quando o servidor recusa o refresh; falha de rede mantém a sessão. O abastecimento tenta o envio direto, como hoje; sem rede, vai para uma fila de envio (outbox) em SQLite, com as fotos copiadas para a pasta de documentos do app. Um drenador envia a fila em ordem quando a rede volta, no boot e quando o app volta ao primeiro plano. O back passa a aceitar a hora real do abastecimento (`filledAt`) no lançamento do motorista.

**Tech Stack:** Expo SDK 54, React Native 0.81, React Query 5, `expo-sqlite`, `expo-network`, `expo-file-system/legacy`, Jest (`jest-expo`). Back: NestJS + Prisma (agility-services).

**Spec:** não há spec separada. As decisões vêm da análise de 14/12/2026 e estão na seção "Contexto e decisões" abaixo.

## Contexto e decisões

- **Escopo do offline:** só a execução da rota e o abastecimento. Oferta, chat, carteira e o resto continuam online. Este plano é a Parte 1 (sessão + abastecimento). A Parte 2 (rota) está no fim, como roteiro, porque depende de duas decisões de produto.
- **Sessão:** hoje o boot apaga a sessão se o refresh falhar por qualquer motivo, inclusive sem rede (`AuthCredentialsProvider.tsx`, `startAuthCredentials`). O interceptor de 401 faz o mesmo na "ETAPA 1". Regra nova nos dois lugares: refresh que falha com `erroTransitorio(error)` (sem resposta, timeout ou 5xx) **mantém** a sessão; qualquer outra falha desloga como hoje.
- **Quanto tempo offline:** o realm usa por padrão access 15 min, SSO idle 24 h e máximo 30 dias (`keycloak.service.ts:104-106`, sobrescrevíveis por env). Ou seja, até 24 h sem rede sem perder a sessão. Conferir as envs do dev e da prod na Task 1.
- **Abastecimento:** o envio já tem chave de idempotência (`idempotencyKey`, reenvio devolve o mesmo lançamento). A data gravada é a do servidor (`fuel-entry.service.ts`, `filledAt: now`). Decisão: o app manda `filledAt` (hora do toque em "Enviar"); o back aceita até **7 dias** no passado e até 5 min no futuro (regra `MAX_FUTURE_MS` que já existe).
- **Envio direto primeiro:** online, o fluxo continua igual (erro 4xx volta para o formulário). Só erro de rede ou timeout (`erroDeRede`) manda para a fila.
- **Dono do item da fila:** `${tenantId}:${userAuth.id}`. Outro motorista no mesmo aparelho não envia nem vê itens alheios. Sair da conta não apaga a fila.

## Global Constraints

- PR do app contra `main` (agility-app). PR do back contra `development` (agility-services).
- Dependências novas só via `npx expo install expo-sqlite expo-network` (versões casadas com o SDK 54). São módulos nativos: **exigem build nova do app** (dev client e EAS). OTA não basta.
- A API do app deve sair **depois** do back no dev e na prod: o back usa `forbidNonWhitelisted`, e `filledAt` antes do deploy do back dá 400.
- Web (`npm run web:smoke`): a fila usa a implementação em memória. Não configurar wasm do `expo-sqlite` para web.
- Textos para o motorista em pt-BR, sem jargão ("Sem internet: o abastecimento foi salvo e será enviado quando a conexão voltar.").
- Rodar `npx tsc --noEmit` e `npx jest --watchAll=false` antes de cada commit; no back, `npm run test` do módulo `fuel-entry` e as specs de arquitetura.

## Review Focus

1. **App fechado à força com item na fila** → ao abrir de novo, o item continua lá e é enviado. (Task 3: teste da store SQLite no aparelho; Task 4: drenagem no boot.)
2. **Foto da câmera apagada pelo sistema** (cache) antes do envio → a fila copia as fotos para `documentDirectory` ao enfileirar. (Task 3: teste `enqueue copia os arquivos para documentDirectory`.)
3. **Rede volta e app vem ao primeiro plano ao mesmo tempo** → uma drenagem só, um envio por item. (Task 4: teste `drenagens simultâneas enviam cada item uma vez`.)
4. **Outro motorista entra no mesmo aparelho** → itens do anterior não saem com o token do novo. (Task 4: teste `drena só os itens do dono`.)
5. **Relógio do celular errado** (adiantado mais de 5 min ou atrasado mais de 7 dias) → o back recusa com 400 e o item fica "Não enviado" com a mensagem, sem travar a fila. (Task 2: testes de limite; Task 4: teste `4xx marca FAILED e segue para o próximo`.)

---

### Task 1: Sessão sobrevive sem rede (app)

**Files:**
- Modify: `src/services/authCredentials/Providers/AuthCredentialsProvider.tsx` (catch do refresh em `startAuthCredentials`, ~linhas 202-206; catch da "ETAPA 1" do interceptor, ~linhas 374-381)
- Create: `src/services/authCredentials/refreshFailure.ts`
- Test: `src/services/authCredentials/__tests__/refreshFailure.test.ts`, `src/services/authCredentials/__tests__/bootOffline.test.tsx`, caso novo em `src/services/authCredentials/__tests__/auth401Redirect.test.tsx`

**Interfaces:**
- Produces: `refreshRecusado(error: unknown): boolean`. Devolve `true` quando o servidor respondeu e recusou (4xx) ou o erro não é de rede, e `false` quando `erroTransitorio(error)`.

- [ ] **Step 1: Testes que falham**
  - `refreshFailure.test.ts`: `refreshRecusado({ error: { code: 'AU-000' } })` → `false`; `refreshRecusado({ error: { code: 'AU-000', timeout: true } })` → `false`; `refreshRecusado({ response: { status: 503 } })` → `false`; `refreshRecusado({ response: { status: 400 } })` → `true`; `refreshRecusado(new Error('x'))` → `true`.
  - `bootOffline.test.tsx` (mesmo harness do `auth401Redirect.test.tsx`): credenciais salvas com access vencido e refresh válido. (a) `authService.refreshToken` rejeita com `{ error: { code: 'AU-000' } }` → `goLoginScreen` não é chamado, `authCredentialsStorage.remove` não é chamado e `isLoading` termina `false`. (b) Rejeita com `{ response: { status: 400 } }` → `goLoginScreen` chamado uma vez.
  - `auth401Redirect.test.tsx`, caso `8) 401 + refresh sem rede -> NÃO desloga e rejeita o erro original`.
- [ ] **Step 2:** `npx jest --watchAll=false src/services/authCredentials` → os casos novos falham.
- [ ] **Step 3: Implementar.** No boot, se `!refreshRecusado(e)`: manter as credenciais em memória (`setAuthCredentials(credentials)`, `authService.updateToken(credentials.accessToken, credentials.tenantId)`) e seguir; o próximo 401 com rede dispara o refresh pelo interceptor. Na ETAPA 1, se `!refreshRecusado(e)`: `refreshTokenPromiseRef.current = null` e `return Promise.reject(responseError)` sem `removeCredentials` e sem marcar `isRedirectingRef`.
- [ ] **Step 4:** `npx jest --watchAll=false src/services/authCredentials` e `npx tsc --noEmit` → verdes.
- [ ] **Step 5: Conferir as envs do Keycloak** (`KEYCLOAK_SSO_SESSION_IDLE` no dev e na prod, em `infra-config`). Anotar o valor na descrição da PR.
- [ ] **Step 6: Commit** `fix(auth): sem rede o app mantém a sessão em vez de deslogar`.

### Task 2: `filledAt` no lançamento do motorista (agility-services)

**Files:**
- Modify: `src/fuel-entry/dto/create-driver-fuel-entry.dto.ts`, `src/fuel-entry/service/fuel-entry.service.ts` (`createForDriver`), `src/fuel-entry/lib/fuel-entry-rules.ts`
- Test: `src/fuel-entry/service/fuel-entry.service.spec.ts`, `src/fuel-entry/lib/fuel-entry-rules.spec.ts`

**Interfaces:**
- Produces: campo multipart opcional `filledAt` (ISO com `Z` ou offset). Ausente = hora do servidor (compatível com app antigo). Constantes `MAX_DRIVER_BACKDATE_MS = 7 * 24 * 60 * 60_000` e `DRIVER_BACKDATE_MESSAGE = 'Abastecimento com mais de 7 dias: peça para a central lançar.'`.

- [ ] **Step 1: Testes que falham** (spec do serviço, `now` fixo em `2026-12-14T15:00:00Z`):
  - `filledAt` `2026-12-14T08:00:00-03:00` → `fuelEntry.create` recebe `filledAt` = `2026-12-14T11:00:00Z`, e `resolveDayRouting` recebe esse instante (não `now`).
  - `filledAt` ausente → grava `now` (comportamento atual).
  - `filledAt` `2026-12-07T14:59:00Z` (7 dias e 1 min antes) → 400 com `DRIVER_BACKDATE_MESSAGE`.
  - `filledAt` `2026-12-14T15:06:00Z` (6 min no futuro) → 400 (a regra de futuro que já existe).
  - `filledAt` `'ontem'` → 400 `'Data do abastecimento inválida.'`.
  - Reenvio com a mesma `idempotencyKey` e outro `filledAt` → devolve o lançamento gravado (replay vem antes de validar a data).
- [ ] **Step 2:** rodar o spec do módulo → os casos novos falham.
- [ ] **Step 3: Implementar.** DTO: `@IsOptional() @IsString() filledAt?: string`. Serviço: `const filledAt = dto.filledAt ? parseIsoWithZone(dto.filledAt) : now`, com 400 se o parse der `null`; checar `now - filledAt > MAX_DRIVER_BACKDATE_MS`; passar `filledAt` para `assertValues`, `resolveDayRouting` e `fuelEntry.create`.
- [ ] **Step 4:** spec do módulo, `npx tsc --noEmit` e specs de arquitetura → verdes.
- [ ] **Step 5: Commit e PR** contra `development`: `feat(fuel-entry): motorista informa a hora do abastecimento (filledAt), até 7 dias atrás`.

### Task 3: Fila de envio (outbox) — store e arquivos (app)

**Files:**
- Create: `src/services/outbox/outboxTypes.ts`, `src/services/outbox/sqliteOutboxStore.ts`, `src/services/outbox/memoryOutboxStore.ts`, `src/services/outbox/outboxFiles.ts`, `src/services/outbox/index.ts`
- Modify: `package.json` (via `npx expo install expo-sqlite expo-network`)
- Test: `src/services/outbox/__tests__/memoryOutboxStore.test.ts`, `src/services/outbox/__tests__/outboxFiles.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type OutboxKind = 'FUEL_ENTRY';
  export type OutboxStatus = 'PENDING' | 'FAILED';
  export interface OutboxItem { id: string; kind: OutboxKind; owner: string; payload: unknown; files: string[]; status: OutboxStatus; attempts: number; lastError: string | null; createdAt: number }
  export interface OutboxStore {
    enqueue(item: Pick<OutboxItem, 'id' | 'kind' | 'owner' | 'payload' | 'files'>): Promise<void>; // id repetido = no-op
    list(owner: string): Promise<OutboxItem[]>;            // createdAt ASC, PENDING e FAILED
    markSent(id: string): Promise<void>;                   // apaga a linha
    markFailed(id: string, message: string): Promise<void>;
    bumpAttempt(id: string, message: string): Promise<void>;
    discard(id: string): Promise<void>;
  }
  export function getOutboxStore(): OutboxStore;           // web → memória; nativo → SQLite 'agility-outbox.db'
  export function subscribeOutbox(listener: () => void): () => void; // avisa a UI a cada mudança
  // outboxFiles.ts
  export async function persistOutboxFiles(itemId: string, uris: string[]): Promise<string[]>; // copia para `${documentDirectory}outbox/${itemId}/`
  export async function deleteOutboxFiles(itemId: string): Promise<void>;
  ```
- SQLite: tabela `outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, payload TEXT NOT NULL, files TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at INTEGER NOT NULL)`, criada com `PRAGMA journal_mode = WAL` no primeiro `openDatabaseAsync`. Parâmetros sempre por `runAsync`/`getAllAsync` com bind; `execAsync` só para o DDL.

- [ ] **Step 1: Testes que falham**
  - `memoryOutboxStore.test.ts`: `enqueue` e `list(owner)` devolvem na ordem de criação; `list('outro')` vem vazio; `enqueue` com id repetido não duplica; `markFailed` deixa o status `FAILED` com a mensagem; `bumpAttempt` soma 1 e mantém `PENDING`; `markSent` e `discard` removem; `subscribeOutbox` é chamado a cada mudança.
  - `outboxFiles.test.ts` (mock de `expo-file-system/legacy`): `enqueue copia os arquivos para documentDirectory`: `persistOutboxFiles('k1', ['file:///cache/a.jpg'])` chama `makeDirectoryAsync(…/outbox/k1/, { intermediates: true })` e `copyAsync` para `…/outbox/k1/0.jpg`, devolvendo o caminho novo; `deleteOutboxFiles('k1')` chama `deleteAsync(…/outbox/k1/, { idempotent: true })`.
- [ ] **Step 2:** `npx jest --watchAll=false src/services/outbox` → falham.
- [ ] **Step 3: Implementar** as duas stores com a mesma interface e os helpers de arquivo.
- [ ] **Step 4:** testes e `tsc` → verdes.
- [ ] **Step 5: Conferir no aparelho** (dev client novo): enfileirar um item fake por um botão de debug temporário, matar o app e reabrir; `list` ainda devolve o item. Remover o botão.
- [ ] **Step 6: Commit** `feat(offline): fila de envio em SQLite com cópia das fotos`.

### Task 4: Drenagem da fila (app)

**Files:**
- Create: `src/services/outbox/drainOutbox.ts`, `src/services/outbox/useOutboxSync.ts`
- Modify: `src/app/(auth)/_layout.tsx` (montar `useOutboxSync()`)
- Test: `src/services/outbox/__tests__/drainOutbox.test.ts`

**Interfaces:**
- Consumes: `OutboxStore`, `deleteOutboxFiles` (Task 3); `erroTransitorio`, `mensagemDaApi` de `@/api/apiErrorMessage`.
- Produces:
  ```ts
  export type OutboxHandler = (item: OutboxItem) => Promise<void>;
  export function registerOutboxHandler(kind: OutboxKind, handler: OutboxHandler): void;
  export function drainOutbox(owner: string, store?: OutboxStore): Promise<{ sent: number; failed: number; stoppedOnNetwork: boolean }>;
  export function useOutboxSync(): void; // drena no login/boot, quando expo-network avisa conexão e quando AppState vira 'active'
  export function useOutboxItems(kind: OutboxKind): OutboxItem[]; // do dono atual, reativo via subscribeOutbox
  ```
- Regras: um item por vez, em ordem; só `PENDING`. Sucesso → `markSent` + `deleteOutboxFiles`. `erroTransitorio` (inclui timeout; a idempotência torna o reenvio seguro) → `bumpAttempt` e **para** a drenagem. Outro erro → `markFailed(id, mensagemDaApi(e, 'Não foi possível enviar.'))` e segue para o próximo. Uma drenagem por vez: uma segunda chamada enquanto há uma em curso devolve a mesma promise.

- [ ] **Step 1: Testes que falham** (store em memória, handler mockado):
  - `drena em ordem e apaga o enviado`: dois itens → handler chamado na ordem; `list` vazio; `deleteOutboxFiles` chamado para os dois.
  - `erro de rede para a drenagem`: o 1º rejeita `{ error: { code: 'AU-000' } }` → o 2º não é chamado; o 1º fica `PENDING` com `attempts` 1; retorno `stoppedOnNetwork: true`.
  - `4xx marca FAILED e segue para o próximo`: o 1º rejeita `{ response: { status: 400 }, error: { message: 'Litros acima da capacidade.' } }` → `FAILED` com essa mensagem, e o 2º é enviado.
  - `drenagens simultâneas enviam cada item uma vez`: `Promise.all([drainOutbox(o), drainOutbox(o)])` → handler chamado uma vez por item.
  - `drena só os itens do dono`: itens de `t:a` e `t:b`, `drainOutbox('t:a')` → só os de `t:a`.
  - `FAILED não é reenviado`.
- [ ] **Step 2:** testes falham.
- [ ] **Step 3: Implementar** `drainOutbox` e `useOutboxSync`. O dono vem de `authCredentials.tenantId` + `userAuth.id` (`useAuthCredentialsService`); sem os dois, não drena.
- [ ] **Step 4:** testes e `tsc` → verdes.
- [ ] **Step 5: Commit** `feat(offline): drenagem da fila quando a rede volta`.

### Task 5: Abastecimento offline (app)

**Files:**
- Modify: `src/domain/agility/fuelEntry/fuelEntryAPI.ts` (`create` vira `send`; a compressão sai para quem chama), `src/domain/agility/fuelEntry/useCase/useCreateFuelEntry.ts`, `src/domain/agility/fuelEntry/useCase/useFuelEntryContext.ts`, `src/app/(auth)/(tabs)/menu/abastecimento/index.tsx` (`enviar()`)
- Create: `src/domain/agility/fuelEntry/fuelEntryOutbox.ts`, `src/services/storage/fuelContextStorage.ts`
- Test: `src/domain/agility/fuelEntry/__tests__/fuelEntryAPI.test.ts`, `src/domain/agility/fuelEntry/__tests__/fuelEntryOutbox.test.ts`, `src/app/(auth)/(tabs)/menu/abastecimento/__tests__/abastecer.test.tsx`

**Interfaces:**
- Consumes: `getOutboxStore`, `persistOutboxFiles`, `registerOutboxHandler`, `drainOutbox` (Tasks 3 e 4); `filledAt` do back (Task 2).
- Produces:
  ```ts
  export interface FuelEntrySendInput { payload: FuelEntryPayload; receiptUri: string; odometerUri: string; idempotencyKey: string; filledAt: string; coords?: { latitude: number; longitude: number } }
  fuelEntryAPI.send(input: FuelEntrySendInput): Promise<FuelEntry>     // multipart com `filledAt`
  export async function enqueueFuelEntry(input: FuelEntrySendInput, owner: string): Promise<void> // id = idempotencyKey; files = [receiptUri, odometerUri] já persistidos
  export function registerFuelEntryOutboxHandler(queryClient: QueryClient): void // handler 'FUEL_ENTRY' → send + invalidate [KEY_FUEL_ENTRIES]
  saveFuelContextMirror(owner: string, ctx: FuelEntryContext): Promise<void>
  loadFuelContextMirror(owner: string): Promise<FuelEntryContext | null>  // chave 'fuel-context:cache:<owner>'
  ```

- [ ] **Step 1: Testes que falham**
  - `fuelEntryAPI.test.ts`: `send` põe `filledAt` no FormData junto com os campos de hoje.
  - `fuelEntryOutbox.test.ts`: `enqueueFuelEntry` persiste as duas fotos e enfileira com `id = idempotencyKey`, `kind 'FUEL_ENTRY'` e o `filledAt` recebido; o handler remonta o `FuelEntrySendInput` do item e chama `send`.
  - `abastecer.test.tsx`:
    - `sem rede: salva na fila e vai para o histórico`: `send` rejeita `AU-000` → `enqueueFuelEntry` chamado com a mesma chave; toast `'Sem internet: o abastecimento foi salvo e será enviado quando a conexão voltar.'`; `router.replace('/menu/abastecimento/historico')`.
    - `timeout também vai para a fila` (`timeout: true`).
    - `4xx continua no formulário` (comportamento atual, sem fila).
    - `sem rede e sem contexto em memória usa o espelho`: `getContext` rejeita `AU-000` e o espelho tem placa → o formulário aparece com a placa.
- [ ] **Step 2:** testes falham.
- [ ] **Step 3: Implementar.** Em `enviar()`: comprimir as fotos (`compressReceipt`), `filledAt = new Date().toISOString()`, tentar `send`; se `erroDeRede(e)`, `enqueueFuelEntry(...)`, trocar a chave, mostrar o toast e ir ao histórico. `useFuelEntryContext`: salvar o espelho no sucesso; com `erroDeRede` e espelho do dono, devolver o espelho. Registrar o handler uma vez, no `useOutboxSync`.
- [ ] **Step 4:** `npx jest --watchAll=false` (suíte inteira) e `tsc` → verdes.
- [ ] **Step 5: Commit** `feat(abastecimento): lançar sem internet; o envio sai quando a conexão volta`.

### Task 6: Pendências visíveis e saída da conta (app)

**Files:**
- Modify: `src/app/(auth)/(tabs)/menu/abastecimento/historico.tsx`, `src/app/(auth)/(tabs)/menu/index.tsx` (logout, ~linha 108)
- Test: `src/app/(auth)/(tabs)/menu/abastecimento/__tests__/historico.test.tsx`, `src/app/(auth)/(tabs)/menu/__tests__/menuAbastecer.test.tsx`

**Interfaces:**
- Consumes: `useOutboxItems('FUEL_ENTRY')`, `getOutboxStore().discard`, `deleteOutboxFiles` (Tasks 3 e 4).

- [ ] **Step 1: Testes que falham**
  - Histórico: item `PENDING` aparece no topo com `'Aguardando envio'`, litros e valor do payload; item `FAILED` aparece com `'Não enviado: <lastError>'` e um botão `'Descartar'` que remove o item e as fotos; a lista do servidor segue abaixo, sem mudança.
  - Menu: com itens pendentes, "Sair" pede confirmação: `'Há N abastecimento(s) ainda não enviado(s). Eles serão enviados quando você entrar de novo com esta conta.'`; sem pendência, sai direto como hoje.
- [ ] **Step 2:** testes falham.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** suíte inteira e `tsc` → verdes.
- [ ] **Step 5: Commit** `feat(abastecimento): pendências de envio no histórico e aviso ao sair`.

## Execução

Uma sessão, subagent-driven, nesta ordem:

1. **Task 1** → PR do app. Independe do resto.
2. **Task 2** → PR do back. Merge e **deploy no dev antes da Task 5 ir para o aparelho**.
3. **Tasks 3 a 6** → uma PR do app, empilhada na branch da Task 1 só se a 1 ainda não tiver mergeado.
4. **Build nova do dev client** (módulos nativos `expo-sqlite` e `expo-network`).
5. **Conferência no aparelho**, com o motorista de teste:
   - Modo avião → fechar o app → abrir: continua logado.
   - Modo avião → lançar abastecimento → aparece "Aguardando envio" → matar o app → sair do modo avião → abrir: o lançamento aparece na lista do servidor com a hora do toque, não a da sincronização.
   - Ver também no painel (Abastecimentos) a data correta e a rota do dia vinculada.
6. **Prod:** back antes do app.

## Resultado da execução (14–15/12/2026)

Executado subagent-driven numa sessão. Cada task teve revisão própria, e a branch das Tasks 3–6 passou por uma revisão final com uma rodada de correção e re-revisão.

| Task | Entrega |
|---|---|
| 1. Sessão sem rede | app #112 (mergeada) |
| 2. `filledAt` no back | agility-services #1222 (mergeada; no dev) |
| 3–6. Fila, drenagem, abastecimento offline, pendências | app #114 (mergeada) |

**Keycloak (Task 1, passo 5):** o infra-config não sobrescreve nenhuma env de sessão, então valem os padrões. No realm, o SSO idle é de 86400 s (1 dia) e o máximo é de 30 dias; no cliente mobile, o idle é de 7 dias. Na prática, o motorista aguenta cerca de 1 dia sem rede. Isso foi conferido só no repositório, não no ConfigMap do cluster.

**Achados que a revisão final corrigiu na #114:**
- `Object.hasOwn` quebraria o histórico no aparelho, porque o Hermes do RN 0.81 não tem esse método. Entrou uma regra de lint que proíbe o uso.
- Um 401 durante a drenagem marcava o lançamento como recusado para sempre. Era uma falha na junção das Tasks 1 e 4: o interceptor devolve 401 quando o refresh falha.
- Faltava drenar logo depois de enfileirar e ao puxar o histórico.
- O aviso de saída prometia enviar lançamentos que o servidor já tinha recusado.
- O texto da recusa podia sair técnico.
- Uma foto copiada pela metade ficava órfã no disco.
- As pendências sumiam enquanto o histórico carregava.
- Uma linha corrompida no SQLite travava a fila.

### Ainda falta (depende do Daniel)
- Build nova do dev client (os módulos nativos `expo-sqlite` e `expo-network` exigem) e a conferência no aparelho da seção "Execução", item 5.
- Prod: o back (#1222) vai antes do app.

### Decisões tomadas na execução
- A Task 5 registra o handler do abastecimento num hook próprio (`useFuelEntryOutboxHandler`), montado antes do `useOutboxSync` no layout, em vez de dentro do `useOutboxSync`. Assim a fila não sabe nada de abastecimento.
- As Tasks 3–6 rodaram num worktree com `node_modules` próprio (yarn), não com junction, porque o `expo install` escreveria no `node_modules` do checkout principal.
- Os passos de aparelho (Task 3, passo 5, e Execução, item 5) ficaram para depois da build nova. Sem aparelho na sessão, um defeito nativo do SQLite só aparece lá.
- As Tasks 1 e 2 foram feitas em paralelo, porque estão em repositórios diferentes.
- As Tasks 3–6 começaram a partir da `main` de antes da #112, sem empilhar a PR. Elas não tocam nos arquivos da Task 1, e a `main` foi mergeada na branch antes da revisão final.
- O hook de pre-commit barrava qualquer commit por erros de ordem de import já existentes em 8 arquivos. Foi aplicado `expo lint --fix` só nesses imports, num commit separado (`38b9c8f`), sem `--no-verify`.
- Na Task 6, "sem pendência, sai direto como hoje" foi lido como manter o modal "Deseja realmente sair?", que já existia.
- Na drenagem (revisão final, item 2): se o motorista sai da conta durante um envio, um erro deixa o lançamento intacto, inclusive um 400, e ele é reclassificado no próximo login. Um sucesso tira o lançamento da fila.
- O aviso de saída conta só os PENDING na frase "serão enviados". Os recusados ganham uma frase própria.

### Backlog
- **Troca de motorista durante um upload da fila:** o interceptor de 401 pode refazer o envio do anterior com o token do novo. A janela é estreita (logout e login durante um upload). A correção é marcar as requisições da drenagem para o interceptor não refazer, ou abortá-las na troca.
- **Lançamento enfileirado durante uma drenagem em curso:** reaproveita a drenagem que listou a fila antes dele, então espera o próximo gatilho. Não perde nada, só atrasa. A correção é uma flag de nova drenagem ou listar a fila de novo ao fim.
- Teste da store SQLite com mock do `expo-sqlite` (abertura única do banco, mapeamento da linha). Hoje a persistência só é provada no aparelho.
- A store SQLite notifica mudança sem checar `changes > 0`, diferente da store em memória.
- A store em memória (web) compartilha as referências de `payload` e `files`.
- Faltam testes de URI de foto sem extensão ou com `?query`.
- O `try/catch` do `addNetworkStateListener` engole o erro sem aviso em `__DEV__`.
- O `useOutboxItems` engole o erro do `list` sem tentar de novo.
- Uma falha em `markSent` ou `bumpAttempt` rejeita a drenagem inteira. É seguro pela idempotência, mas não tem teste.
- O teste "sem handler" usa `undefined as never`.
- O `(auth)/_layout.tsx` não tem teste de render que pegue a remoção do `useOutboxSync()`.
- O `DrainResult` não diz que a drenagem foi cancelada.
- O barrel `fuelEntry/index.ts` exporta `*` do `fuelEntryAPI` e expõe o objeto; um export só de tipo bastaria.
- O `useOutboxOwner` mora em `useOutboxSync.ts`, então o domínio depende do barrel do outbox. Os mocks do Jest escondem um import estático errado.
- Testes que faltam no abastecimento:
  - o teste de falha ao enfileirar não confere o texto da mensagem;
  - um 2º toque não tem teste de gerar `filledAt` novo.
- O `enviar()` tem `try/catch` aninhado; dá para extrair um `tentarFila`.
- O estilo de `fuelContextStorage.ts` (indentação e ponto e vírgula) difere do resto.
- O teste do menu não aperta "Sair" no modal (deveria conferir `removeCredentials` chamado uma vez).
- Falta teste da tela de erro da 1ª página do histórico com pendências.
- O `LinhaPendente` duplica o layout de `Linha`.
- O botão Descartar não fica visualmente desabilitado durante o descarte.
- Task 1: o `bootOffline.test` não confere que o `updateToken` recebe o token antigo.
- Task 2: `filledAt: ''` vale como ausente, mas não tem teste.

## Parte 2: execução da rota offline

Plano detalhado: `project-docs/superpowers/plans/2026-12-14-offline-parte2-execucao-da-rota.md`. As duas decisões de produto foram tomadas em 14/12/2026, e o detalhe delas está abaixo.

1. **Código de retirada e entrega sem rede — DECIDIDO em 14/12/2026: conferência no envio + dígito verificador.**
   - O aparelho **nunca** recebe o código, nem hash, nem cifrado. Com 4 dígitos (10.000 combinações), qualquer material de conferência no aparelho é quebrado por força bruta em minutos, e iria para todos os motoristas em todas as paradas. Isso desfaria a regra "o motorista nunca recebe o código".
   - Online, nada muda: o servidor confere na hora (`service.service.ts:2214` e `:2902`).
   - Offline, o motorista digita o código e a ação vai para a fila. Na sincronização o servidor confere. Se não bater, a ação **não é desfeita**: fica marcada como "código não confere" (registro de auditoria, como o `CODE_BYPASS`) e a central é alertada. Foto, assinatura e GPS ficam como prova.
   - **Dígito verificador:** o código passa a ter 4 dígitos sorteados + 1 verificador (5 no total), pelo algoritmo de **Damm**. Ele pega todo erro de um dígito e toda troca de dois dígitos vizinhos, e o Luhn não pega a troca 09↔90. O app confere o verificador offline e avisa "Código inválido, confira com o cliente" sem saber qual é o código certo. Isso só pega engano de digitação; a fraude continua sendo pega pelo servidor.
   - **Transição:** serviços já criados mantêm o código de 4 dígitos. Para esses, o app não confere offline e o servidor confere na sincronização. Os novos nascem com 5 dígitos nos três caminhos de criação (único, lote otimizado e lote REST), no e-mail ao cliente e no painel.
   - **Configuração por empresa — DECIDIDO em 14/12/2026:** nova chave `params.confirmationCode.allowOfflineCheck` (padrão **desligado**), ao lado de `requirePickupCode`, `requireDeliveryCode` e `allowCodeBypass`, na seção "Códigos de confirmação" do painel.
     - **Ligada:** offline, o motorista digita e o servidor confere depois ("aceita e marca"). A empresa assume o risco: o servidor não tem como provar que a ação foi mesmo offline, então funciona como um bypass auditado.
     - **Desligada:** a parada com código exige rede. Sem sinal, o app bloqueia a conclusão com a mensagem "Esta parada exige conexão para conferir o código." Se `allowCodeBypass` estiver ligado, o motorista ainda pode seguir pelo bypass com motivo, que vai para a fila como hoje vai direto.
     - O padrão desligado mantém o comportamento atual para quem já usa código: nenhuma empresa passa a aceitar conferência posterior sem escolher.
2. **Conflito entre ação offline e mudança da central — DECIDIDO em 14/12/2026: junção automática quando dá, o operador escolhe quando não dá (estilo merge do Git), sem descartar nada e com tudo auditado.**
   - **Unidade de conflito:** a situação da parada (`status` do Service). Mudanças em campos diferentes não conflitam.
   - **Três regras:**
     1. *Partes diferentes* → junção automática (ex.: o operador corrigiu o endereço e o motorista entregou).
     2. *Fato físico × plano* → o fato do motorista vence sozinho, a central é avisada e o motorista que perdeu a parada também. Fato não se desfaz.
     3. *Fato × fato*, ou *fato × decisão comercial* → conflito pendente; **o operador escolhe** qual versão vale.
   - **Casos de referência:**

     | Motorista, offline | Operador, no mesmo intervalo | Resultado |
     |---|---|---|
     | Entregou | Mudou endereço ou janela | Junção automática |
     | Entregou | Reatribuiu ou moveu de rota | A entrega vale; remove da rota do outro; avisa os dois |
     | Insucesso | Reagendou para outro dia | Junção: o insucesso fica registrado e o reagendamento é mantido |
     | Entregou | Cancelou o pedido | **Operador escolhe:** manter a entrega (o cancelamento vira tratamento, ex.: devolução) ou manter o cancelamento (a entrega fica contestada) |
     | Insucesso | Finalizou como entregue pela central | **Operador escolhe** qual fato vale |

   - **Nada é descartado:** a ação do motorista é guardada inteira (payload, fotos, assinatura, GPS, hora do evento) num registro de conflito até a decisão. Enquanto isso, a parada aparece como "conflito pendente" no monitoramento.
   - **Rastreabilidade:** as duas versões, quem decidiu, quando e o motivo. Reaproveitar a auditoria de overrides do operador (a mesma do `CODE_BYPASS`), com um kind novo para a resolução de conflito.
   - **Efeitos só depois da decisão:** webhook ao ERP, e-mail ao cliente, frete do motorista e indicadores (SLA, atraso) só disparam quando o conflito é resolvido, sempre com a **hora real do evento**, não a da decisão.
   - **O motorista é avisado do resultado** (notificação), para não achar que a ação sumiu.
   - **Interface:** uma lista simples "Conflitos para resolver" no painel, com as duas versões lado a lado e os botões de escolha. Os conflitos devem ser raros: exigem sinal perdido e a central mexendo na mesma parada no mesmo intervalo.

Conteúdo previsto:
- Leitura da rota do dia, paradas, motivos e formulários guardados no aparelho.
- As ações da parada (`start`, `start-attendance`, `checkLine`, `completion-details`, `fail`, `occurrence`, respostas de formulário, encerrar rota) na mesma fila desta Parte 1, com novos `OutboxKind`.
- No back: chave de idempotência e hora do evento nessas rotas, que hoje não têm.
