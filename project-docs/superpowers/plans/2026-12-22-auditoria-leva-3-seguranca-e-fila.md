# Auditoria, leva 3: biometria sem senha, token de rastreamento e fila offline

Data: 22/12/2026. Repos: `lab-app` (agility-app, base `main`) e `agility-services` (base `development`).
Contexto: preparação para a auditoria técnica do contratante. Levas 1 e 2: agility-app#148 e #149.

## Decisões (Daniel, 22/12)

1. **Biometria (S1):** fazer os dois níveis. A digital deixa de liberar a senha e passa a liberar um token
   guardado com `requireAuthentication` (o sistema só entrega o segredo depois da digital).
2. **Token no SDK de GPS (S2):** atacar sem quebrar o rastreamento com o app fechado.
3. **Ação travada na fila:** isolar por rota + aviso. Erro do servidor numa ação segura só as ações da mesma
   rota; as outras rotas seguem. Travada há mais de 2 h, o motorista vê "Não conseguimos registrar esta ação.
   Fale com a central." e a ação continua tentando. Nada é descartado.
4. **Ação duplicada:** atacar.

## O que foi medido antes de desenhar

- **O refresh token do app já é offline.** Login de motorista no dev (22/12): `typ: Offline`, sem `exp`,
  `refresh_expires_in: 0`, `scope` com `offline_access`, `azp: agility-web`, 760 bytes. Vale enquanto houver
  uso a cada 30 dias (offline session idle do realm). Então o nível 2 da biometria é **só app**: o backend já
  renova com ele (`POST /auth/refresh-token`).
- **O SDK guarda esse mesmo token offline** (`backgroundLocationService.ts`, bloco `authorization`). Quem o
  extrair tem a conta por até 30 dias sem uso, não só posições.
- **Duplicata só é real no formulário.** Envio online e `/driver-sync` chamam o mesmo método de domínio
  (`driver-sync.dispatcher.ts`). Start, atendimento, conclusão, ocorrência e rota caem em `SAME_RESULT`;
  LINE_CHECK reaplica os mesmos dados (inofensivo). FORM_ANSWER com outro id cria **segunda resposta**, ou
  dá `ConflictException` (±1 s do `respondedAt`) e vira REJECTED, uma falsa recusa para o motorista.
- **"A central foi avisada" não é verdade.** `driver-sync.service.ts:56` diz isso em REJECTED/SKIPPED, mas não
  há aviso: só gravação e log.
- A fila já tem espera crescente (5→60 s, app#129) e não tenta sem rede (app#142).

## Desenho

### A. Biometria com token (app)

- Segredo por conta em item próprio do SecureStore, `BiometricToken.<sha256(username) 16 hex>`, gravado com
  `{ requireAuthentication: true, authenticationPrompt }`. Conteúdo: o refresh token offline da sessão.
- Login pela digital: `getItemAsync` do segredo (o sistema mostra o prompt) → `POST /auth/refresh-token` com
  ele → sessão nova. Recusa do servidor (token revogado/expirado) ou chave invalidada (Android invalida ao
  cadastrar digital nova) → apaga o segredo e mostra o formulário de senha.
- Ativar a digital (tela pós-login e menu): grava o refresh token da sessão atual no segredo.
- **A senha deixa de ser gravada.** `UserCredentials.password` sai do que é persistido. Migração: conta antiga
  com senha + biometria entra uma última vez pela senha guardada (fluxo atual), grava o segredo e apaga a senha.
- Logout mantém o segredo (como a senha hoje); "remover conta" apaga.
- Web-smoke: o stub não tem biometria (`canUseBiometricAuthentication` false); o fluxo nem é oferecido.
- Conferir na doc do Expo (Context7) o comportamento de `setItemAsync` com `requireAuthentication` no Android
  (pede digital ao gravar?) e o erro ao ler chave invalidada.

### B. Token só de rastreamento (services + app)

- **Back:** token opaco `trk_<32 bytes base64url>`, guardado como sha256 em `driver_tracking_tokens`
  (`id, company_id, driver_id, token_hash unique, expires_at, revoked_at, created_at, last_used_at`), com RLS
  por empresa, no padrão da API key do integrador (`src/integrator`).
  - `POST /tracking/token` (motorista autenticado): emite, validade 7 dias; revoga os anteriores do motorista
    criados há mais de 10 min (folga para lote do SDK em voo). Devolve `{ token, expiresAt }`.
  - `DELETE /tracking/token`: revoga todos do motorista (logout).
  - `POST /tracking/locations` e `/tracking/location` aceitam `Authorization: Bearer trk_…` além do JWT: o
    token resolve `companyId` (confere com `x-tenant-id`) e `driverId`; não dá acesso a nenhuma outra rota.
    Atenção ao guard global (roda antes do roteamento).
  - Teste de arquitetura: `npx jest src/common/architecture` (teto de 80 linhas por método).
- **App:** o SDK recebe só `Authorization: Bearer trk_…` (sem bloco `authorization`, sem refresh token, sem
  `refreshUrl`). O app pede token novo ao iniciar o rastreamento e ao voltar ao primeiro plano quando faltar
  < 2 dias; guarda no SecureStore. Logout chama o DELETE (melhor esforço) e apaga. Se o back responder 404
  (rota ainda não publicada), cai no JWT de hoje, para a ordem de deploy não quebrar o rastreamento.

### C. Fila: isolar por rota + aviso (app)

- `drainOutbox.run`: erro **5xx com resposta** num item da rota R → `bumpAttempt`, R entra nas rotas travadas
  desta drenagem, e a drenagem segue com os itens de outras rotas (itens sem rota, como abastecimento, são uma
  faixa própria por item). Sem rede, 401, 408 e 429 continuam parando tudo (afetam todos os itens).
- Nova tentativa programada (`useOutboxSync`) também quando houver rota travada.
- Coluna `first_failed_at` (SQLite: `ALTER TABLE` idempotente; também no store em memória e no web), gravada na
  1ª falha. Item PENDING com `first_failed_at` há mais de 2 h → aviso em `SyncNotices` com a ação e a rota, sem
  botão de descartar.

### D. Formulário idempotente (services + app)

- **Back:** `form_group_answers.client_action_id` (uuid, nulo), único por `(company_id, client_action_id)`
  quando não nulo. `POST /form-group-answers` aceita `clientActionId` opcional; repetido → devolve a resposta
  existente (200). O FORM_ANSWER do driver-sync passa o `action.id` como `clientActionId` → repetição vira
  `SAME_RESULT`.
- **Back:** a frase de REJECTED/SKIPPED deixa de dizer "A central foi avisada".
- **App:** o id da ação nasce antes do envio online (`runOrQueue` recebe o id), vai no POST como
  `clientActionId` e é o id do item da fila (`enqueueRouteAction` aceita id). Os dois caminhos levam o mesmo id.

## Tasks

| # | Repo | Task | Depende |
|---|---|---|---|
| 1 | app | C: fila isolada por rota + `first_failed_at` + aviso de 2 h, com testes | — |
| 2 | app | A: biometria com token (segredo por conta, login pela digital, ativação, migração, remoção da senha) | — |
| 3 | services | D: `client_action_id` no formulário + driver-sync + frase de REJECTED | — |
| 4 | services | B: `driver_tracking_tokens`, POST/DELETE `/tracking/token`, guard dos endpoints de posição | — |
| 5 | app | D: id antes do envio online, `clientActionId` no POST do formulário | 3 no dev |
| 6 | app | B: SDK só com `trk_`, renovação, logout, fallback 404 | 4 no dev |

Cada task: TDD, teste por mutação no comportamento novo, `tsc` + lint + suíte completa antes do commit.
Services: também `npx jest src/common/architecture`.

## Execução

Numa sessão, uma task por subagente, revisão do diff na sessão principal.
- PRs: app (1+2) → agility-app; services (3+4) numa PR só → `development` (merges seguidos cancelam o deploy
  do services, um runner com `cancel-in-progress`); depois app (5+6), quando o Swagger do dev mostrar as rotas.
- **Paradas que dependem do Daniel:** teste no aparelho da biometria (2) e do rastreamento com o app fechado
  (6). Web-smoke não tem biometria nem SDK de GPS.
- Ordem em produção, quando houver: services antes do app.
