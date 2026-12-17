# App do motorista offline — Parte 2: execução da rota offline

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o motorista executa a rota inteira sem rede: inicia a rota, atende as paradas, conclui ou registra insucesso, conclui a rota. Tudo fica numa fila e é sincronizado quando a rede volta. Conflitos com a central se resolvem sozinhos quando dá e, quando não dá, vão para o operador escolher.

**Architecture:** online, nada muda: o app continua chamando os endpoints de hoje. Offline, cada ação entra na fila da Parte 1 com um id próprio, a hora do evento e o `updatedAt` da parada que o motorista viu. O app projeta a ação no cache local para o wizard seguir. Na sincronização, o app manda cada ação para um **endpoint único de sincronização** no back. Esse endpoint:
- garante idempotência pelo id da ação;
- aplica a ação pelos serviços de hoje, com a hora do evento num contexto da requisição (`eventNow()`);
- classifica o resultado (aplicada, juntada, fato prevaleceu, mesmo resultado, conflito pendente, ignorada, recusada);
- guarda tudo numa tabela `driver_sync_actions`, que também é a caixa de conflitos do painel.

A leitura offline vem do cache do React Query persistido em `expo-sqlite/kv-store`, pré-carregado quando a rota abre.

**Tech Stack:** app: Expo SDK 54, React Query 5 (`@tanstack/react-query-persist-client`, `@tanstack/query-async-storage-persister`), `expo-sqlite` (kv-store), `expo-network` e a fila da Parte 1. Back: NestJS, Prisma, `AsyncLocalStorage`. Painel: Next.js (agility-frontend-platform).

**Spec:** seção "Parte 2" de `project-docs/superpowers/plans/2026-12-14-offline-sessao-e-abastecimento.md` (decisões de 14/12/2026: código de confirmação e conflito). **Depende da Parte 1 mergeada**, porque usa a fila (`OutboxStore`, `drainOutbox`, `registerOutboxHandler`), a sessão sem rede e `expo-sqlite`/`expo-network`.

## Global Constraints

- PRs: app → `main` (agility-app); back → `development` (agility-services); painel → `development` (agility-frontend-platform).
- **Online não muda.** Os endpoints atuais continuam com o mesmo contrato e o mesmo comportamento. Só o caminho de sincronização é novo.
- Hora do evento aceita no back: no máximo **5 min no futuro** e **7 dias no passado**. São as mesmas constantes da Parte 1, que passam a morar em `src/common/clock/event-time.rules.ts`.
- **Ações que entram na fila (8):** `ROUTING_START`, `SERVICE_START`, `SERVICE_ATTENDANCE`, `LINE_CHECK`, `FORM_ANSWER`, `SERVICE_COMPLETION`, `SERVICE_OCCURRENCE` e `ROUTING_COMPLETE`.
- **Só online, com aviso "Disponível só com internet." quando sem rede:** aceitar oferta, handoff no CD, reabrir parada, trocar equipamento e consultar equipamento.
- **Rascunho offline:** fica só local (`paradaDraftStorage`); `PUT /draft` não entra na fila.
- Migrations seguem o padrão do repo: OWNER, política RLS por `company_id` (e `branch_id` onde houver) e número de migration conferido contra a `development` recém-buscada.
- Código de confirmação: o aparelho **nunca** recebe o código nem um hash dele.
- Textos para o motorista e para o operador em pt-BR, sem jargão técnico.
- Antes de cada commit: `tsc` e a suíte do repo. No back, rodar também as specs de arquitetura.

## Review Focus

1. **Central cancela enquanto o motorista entrega offline** → `CONFLICT_PENDING`: o pedido continua CANCELED, e nenhum e-mail, webhook, pagamento ou frete sai até a decisão. (Task 5: `cancelado + conclusão offline não dispara efeito`.)
2. **A mesma ação chega duas vezes** (timeout e reenvio) → processada uma vez; a segunda chamada devolve o mesmo resultado. (Task 4: `reenvio do mesmo id devolve o resultado gravado`.)
3. **Ações seguintes de uma parada em conflito** (ex.: o formulário depois da conclusão) → anexadas ao conflito, não aplicadas. (Task 5: `ação de parada com conflito pendente é anexada`.)
4. **App fechado no meio da rota offline** → ao abrir, a rota aparece do cache persistido, com as projeções locais ("Aguardando envio"), e a fila está intacta. (Task 9: teste do filtro do persister; conferência no aparelho na Task 13.)
5. **Motorista sincroniza uma parada que nunca foi dele** → `REJECTED` "Parada não pertence à sua rota." (Task 5: `sem evidência de posse é recusada`.)

---

## Bloco A — Código de confirmação com dígito verificador

### Task 1: Damm, 5 dígitos e `allowOfflineCheck` (agility-services)

**Files:**
- Create: `src/service/utils/damm.ts`, `src/service/utils/damm.spec.ts`
- Modify: `src/service/utils/confirmation-code.util.ts` (`gen4` vira `genCode`), `src/company/entities/company.entity.ts` (~136), `src/company/dto/update-operational-settings.dto.ts` (`ConfirmationCodeSettingsDto`, ~18), `src/service/service/service.service.ts` (validação da coleta ~2183-2220 e da entrega ~2894-2912; flags anexadas no `findOne`/`toActorJson`)
- Test: `damm.spec.ts`, `confirmation-code.util.spec.ts`, spec do serviço

**Interfaces:**
- Produces: `dammCheckDigit(digits: string): string`, `isValidDamm(code: string): boolean`, `generateConfirmationCode(): string` (4 dígitos de `crypto.randomInt` + 1 verificador; substitui o `Math.random`). Flags do serviço ganham `allowOfflineCheck: boolean`. Chave nova em `params.confirmationCode.allowOfflineCheck` (padrão `false`).

- [ ] **Step 1: Testes que falham**
  - `dammCheckDigit('572')` → `'4'`; `isValidDamm('5724')` → `true`.
  - Para 200 códigos gerados: todos têm 5 dígitos e `isValidDamm`; trocar qualquer dígito, ou trocar dois vizinhos diferentes de lugar, sempre dá `false`.
  - A validação da entrega aceita o código legado de 4 dígitos igual ao gravado e o código de 5 dígitos igual ao gravado; recusa qualquer outro, como hoje.
  - `PATCH /companies/me/operational-settings` com `{ confirmationCode: { allowOfflineCheck: true } }` grava e preserva as outras chaves; `GET /services/:id` como motorista devolve `confirmationCode.allowOfflineCheck`.
- [ ] **Step 2:** os testes falham.
- [ ] **Step 3: Implementar.** Tabela de Damm padrão (quasigrupo 10×10 de Damm, 2004) como constante. Os serviços já criados mantêm os 4 dígitos.
- [ ] **Step 4:** testes do módulo, `tsc` e specs de arquitetura verdes.
- [ ] **Step 5: Commit** `feat(codigo): código de confirmação com dígito verificador Damm e opção de conferência offline`.

### Task 1b: Código vai ao cliente quando a rota é atribuída (agility-services)

Decidido em 14/12: com `allowOfflineCheck` ligado, o cliente recebe o código antes do "A caminho", porque o "A caminho" offline só chega ao back na sincronização.

**Files:**
- Modify: `src/routing/service/routing-notification.service.ts` (novo `emitRouteAssigned`; chamado onde hoje se chama `logRoutingPublished` com motorista definido e `logRoutingAccepted`), `src/email-notification/listeners/email-notification.listener.ts`, `src/email-notification/service/email-notification.service.ts` (novo `sendConfirmationCodesForRouting`, reaproveitando o template e os campos `pickupCode`/`deliveryCode` do `sendServiceStartedEmail` ~210-265)
- Test: specs do listener e do serviço de e-mail

**Interfaces:**
- Produces: evento `route.assigned` (`RouteAssignedEvent { companyId, routingId, driverId }`), `sendConfirmationCodesForRouting(companyId, routingId): Promise<void>`; coluna `services.confirmation_code_sent_at` (timestamp, nula).

- [ ] **Step 1: Testes que falham**
  - Empresa com `allowOfflineCheck: true`, rota atribuída com 3 pedidos (2 com código, 1 sem): sai 1 e-mail por pedido com código, e `confirmation_code_sent_at` é preenchido nos 2.
  - Empresa com `allowOfflineCheck: false`: nenhum e-mail novo; o `service.started` segue como hoje.
  - Rota reatribuída a outro motorista: não reenvia para pedido com `confirmation_code_sent_at` preenchido.
  - `service.started` de pedido com `confirmation_code_sent_at` preenchido manda o e-mail de "a caminho" **sem** repetir o código.
- [ ] **Step 2:** os testes falham.
- [ ] **Step 3: Implementar.** Migration da coluna, com o número conferido na `development` recém-buscada (outras sessões criam migrations em paralelo).
- [ ] **Step 4:** testes do módulo, `tsc` e specs de arquitetura verdes.
- [ ] **Step 5: Commit** `feat(codigo): envia o código ao cliente na atribuição da rota quando a conferência offline está ligada`.

### Task 2: Damm no app (agility-app)

**Files:**
- Create: `src/domain/agility/service/damm.ts`, `src/domain/agility/service/__tests__/damm.test.ts`
- Modify: `src/domain/agility/service/codeGate.ts` (expor `allowOfflineCheck`), `src/app/(auth)/(tabs)/rotas-detalhadas/[id]/parada/[pid]/_components/shared/PickupCodeCard.tsx` (máx. 4 → 5), `.../shared/SharedEtapaFinalizacao.tsx` (input ~260, mesma regra), DTO `ServiceResponse.confirmationCode`

**Interfaces:**
- Produces: `isValidDamm(code: string): boolean` (mesmo algoritmo e mesmos vetores da Task 1); `resolveCodeRequirement` passa a devolver `{ required, allowBypass, allowOfflineCheck }`; `codeLooksValid(code: string): boolean`, que vale `true` para 4 dígitos (legado, sem conferência) e, para 5 dígitos, devolve `isValidDamm`.

- [ ] **Step 1: Testes que falham:** os vetores da Task 1; `codeLooksValid('1234')` → `true`; `codeLooksValid('57240')` → `false`; `codeLooksValid('5724')` → `true`; o card aceita 5 dígitos.
- [ ] **Step 2:** falham. **Step 3:** implementar. **Step 4:** suíte e `tsc` verdes.
- [ ] **Step 5: Commit** `feat(codigo): app aceita código de 5 dígitos e confere o dígito verificador`.

### Task 3: Opção no painel (agility-frontend-platform)

**Files:**
- Modify: `src/app/settings/components/SettingsCompany.tsx` (`persistConfirmationCode` ~352-366, JSX ~872), tipo `CompanyParams.confirmationCode`
- Test: teste da seção, se existir; senão um teste novo da seção

- [ ] **Step 1:** teste: o toggle "Permitir conferência posterior do código (sem internet)" envia `{ confirmationCode: { allowOfflineCheck: true } }` pela mutação única que já existe (comentário ~402). Texto de ajuda: "Sem internet, o motorista segue a entrega e o código é conferido quando a conexão voltar. Se não bater, a central é avisada."
- [ ] **Step 2-4:** falha → implementar → verde (`tsc`, lint, testes).
- [ ] **Step 5: Commit** `feat(configuracoes): opção de conferência posterior do código`.

---

## Bloco B — Sincronização no back (agility-services)

### Task 4: Hora do evento, tabela e endpoint de sincronização (núcleo)

**Files:**
- Create: `src/common/clock/event-clock.ts`, `src/common/clock/event-time.rules.ts`, `src/driver-sync/` (module, controller, `dto/driver-sync-action.dto.ts`, `service/driver-sync.service.ts`, `repository/`), migration da tabela `driver_sync_actions` e da coluna `services.sync_conflict_pending`
- Modify: `prisma/schema.prisma`; trocar `new Date()` por `eventNow()` nos pontos de evento: `prisma-service.repository.ts` (`startDate` ~1554, atendimento ~2285, `failedAt` ~1915, ocorrência ~2011, `endDate`/conclusão ~1744, `recordHistory` ~135 passa a preencher `occurredAt`), `checkedAt` em `checkMaterial`, `prisma-routing.repository.ts` (`startedAt` ~706, `completedAt` ~776), `webhook-outbox.writer.ts:99` (`occurredAt`); `fuel-entry` passa a importar a regra de `event-time.rules.ts`
- Test: `event-clock.spec.ts`, `driver-sync.service.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // event-clock.ts
  export function runWithEventTime<T>(ctx: { occurredAt: Date; offline: boolean }, fn: () => Promise<T>): Promise<T>;
  export function eventNow(): Date;                 // fora do contexto = new Date()
  export function isOfflineSync(): boolean;         // fora do contexto = false
  // event-time.rules.ts
  export const MAX_EVENT_FUTURE_MS = 5 * 60_000;
  export const MAX_EVENT_BACKDATE_MS = 7 * 24 * 60 * 60_000;
  export function assertEventTimeAcceptable(occurredAt: Date, now: Date): void; // 400 'Hora da ação fora do limite aceito.'
  // DTO
  export type DriverSyncKind = 'ROUTING_START' | 'SERVICE_START' | 'SERVICE_ATTENDANCE' | 'LINE_CHECK' | 'FORM_ANSWER' | 'SERVICE_COMPLETION' | 'SERVICE_OCCURRENCE' | 'ROUTING_COMPLETE';
  export class DriverSyncActionDto { id: string /*uuid*/; kind: DriverSyncKind; occurredAt: string /*ISO com fuso*/; routingId?: string; serviceId?: string; baseUpdatedAt?: string; payload: Record<string, unknown> }
  export type SyncOutcome = 'APPLIED' | 'MERGED' | 'FACT_PREVAILED' | 'SAME_RESULT' | 'CONFLICT_PENDING' | 'SKIPPED' | 'REJECTED';
  export interface SyncResult { actionId: string; outcome: SyncOutcome; message?: string; codeMismatch?: boolean }
  // POST /driver-sync/actions (motorista) → SyncResult
  ```
- Tabela `driver_sync_actions`: `id` (uuid do app), `company_id`, `branch_id?`, `driver_id`, `routing_id?`, `service_id?`, `kind`, `payload jsonb`, `occurred_at`, `base_updated_at?`, `received_at`, `outcome`, `message?`, `code_mismatch bool`, `conflict_of?` (id da ação-raiz do conflito), `resolution?` (`KEEP_DRIVER` | `KEEP_OPERATOR` | `ACKNOWLEDGED`), `resolved_by?`, `resolved_by_name?`, `resolved_at?`, `resolution_reason?`. Unique `(company_id, id)`.
- O payload de cada kind é o **mesmo DTO do endpoint online correspondente** (ex.: `SERVICE_COMPLETION` → `ServiceCompletionDetailsDto`), validado com `class-validator` antes de aplicar.

- [ ] **Step 1: Testes que falham**
  - `event-clock`: dentro de `runWithEventTime({ occurredAt: T })`, `eventNow()` devolve T, inclusive depois de `await`; fora, devolve a hora atual.
  - `reenvio do mesmo id devolve o resultado gravado`: o segundo `process` com o mesmo id não chama o serviço de domínio e devolve o `SyncResult` gravado.
  - `occurredAt` a 8 dias → `REJECTED` com a mensagem de limite; o registro é gravado.
  - `SERVICE_START` sem conflito, com `baseUpdatedAt` igual ao do banco → `APPLIED`; `startDate` = `occurredAt`; o histórico e o `webhook_events.occurred_at` = `occurredAt`.
  - Payload inválido para o DTO do kind → `REJECTED` com as mensagens do validador.
- [ ] **Step 2:** falham.
- [ ] **Step 3: Implementar** o contexto (ALS), a tabela, o DTO, o controller (`TenantRequiredGuard`, `JwtAuthGuard` e o papel de motorista, como os endpoints de motorista de hoje) e o `process` com um despachante `kind → método de domínio de hoje`. Por enquanto, sem classificação: erro de estado vira `REJECTED`, e a Task 5 substitui isso.
- [ ] **Step 4:** spec, `tsc` e arquitetura verdes.
- [ ] **Step 5: Commit** `feat(driver-sync): endpoint de sincronização com hora do evento e idempotência`.

### Task 5: Classificação e conflitos

**Files:**
- Create: `src/driver-sync/service/classify-sync.ts` (função pura), `src/driver-sync/service/driver-had-service.ts`
- Modify: `driver-sync.service.ts`; `override-audit.entity.ts` (kinds novos `OFFLINE_FACT_PREVAILED`, `OFFLINE_CONFLICT_RESOLVED`, `CODE_MISMATCH_OFFLINE`); validação de código em `service.service.ts` (~2206 e ~2902)
- Test: `classify-sync.spec.ts`, `driver-sync.service.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ClassifyInput { kind: DriverSyncKind; target: ServiceStatus | null; current: { status: ServiceStatus; assignedToId: string | null; routingId: string | null }; driverId: string; actionRoutingId?: string; transitionValid: boolean; hasPendingConflict: boolean }
  export function classifySync(i: ClassifyInput): 'APPLY' | 'APPEND_TO_CONFLICT' | 'SKIP' | 'SAME_RESULT' | 'FACT_PREVAILS' | 'CONFLICT' | 'REJECT';
  export async function driverHadService(tx, args: { driverId: string; serviceId: string; routingId: string; since: Date }): Promise<boolean>;
  ```
- **Alvo de cada kind:** `SERVICE_START` → IN_PROGRESS; `SERVICE_ATTENDANCE` → IN_ATTENDANCE; `SERVICE_COMPLETION` → COMPLETED; `SERVICE_OCCURRENCE` → FAILED, ou o status que o motivo produz online. `LINE_CHECK`/`FORM_ANSWER` não têm alvo de status.
- **Regras, nesta ordem:**
  1. Conflito pendente na parada → `APPEND_TO_CONFLICT`. Grava com `conflict_of` = a raiz e não aplica.
  2. A parada continua do motorista e na mesma rota, e a transição é válida → `APPLY`. O resultado é `APPLIED` se `updatedAt == baseUpdatedAt`; senão é `MERGED` (regra 1 da decisão: partes diferentes).
  3. `SERVICE_START`, `LINE_CHECK` e `FORM_ANSWER` em parada que mudou de dono ou de status → `SKIP` (`SKIPPED`, guardada).
  4. O status atual já é o alvo da ação → `SAME_RESULT` (payload guardado: fotos e assinatura do motorista não se perdem).
  5. A parada saiu do motorista ou da rota (reatribuída, movida ou liberada), o status não é terminal e a ação é um fato (ATTENDANCE, COMPLETION ou OCCURRENCE) → `FACT_PREVAILS` se `driverHadService`; senão `REJECT` 'Parada não pertence à sua rota.'
  6. CANCELED × COMPLETION; COMPLETED × OCCURRENCE; FAILED × COMPLETION → `CONFLICT`.
  7. O resto → `REJECT`.
- **`FACT_PREVAILS`:** dentro de uma tx, devolve a parada à rota do motorista pelo mesmo caminho da transferência de hoje (ator sistema), aplica a ação, grava o `OFFLINE_FACT_PREVAILED` e chama `notifyDriverOfServiceChange` para o motorista que tinha recebido a parada.
- **`CONFLICT`:** não aplica nada; `services.sync_conflict_pending = true`. Nenhum efeito sai.
- **`driverHadService`:** é verdadeiro se (a) `assignedToId` é o motorista; ou (b) existe `RoutingOverride` `OPERATOR_SERVICE_TRANSFER`/`RELEASE`/`RELOCATION` com o `serviceId`, `routingId` = rota do motorista e `occurredAt >= since`; ou (c) troca de motorista da rota auditada. Conferir se o `replace-resource` (`routing-assign-resource.service.ts:438`) audita; se não auditar, acrescentar o kind `OPERATOR_ROUTING_DRIVER_REPLACED` lá, nesta task.
- **Código offline:** com `isOfflineSync()` e `allowOfflineCheck` ligado, código errado **não** lança erro: aplica, grava `CODE_MISMATCH_OFFLINE` e devolve `codeMismatch: true`. Com a opção desligada, a regra é a de hoje (`REJECT`).

- [ ] **Step 1: Testes que falham**
  - `classify-sync.spec.ts`: uma linha por regra, e as 5 linhas da tabela da decisão (endereço mudou → APPLY/MERGED; reatribuída → FACT_PREVAILS; reagendada → APPLY; cancelada × conclusão → CONFLICT; finalizada pela central × insucesso → CONFLICT).
  - `cancelado + conclusão offline não dispara efeito`: nenhum `webhookEvent.create`, nenhum `eventEmitter.emit`, nenhum `Payment`; o pedido segue CANCELED; `sync_conflict_pending = true`.
  - `ação de parada com conflito pendente é anexada`: o `FORM_ANSWER` depois de uma conclusão em conflito → `CONFLICT_PENDING` com `conflict_of`.
  - `sem evidência de posse é recusada`.
  - `fato prevalece devolve a parada à rota e avisa o outro motorista`.
  - `código errado offline com a opção ligada aplica e marca`; com a opção desligada → `REJECTED` 'Código de entrega inválido'.
- [ ] **Step 2:** falham. **Step 3:** implementar. **Step 4:** verde.
- [ ] **Step 5: Commit** `feat(driver-sync): classificação de conflitos e fato prevalece`.

### Task 6: Caixa de conflitos e resolução (endpoints do operador)

**Files:**
- Create: `src/driver-sync/controller/driver-sync-conflicts.controller.ts`, `src/driver-sync/service/resolve-conflict.service.ts`
- Modify: caminho de transição forçada na resolução (repositório de serviço), sem mudar `VALID_TRANSITIONS` para o online
- Test: `resolve-conflict.service.spec.ts`

**Interfaces:**
- Produces (papéis: os mesmos do `GET overrides`):
  - `GET /driver-sync/conflicts?status=PENDING|RESOLVED&page&limit` → `{ data: ConflictView[], total }`, onde `ConflictView` = { id, kind, serviceId, serviceCode, routingCode, driverName, occurredAt, receivedAt, driverVersion: payload resumido + links das fotos, operatorVersion: status atual + último `RoutingOverride` da parada, codeMismatch, appendedCount }.
  - `GET /driver-sync/conflicts/count` → `{ pending: number }`.
  - `POST /driver-sync/conflicts/:id/resolve` com corpo `{ choice: 'KEEP_DRIVER' | 'KEEP_OPERATOR' | 'ACKNOWLEDGE'; reason: string }` → `ConflictView`.
- **Regras da resolução:**
  - `KEEP_DRIVER`: reaplica a raiz e as ações anexadas, em ordem, dentro de `runWithEventTime(occurredAt original)`, permitindo só estas transições: CANCELED→COMPLETED, FAILED→COMPLETED e COMPLETED→FAILED. Os efeitos (webhook, e-mail, push, pagamento, frete) saem agora, com a hora do evento.
  - COMPLETED→FAILED quando a finalização já gerou `Payment` → 409 'A finalização da central já gerou pagamento; trate pelo financeiro.' A opção fica desabilitada no painel (a view traz `keepDriverBlockedReason`).
  - `KEEP_OPERATOR`: marca as ações como resolvidas, sem aplicar. O payload continua guardado.
  - `ACKNOWLEDGE`: só para `codeMismatch` (ciente).
  - Todas: gravam `OFFLINE_CONFLICT_RESOLVED` com as duas versões em `overriddenValues`, limpam `sync_conflict_pending` quando não sobra pendência na parada e avisam o motorista (`notifyDriverOfServiceChange`, com o texto "A central revisou a parada <código>: <resultado>.").

- [ ] **Step 1: Testes que falham:** uma resolução de cada tipo; o 409 do pagamento; a segunda resolução do mesmo conflito → 409 'Conflito já resolvido.'; o motorista é avisado; a flag é limpa.
- [ ] **Step 2-4:** falham → implementar → verde.
- [ ] **Step 5: Commit e PR** do Bloco B: `feat(driver-sync): caixa de conflitos e resolução pelo operador`.

---

## Bloco C — App: leitura offline, fila de ações e telas (agility-app)

### Task 7: Rede no React Query

**Files:**
- Modify: `src/app/_layout.tsx` (~153, QueryClient)
- Create: `src/services/network/onlineManagerSetup.ts`
- Test: `src/services/network/__tests__/onlineManagerSetup.test.ts`

**Interfaces:**
- Produces: `setupOnlineManager(): void` (`onlineManager.setEventListener` com `Network.addNetworkStateListener`, `setOnline(!!state.isConnected)`).
- **Decisão:** as queries ficam em `networkMode: 'online'` (padrão: sem rede, pausam e mantêm os dados em cache, em vez de dar erro). As mutations passam a `networkMode: 'always'`, para manter o comportamento de hoje: erro na hora, que a Parte 1 usa para mandar para a fila.

- [ ] **Step 1:** teste: o listener chama `setOnline(false)` com `{ isConnected: false }` e devolve a função de remoção.
- [ ] **Step 2-4:** falha → implementar → suíte inteira verde (conferir que nenhuma mutation passou a ficar pausada).
- [ ] **Step 5: Commit** `feat(offline): React Query sabe quando está sem rede`.

### Task 8: Linhas e formulários da parada no React Query

**Files:**
- Modify: `src/app/(auth)/(tabs)/rotas-detalhadas/[id]/parada/[pid]/_context/ParadaContext.tsx` (`fetchLines` ~589-631, `fetchFormGroups` ~714-732)
- Test: teste do ParadaContext que já cobre linhas/formulários, ou um novo

**Interfaces:**
- Produces: as linhas sob `['serviceLines', serviceId, 'items' | 'materials']` (a mesma chave de `useGetServiceLines`) e os formulários sob `['form-groups', id]`, buscados por `queryClient.fetchQuery`. O estado local do contexto continua igual para as telas.

- [ ] **Step 1:** teste: com o cache já preenchido nessas chaves e a API rejeitando `AU-000`, o contexto mostra as linhas e os formulários do cache.
- [ ] **Step 2-4:** falha → implementar → verde.
- [ ] **Step 5: Commit** `refactor(parada): linhas e formulários passam pelo cache do React Query`.

### Task 9: Cache persistido e pré-carga da rota

**Files:**
- Create: `src/services/offline/queryPersister.ts`, `src/services/offline/prefetchRouteForOffline.ts`
- Modify: `src/app/_layout.tsx` (`PersistQueryClientProvider`; limpar o cache persistido no login/logout ~61-74), `src/app/(auth)/(tabs)/rotas-detalhadas/[id]/_hooks/useRouteDetails.ts` (chamar a pré-carga)
- Test: `queryPersister.test.ts`, `prefetchRouteForOffline.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const ROUTE_OFFLINE_KEY_PREFIXES: readonly (readonly unknown[])[]; // ['routings','my-routings'], ['routings',<id>], ['routings','map-data'], ['routings','pending-returns'], ['routings','non-delivered'], ['services','routing'], ['services',<id>], ['serviceLines'], ['form-groups'], ['order-occurrence-reasons'], ['driver','me']
  export function shouldPersistQuery(query: Query): boolean;   // status 'success' e chave num dos prefixos
  export function createRoutePersister(): Persister;           // createAsyncStoragePersister({ storage: kv-store do expo-sqlite, key: 'agility-query-cache' })
  export const PERSIST_MAX_AGE_MS = 48 * 60 * 60_000;
  export function persistBuster(owner: string | null): string;  // `${appVersion}:${owner ?? 'anon'}`
  export async function prefetchRouteForOffline(qc: QueryClient, routingId: string): Promise<void>; // paradas, cada parada, linhas, formulários, motivos (LAST_MILE e TRANSFER), map-data, driver/me; no máximo 4 em paralelo; erros ignorados
  ```

- [ ] **Step 1: Testes que falham:** `shouldPersistQuery` → `true` para `['services','routing','r1']` com sucesso; `false` para `['wallet','summary']` e para query com erro; o buster muda quando o dono muda; a pré-carga chama `fetchQuery` para as N paradas da rota e não lança se uma falhar.
- [ ] **Step 2-4:** falham → implementar → verde. A pré-carga roda quando a rota abre e quando ela é iniciada.
- [ ] **Step 5: Commit** `feat(offline): a rota do dia fica guardada no aparelho`.

### Task 10: Projeção local e as 8 ações na fila

**Files:**
- Create: `src/services/offline/localProjection.ts`, `src/services/offline/routeActions.ts`, `src/services/offline/routeActionHandlers.ts`
- Modify: `src/services/outbox/outboxTypes.ts` (novos `OutboxKind`), `src/domain/agility/service/serviceUploadUtils.ts` (exportar o upload por URI local, se já não estiver)
- Test: `localProjection.test.ts`, `routeActionHandlers.test.ts`

**Interfaces:**
- Consumes: `getOutboxStore`, `persistOutboxFiles`, `registerOutboxHandler` (Parte 1); `POST /driver-sync/actions` (Task 4).
- Produces:
  ```ts
  export type RouteActionKind = 'ROUTING_START' | 'SERVICE_START' | 'SERVICE_ATTENDANCE' | 'LINE_CHECK' | 'FORM_ANSWER' | 'SERVICE_COMPLETION' | 'SERVICE_OCCURRENCE' | 'ROUTING_COMPLETE';
  export interface RouteActionInput { kind: RouteActionKind; routingId: string; serviceId?: string; baseUpdatedAt?: string; payload: Record<string, unknown>; localFiles?: { field: 'photoProof' | 'customerSignature' | 'pickupCompletion.photoProof' | 'pickupCompletion.customerSignature'; uris: string[] }[] }
  export async function enqueueRouteAction(qc: QueryClient, input: RouteActionInput, owner: string): Promise<void>; // id = uuid; occurredAt = agora; persiste os arquivos; aplica a projeção
  export function applyLocalAction(qc: QueryClient, a: { kind: RouteActionKind; routingId: string; serviceId?: string }): void;
  export function registerRouteActionHandlers(qc: QueryClient): void;
  ```
- **Projeção** em `['services', id]` e dentro de `['services','routing',rid]`: START→IN_PROGRESS, ATTENDANCE→IN_ATTENDANCE, COMPLETION→COMPLETED, OCCURRENCE→FAILED; rota START→IN_PROGRESS, COMPLETE→COMPLETED. Marca `__pendingSync: true`.
- **Handler:** sobe os arquivos locais (`/services/upload-photos`), troca as URIs pelas chaves no campo indicado (`photoProof` com vírgula na conclusão, array no insucesso, igual ao online) e faz o POST com `{ id, kind, occurredAt, routingId, serviceId, baseUpdatedAt, payload }`.
  - `REJECTED` → lança 4xx, e a fila marca FAILED com a mensagem.
  - Qualquer outro resultado → sucesso: invalida `routeStopChangedKeys`.
  - `CONFLICT_PENDING` ou `codeMismatch` → grava em `syncNoticesStorage`, para a Task 12 mostrar.

- [ ] **Step 1: Testes que falham:** a projeção de cada kind; o handler monta o `photoProof` com as chaves na ordem das fotos; `REJECTED` vira erro 4xx com a mensagem do back; `CONFLICT_PENDING` grava o aviso.
- [ ] **Step 2-4:** falham → implementar → verde.
- [ ] **Step 5: Commit** `feat(offline): ações da rota na fila com projeção local`.

### Task 11: Ligar as telas à fila

**Files:**
- Modify: `.../parada/[pid]/_hooks/useStopActions.ts` (start ~101, start-attendance ~187), `.../_hooks/useServiceCompletion.ts` (`handleFinalizar` ~139-310), `.../insucesso/index.tsx` (~245-283), `ParadaContext.tsx` (check ~633, `submitFormAnswers` ~743, upload incremental de fotos ~952-1061), `.../rotas-detalhadas/[id]/_hooks/useRouteActions.ts` (start ~226, complete ~244), `.../_components/PreRotaFormulario.tsx` (~35-63), `P/index.tsx` (complete ~322); telas de oferta, handoff, reabrir parada e troca de equipamento (aviso de "só com internet")
- Test: testes das telas e hooks citados

**Interfaces:**
- Consumes: `enqueueRouteAction`, `isValidDamm`/`codeLooksValid`, `resolveCodeRequirement` (Tasks 2 e 10); `onlineManager.isOnline()`.
- **Regra única:** online → o caminho de hoje. Se o caminho de hoje falhar com `erroDeRede`, ou se já estiver offline → `enqueueRouteAction` e o wizard segue como em sucesso. `handleStartAttendance` devolve `true`.
- **Fotos offline:** o upload incremental não marca erro sem rede; a foto fica com `__uploadStatus: 'offline'` e a URI local, e vai em `localFiles` no enfileiramento. Assim nenhuma foto se perde.
- **Código offline:**
  - `allowOfflineCheck` desligado → bloqueia com "Esta parada exige conexão para conferir o código." Bypass com motivo segue liberado se `allowBypass`.
  - Ligado → exige `codeLooksValid`, ou mostra "Código inválido, confira com o cliente."
- **Pré-rota:** a resposta e o start entram em sequência na fila (`FORM_ANSWER` com `entityType ROUTING`, depois `ROUTING_START`).

- [ ] **Step 1: Testes que falham** (um por ponto de ligação): sem rede, "Estou aqui" enfileira `SERVICE_ATTENDANCE` com o código e avança; "Finalizar" enfileira `SERVICE_COMPLETION` com `localFiles` das fotos e da assinatura; insucesso enfileira `SERVICE_OCCURRENCE`; código de 5 dígitos inválido offline bloqueia; com a opção desligada, offline bloqueia; oferta e handoff offline mostram "Disponível só com internet."
- [ ] **Step 2-4:** falham → implementar → suíte inteira e `tsc` verdes.
- [ ] **Step 5: Commit** `feat(offline): executar a rota sem internet`.

### Task 12: Indicadores para o motorista

**Files:**
- Create: `src/components/OfflineBanner/OfflineBanner.tsx`, `src/services/offline/syncNoticesStorage.ts`
- Modify: card de parada (`src/components/ParadaCard/`), tela da rota, histórico de abastecimento (reaproveitar o "Aguardando envio" da Parte 1)
- Test: testes dos componentes

- [ ] **Step 1: Testes que falham:**
  - O banner "Sem internet — N ações aguardando envio" aparece offline ou com fila não vazia, e some com a fila vazia e online.
  - Parada com `__pendingSync` mostra "Aguardando envio".
  - O aviso de conflito mostra "A central vai revisar a parada <código>."
  - O aviso de `codeMismatch` mostra "O código informado na parada <código> não confere. A central foi avisada."
  - A ação FAILED mostra "Não enviado: <mensagem>".
- [ ] **Step 2-4:** falham → implementar → verde.
- [ ] **Step 5: Commit e PR** do Bloco C: `feat(offline): avisos de envio pendente e de conflito`.

### Task 13: Conferência no aparelho (sem commit de código)

- [ ] Build nova do dev client. Usar o tenant `transportadora-express` com códigos ligados e `allowOfflineCheck` ligado.
- [ ] Modo avião depois de abrir a rota → fechar o app → abrir: rota e paradas visíveis.
- [ ] Offline: iniciar rota, "A caminho", "Estou aqui" com código válido, conferir itens, formulário, finalizar com fotos e assinatura, insucesso em outra parada, concluir rota. Sair do modo avião: tudo chega, com as horas do toque (conferir no painel: horários da parada, atraso e webhook).
- [ ] Conflito: offline, concluir a parada X; pelo painel, cancelar X (ocorrência CANCEL_ORDER); voltar a rede → "Conflitos para resolver" com 1 item; escolher "Manter a do motorista" → X COMPLETED, e e-mail e webhook saem.
- [ ] Código errado de 5 dígitos com o dígito verificador certo (outro código válido) → a conclusão chega com "código não confere" na caixa do painel.

---

## Bloco D — Painel (agility-frontend-platform)

### Task 14: "Conflitos para resolver" e selo no monitoramento

**Files:**
- Create: `src/app/conflitos-sincronizacao/page.tsx`, `.../SyncConflictsPage.tsx`, `.../components/SyncConflictList.tsx`, `.../components/ResolveConflictModal.tsx`, `src/domain/agility/driverSync/` (API, `useSyncConflicts`, `useSyncConflictsCount`, `useResolveSyncConflict`)
- Modify: `src/domain/queryKeys.ts`, `src/components/common/Sidebar.tsx` (~97, ~489: item com contador, como o "Consumo anômalo"), `src/app/monitoring/components/modals/StopPointDetailsModal.tsx` (`normalizeStatusLabel` ~194 / `statusPillClass` ~205), `RoutCardRow.tsx` (`stopColorClass` ~218), tipo `ServiceResponse` (`syncConflictPending`)
- Test: testes da lista, do modal e do selo

**Interfaces:**
- Consumes: os endpoints da Task 6. O padrão a copiar é `src/app/consumo-anomalo/` + `useFuelAnomalies`.
- **Modal:** versões lado a lado ("Motorista (offline, <hora>)" × "Central (<quem>, <hora>)"), fotos do motorista, campo de motivo obrigatório e os botões "Manter a do motorista", "Manter a da central" ou, para `codeMismatch`, "Ciente". O botão do motorista fica desabilitado com `keepDriverBlockedReason`. Fecha só pelo botão, que é o padrão dos modais do painel.
- **Selo:** a parada com `syncConflictPending` mostra a pílula "Conflito pendente" e uma cor própria na faixa de paradas.

- [ ] **Step 1: Testes que falham:** a lista mostra os pendentes com contagem; resolver chama o POST com a escolha e o motivo, e some da lista; o botão desabilitado mostra o motivo; o selo aparece no modal e no card.
- [ ] **Step 2-4:** falham → implementar → verde (`tsc`, lint, testes).
- [ ] **Step 5: Commit e PR** `feat(monitoramento): conflitos de sincronização para o operador resolver`.

## Execução

Uma sessão, subagent-driven:

1. **Pré-requisito:** Parte 1 mergeada e no dev.
2. **Back:** Tasks 1 e 1b → PR. Tasks 4 a 6 → PR contra `development`, aberta depois do merge da primeira (nunca empilhada). Merge e deploy no dev.
3. **Painel:** Task 3 e Task 14 → PR, depois do back no dev.
4. **App:** Task 2 → PR. Tasks 7 a 12 → PR.
5. **Build nova do dev client** e Task 13 no aparelho.
6. **Prod:** back → painel → app. O app novo nunca vai antes do back, porque `/driver-sync/actions` não existe antes.

## Decisão: código ao cliente com "A caminho" offline (14/12)

O e-mail com o código sai no `service.started` (`email-notification.listener.ts:61`), quando o motorista toca "A caminho". Offline, esse evento só acontece na sincronização. Decidido: nas empresas com `allowOfflineCheck` ligado, o código também vai ao cliente quando a rota é atribuída ao motorista (Task 1b). Nas outras, nada muda.

## Fora do escopo (registrado)

- Os endpoints online de status da parada (`start`, `start-attendance`, `completion-details`, `fail`, `occurrence`, `draft`) **não conferem se o pedido é do motorista**; só a RLS por empresa protege. O endpoint de sincronização confere (`driverHadService`), mas a falha no caminho online já existe hoje e fica para uma correção própria.
- Oferta, handoff no CD, reabrir parada e troca de equipamento continuam só online.

## Resultado da execução — back e painel (15/12)

Executado em uma sessão, subagent-driven, com revisão por task e revisão final da branch do back (opus). As tasks do app (2, 7–13) esperam a build nova do dev client e a conferência da Parte 1 no aparelho.

### PRs

| Repo | PR | Tasks | Estado |
|---|---|---|---|
| agility-services | #1230 | 1, 1b | mergeada (`cecc3516`) |
| agility-frontend-platform | #819 | 3 | mergeada (`1f047d76`) |
| agility-services | #1232 | 4, 5, 6 + `syncConflictPending` na API | mergeada (`fbab3a65`) |
| agility-frontend-platform | #820 | 14 | aberta; entra depois da #1232 no dev |

Migrations: `20261219120000_service_confirmation_code_sent_at` e `20261220120000_driver_sync_actions`. As duas foram aplicadas num Postgres local com `migrate deploy`.

### O que o app (Bloco C) precisa saber

- `SyncOutcome` ganhou `IN_FLIGHT`. O app deve tratá-lo como transitório e reenviar depois. A lease é de 2 min.
- `SyncResult` ganhou `resolution?` (`KEEP_DRIVER | KEEP_OPERATOR | ACKNOWLEDGED`). Ele aparece quando o app reenvia uma ação cujo conflito o operador já decidiu.
- `notifyDriverOfServiceChange` agora leva `message`, com o texto "A central revisou a parada <código>: <resultado>.". O app precisa exibi-lo.
- Payload inválido volta como REJECTED "Dados da ação inválidos.". Erro de programação volta como REJECTED "Não foi possível aplicar a ação. A central foi avisada.".
- O endpoint de sync recusa uma ação de parada se não houver posse atual nem evidência do servidor (`ROUTING_DRIVER_ASSIGNED`). Rotas despachadas antes do deploy não têm essa trilha.

### Decisões tomadas na execução

- **Código ao cliente.**
  - O `service.started` continua levando sempre o código, porque a fila de e-mail não confirma entrega. Custo: o cliente pode receber o código duas vezes.
  - O código também vai ao cliente quando um pedido entra numa rota já despachada.
  - O código vai só para as paradas PENDING ou ASSIGNED.
- **Posse no sync.**
  - Ações de rota exigem posse estrita.
  - Ações de parada passam pela classificação. Nada é aplicado sem posse atual ou sem a evidência `driverHadService`.
  - A evidência falha fechada. Ela vem da trilha gravada só quando uma rota **já despachada** ganha motorista: publicar, aceitar, editar, apply, atribuir ou trocar.
  - A trilha fica numa categoria própria (`AUDIT_TRAIL`), fora de "Exceções autorizadas".
  - A janela da evidência vai no máximo 7 dias antes de `occurredAt`.
- **Idempotência.** O claim é feito por insert e nunca é apagado.
  - Erro de infraestrutura deixa a ação `IN_FLIGHT`.
  - A lease de 2 min permite retomar a ação; o `finish` tem cerca pelo `received_at`.
  - Uma reaplicação que encontra o estado-alvo vira `SAME_RESULT`. Vale também para ações de rota.
- **Concorrência por parada.** Usa lock Redis (`driver-sync:service:<id>`), com espera de 5 s e TTL de 120 s; advisory lock de sessão não serve por causa do PgBouncer. A resolução usa o mesmo lock.
  - Lock ocupado: a resposta é `IN_FLIGHT`.
  - Redis fora: a ação segue sem lock e registra um warn.
- **Fato prevalece.**
  - Se a parada foi reatribuída e ainda está ASSIGNED, o sync faz o início implícito com a hora do evento.
  - Se o domínio recusar depois do movimento, a parada é devolvida à origem. Se o início implícito já foi gravado, ela fica na rota do motorista com conflito pendente.
  - A parada só é movida para uma rota que é do motorista agora.
- **Conflito.** Só ações do mesmo motorista são anexadas a uma raiz. Raízes fora das 3 transições forçadas são reaplicadas pelo caminho normal; se o domínio recusar, a resposta é 422 e o conflito não é resolvido.
- **Transição forçada.**
  - Restaura a rota e o motorista da ação-raiz. A parada vai para o fim da rota.
  - COMPLETED→FAILED limpa os campos de conclusão da central. Fotos e assinatura ficam, e os valores anteriores vão para a auditoria.
- **Painel.**
  - O item do menu fica em Monitoramento.
  - A lista tem paginação de 50.
  - O modal mostra os campos reais dos DTOs e nunca o código.

### Pergunta em aberto para o produto

Com `allowOfflineCheck` ligado, o servidor não distingue uma ação online de uma offline. Qualquer ação enviada pelo sync aceita código errado: ela é aplicada e fica marcada (`CODE_MISMATCH_OFFLINE`). Além disso, o "fato prevalece" alcança paradas removidas nos últimos 7 dias. Vale apertar algum dos dois? A opção vem desligada por empresa, então nada muda até alguém ligá-la.

**Código: decidido em 17/12 (Daniel).**
- **Online, código errado é recusado.** O app já faz assim: com rede, o código vai direto ao servidor, que confere na hora. Se há ação anterior da rota na fila, o app espera a fila sair (até 10 s) e só então envia; o código nunca vai para a fila por isso.
- **Zona cinzenta fica como está (opção A).** O aparelho diz que tem rede, mas a chamada cai sem resposta do servidor (sinal fraco, 4G sem dados). Aí a ação vai para a fila, se a forma do código passar, e o servidor confere na sincronização, com alerta à central se não bater.
- **Opção recusada (B):** barrar com "tente de novo". Prenderia o motorista na parada em área de sinal fraco, mesmo com o código certo.
- **Limite aceito:** pelo sync, o servidor não sabe se o aparelho estava online, porque a hora da ação vem do app. Contra um app adulterado, a defesa é o alerta de `CODE_MISMATCH_OFFLINE` à central.

A janela de 7 dias do "fato prevalece" continua em aberto.

### Backlog (minors adiados e fora do escopo)

**Back (agility-services)**
- **Código e e-mail.**
  - Sem teste de código de coleta com 4 e 5 dígitos. O `isValidDamm` aceita 2 dígitos ou mais.
  - O código não é reenviado se o e-mail do cliente mudar, nem se a opção for ligada depois da atribuição.
  - Um erro de banco num pedido aborta o laço de envio.
  - Empresa com a opção desligada paga a query antes do teste da flag.
  - O template herdado tem rótulos sem acento.
- **Idempotência e concorrência.**
  - Um crash do pod no meio da resolução deixa o conflito marcado como resolvido. Corrigir exige um marcador "resolvendo" com lease.
  - Corrida residual quando uma execução passa dos 120 s: o lock TTL é igual à lease.
  - Um crash entre `markConflictPending` e `finish` deixa a flag ligada sem raiz.
  - Lock ocupado custa 2 min de lease até o reenvio.
- **Classificação e auditoria.**
  - `SERVICE_OCCURRENCE` sempre tem FAILED como alvo, então CANCEL_ORDER sobre uma parada cancelada dá REJECT em vez de SAME_RESULT.
  - `MERGED` sai quase sempre, porque o próprio app e o `markConflictPending` mudam o `updated_at`.
  - FACT_PREVAILED aplicado no lugar grava uma trilha de movimento enganosa; deveria sair APPLIED.
  - Na evidência (c), `service.completed`/`started` saem com o motorista novo. O pagamento usa o ator certo.
  - `CODE_MISMATCH_OFFLINE` é gravado fora da transação da conclusão. Também `markCodeMismatch` marca só a raiz.
  - A devolução à origem força carga e limite com motivo OUTRO.
  - `unassignDriver` e o aceite da transportadora não gravam trilha. Os dois falham fechados.
  - Analytics com kind explícito devolve a categoria `AUDIT_TRAIL` sem rótulo; o motivo-sentinela `TROCA_DE_MOTORISTA` aparece também em publicar e aceitar.
  - FORM_ANSWER reaplicado pode duplicar a resposta. Já existe uma barreira de 1 s no domínio.
- **Resolução.**
  - KEEP_OPERATOR depois de uma devolução falha deixa a parada na rota do motorista.
  - A rota restaurada não é reconferida na hora da resolução.
  - Frete por rota não é regerado em CANCELED→COMPLETED se a rota já fechou.
  - Consumidores de webhook que ordenam pela hora do evento ficam com "completed" depois de um COMPLETED→FAILED.
  - O retorno pendente de um cancelamento fica aberto depois de CANCELED→COMPLETED.
  - Uma falha pós-commit em LINE_CHECK ou FORM_ANSWER libera o claim.
- **Desempenho e segurança.**
  - Sem índice GIN em `routing_overrides.service_ids`: a view e o `driverHadService` varrem a tabela.
  - Fazer o EXPLAIN do índice parcial da caixa no dev, com dados.
  - `getForcedTransition()` sem `serviceId` ainda devolve o store.
  - `enrichServiceProofUrls` assina chaves sem conferir o prefixo do tenant (levar à auditoria de segurança).
  - Os endpoints online `start`/`start-attendance`/`form-group-answers` não conferem a posse.
- **Higiene.**
  - Tipagem `as never` no dispatcher.
  - A spec do ataque FORM_ANSWER faz monkey-patch.
  - `MAX_FUTURE_MS` está duplicado no abastecimento.
  - P2002 invisível por RLS de filial vira 409.

**Painel (agility-frontend-platform)**
- Quando outro operador resolve o conflito, o "já resolvido" não mostra quem decidiu.
- Há um import app→app de `codPayment`.
- O modal usa `typeof document`. A key da foto é a própria URL.

## Resultado da execução — app (16/12)

### PRs

| Repo | PR | Tasks | Estado |
|---|---|---|---|
| agility-app | #119 | 2 | mergeada (`68d5924d`) |
| agility-app | #121 | 7–12 + correções da revisão final | mergeada (`1ada397b`) |

Validação: `tsc` limpo; `jest` com 234 suítes e 2137 testes passando. Cada task passou por revisão própria, e o branch inteiro passou por uma revisão final. Falta a Task 13, a conferência no aparelho, que é feita à mão. Depois do pull é preciso rodar `yarn install`, porque entraram pacotes JS de persistência do React Query (5.108.7, fixo). Não precisa de build nativo novo.

### Decisões tomadas na execução

- **Rede.**
  - O `onlineManager` segue o expo-network e recebe o estado inicial.
  - Wifi sem internet conta como online. A chamada cai por rede e a ação vai para a fila.
  - Sem rede, queries e polling pausam. Mutations usam `networkMode: 'always'`, para a fila decidir.
- **Cache persistido.**
  - Só no nativo, só as chaves exatas da rota, por dono, com validade de 48 h.
  - A pré-carga usa as mesmas chaves e `queryFn` dos hooks das telas. Inclui o formulário pré-rota e o espelho do contexto de abastecimento.
  - O cache é apagado só no logout ou na troca de dono, nunca no boot com sessão salva.
- **Projeção local.**
  - A projeção grava o status **e** as flags booleanas de status. As telas leem as flags; CANCELED nunca é tocado.
  - Ela é reaplicada sobre dado novo do servidor enquanto o item estiver PENDING.
  - Ao assentar, só a marca sai.
- **Ordem.**
  - Se a rota tem ação PENDING na fila, a nova ação entra atrás dela mesmo com rede. Online com a fila vazia, nada muda.
  - A hora do fato é a do toque, inclusive quando a chamada online cai por rede depois do timeout.
- **Código com rede e fila não vazia.** O app pede a drenagem, espera no máximo 10 s e decide de novo. Se ainda houver item na fila, mostra "Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes." Nunca envia passando a fila.
- **Recusas.**
  - REJECTED, foto sumida ("A foto não está mais no aparelho.") e foto recusada ("Não foi possível enviar a foto.") viram FAILED. A projeção é desfeita.
  - O item aparece como "Não enviado: <motivo>" na tela da rota, com o botão Descartar.
- **Avisos.**
  - CONFLICT_PENDING, código divergente e decisão da central ficam gravados por dono.
  - O `message` do `service_updated` ("A central revisou a parada…") é ouvido no provider global, vira toast e fica gravado.
- **Só com internet.** Aceitar oferta, handoff, reabrir parada, trocar e consultar equipamento mostram "Disponível só com internet.". **Atualizado em 17/12:** o retorno ao CD saiu desta lista. A conclusão dele usa o mesmo `completion-details` das outras paradas, então vai para a fila como `SERVICE_COMPLETION`, e o fechamento da rota vai logo atrás como `ROUTING_COMPLETE`. Não precisou de tipo novo no back. Com rede e ação da rota ainda na fila, o retorno também entra na fila em vez de travar o motorista.
- O código de entrega offline inválido mostra "Código inválido, confira com o cliente.".
- O aviso do "Sair" conta todas as ações PENDING do dono, não só o abastecimento.

### Em aberto

- **"Abastecer" não abriu no aparelho.** A mensagem foi "PUSH abastecimento/index not handled by any navigator". O erro não se reproduz no `web:smoke`. Faltam os outros 3 logs do LogBox para investigar.
- **Pergunta para o produto.** A pergunta sobre `allowOfflineCheck` e a janela de 7 dias do "fato prevalece" foi respondida em parte em 17/12: o código está decidido e a janela de 7 dias continua em aberto (ver a seção do back). Com rede e fila não vazia, o app espera a fila da rota antes de enviar o código (correção da revisão final, e4c456f): o código não passa só pela checagem de forma.

### Backlog do app (minors adiados)

- **Alta prioridade.**
  - Fotos tiradas offline ficam fora do rascunho da parada. Se o app morrer antes de finalizar, elas se perdem.
  - ~~Concluir uma rota com retorno monitorado ao CD sem internet.~~ Feito em 17/12, sem tipo novo no back (ver acima). Offline, a lista de CDs para escolher onde a carga ficou não aparece, porque não fica no aparelho; vale o CD de retorno da rota.
- **Fila.**
  - Uma foto recusada derruba a conclusão inteira, incluindo assinatura e recebedor; a única saída é descartar. O online conclui sem a foto.
  - ~~Não há nova tentativa por tempo enquanto o app está aberto e online.~~ **Feito em 17/12:** quando o envio para por rede com o aparelho online, a fila tenta de novo sozinha depois de 5 s, 10 s, 20 s, 40 s e daí a cada 60 s; a espera volta a 5 s quando um envio passa. Sem rede não agenda: a rede voltando dispara. Continua em aberto: o motorista não vê o `lastError` do item travado, e as pausas de ~50 s entre ações vistas no teste de 17/12 não foram medidas.
  - **17/12 (2º teste):** no Android o aviso de rede podia chegar com o estado velho e deixar o app "online" no modo avião; agora o estado é relido 1,5 s e 5 s depois de cada aviso e a cada envio que cai por rede. Com ação da rota na fila, a foto nova fica no aparelho e vai pela fila, sem upload em segundo plano. Limite que fica: a busca que termina em erro deixa de ser gravada no aparelho (só se grava sucesso), então depois de reabrir o app sem rede aquela parada pode sumir; gravar o erro junto arrisca quebrar a gravação inteira.
  - Itens FAILED só aparecem na tela da rota deles. A faixa e o aviso do "Sair" não os contam.
  - Uma queda entre o upload e o POST reenvia as fotos (objetos duplicados no S3).
  - O reenvio de FORM_ANSWER depois de um timeout vira REJECTED "Já existe uma resposta". O back deveria mapear isso para SAME_RESULT. O reenvio de uma ocorrência que cancela dá REJECT com mensagem velha.
  - As ações só com internet (reabrir parada etc.) não esperam a fila da rota.
  - No boot a frio, durante dezenas de ms até o watcher carregar, uma ação online pode passar na frente da fila.
- **Telas.**
  - TRANSFER: uma foto da coleta recusada (4xx) bloqueia a finalização. O upload das fotos da coleta é sequencial.
  - Código com motivo de bypass offline bloqueia até limpar o código.
  - Um upload cortado no meio segura "Aguarde o upload…" até o timeout de 60 s.
  - Com rede, o insucesso descarta fotos 'uploading'/'failed' no envio (já era assim).
  - O RotaContext e a conclusão pela parada navegam sem esperar o invalidate, também online.
  - Safe-area dupla no topo com a faixa visível (conferir no aparelho).
  - Pull-to-refresh offline sem feedback.
  - `fetchFormGroups` descarta a lista inteira se um grupo falhar sem cache.
- **Cache.**
  - A pré-carga faz cerca de 2N requisições, com risco de 429 em rota grande (um 429 também para a drenagem).
  - O buster usa só `expoConfig.version`: um OTA que muda o formato não invalida o cache.
  - `<Slot/>` remonta no login e no logout (conferir no aparelho).
- **Avisos.**
  - O id do aviso usa `Date.now()`, então um replay duplica (teto de 50).
  - Um evento perdido com o socket caído não é reenviado; a rota recarrega na reconexão.
  - A ligação do `onServiceUpdated` no provider não tem teste direto.
- **GPS.** O rastreamento offline (transistorsoft) guarda as posições por 1 dia (`maxDaysToPersist`, padrão). Uma rota offline por mais de 1 dia perde o trajeto mais antigo.
