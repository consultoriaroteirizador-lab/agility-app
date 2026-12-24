# Testes do lab-app

Jest com o preset `jest-expo`. Os testes ficam ao lado do código, em `__tests__/`. Esta pasta guarda a
configuração global e os helpers. Para rodar: `yarn test`, ou `yarn test:ci` como no CI.

## As três camadas

| Camada | O que roda de verdade | O que é falso | Exemplos |
| --- | --- | --- | --- |
| **Domínio puro** | a função inteira | nada | `src/domain/agility/service/__tests__/completionValidation.test.ts`, `codeGate`, `completionPayload`, `damm` |
| **HTTP fake** | hook do useCase, service, API, interceptors do `apiConfig`, React Query | só o adapter do axios (`setupFakeApi`) | `useStopActions.test.tsx`, `useServiceCompletion.test.tsx`, `PreRotaFormulario.test.tsx`, `OfferAlertProvider.offline.test.tsx` |
| **Caracterização de tela** | o componente e a regra dele | os hooks de dados, mockados com retorno fixo | `ParadaContext.caracterizacao.test.tsx`, `stopDetailScreen.test.tsx` |

Regra de negócio nova vai para o domínio, como função pura, e o teste vai junto. Um fluxo que conversa com o
servidor (iniciar, concluir, responder, aceitar) é testado na camada HTTP: o teste confere o que sai para o
servidor (método, path e corpo) e o que a tela faz com a resposta. A caracterização de tela serve para prender o
comportamento atual antes de uma refatoração. Ela não prova o contrato com o servidor: se o useCase estiver
mockado, um path errado passa.

## Quando mockar e quando não

**Não mocke:**

- **useCase, service ou API** (`@/domain/agility/*/useCase`, `*Service`, `*API`) num teste novo de fluxo. Use o
  servidor falso. Mockar o useCase prende a chamada de uma função nossa, não o contrato com o servidor. Os 4
  testes convertidos para a camada HTTP pegam troca de path e de campo do corpo; com o useCase mockado, passavam.
- **`@/api/apiConfig`.** O servidor falso já entra por baixo dos interceptors.
- **Módulo nativo que já está no setup global** (abaixo). Não repita o mock no teste.

**Pode mockar, e por quê:**

- **Módulo nativo sem implementação no jest**, quando não está no setup global (câmera, file system, notificações,
  `expo-crypto`). No jest não existe aparelho.
- **Superfície de UI que o teste espiona:** `useToastService`, o modal de erro e o `expo-router`. O teste afirma
  "mostrou esta frase" ou "voltou de tela".
- **A fila offline** (`enqueueRouteAction`, `useQueueRouteAction`). Ela grava em disco e tem testes próprios em
  `src/services/offline/__tests__` e `src/services/outbox/__tests__`. Nos testes de fluxo, o mock afirma o que
  entrou na fila.
- **O contexto de uma tela grande** (`useParada`) num teste de hook. Montar o `ParadaContext` inteiro exigiria uma
  dezena de queries a mais. Fica para quando o contexto for quebrado.
- **A casca visual** (`@/components`) quando o barrel arrasta mapa, WebView ou GPS e o teste só precisa capturar
  um botão.

## Setup global

Registrado em `setupFilesAfterEnv` no `package.json`:

- `test/assert-timezone.ts`: trava a suíte se o fuso de `America/Sao_Paulo` não for aplicado. O fuso é fixado
  pelo `globalSetup` em `test/setup-timezone.ts`.
- `test/setup-native-mocks.ts`: mocks de quatro bibliotecas nativas que a suíte mockava igual, arquivo a
  arquivo: `react-native-background-geolocation`, `react-native-webview`,
  `@react-native-async-storage/async-storage` (o mock oficial da lib) e `@expo/vector-icons`. Módulo interno não
  entra no setup global.

Para customizar num teste, há duas saídas:

```ts
// 1) Mudar só um retorno: em cima do mock global.
import BackgroundGeolocation from 'react-native-background-geolocation';
jest.mocked(BackgroundGeolocation.ready).mockResolvedValue({ enabled: true } as never);

// 2) Forma diferente: jest.mock local. Ele substitui a fábrica global neste arquivo.
jest.mock('react-native-background-geolocation', () => ({ __esModule: true, default: { sync: mockSync } }));
```

Os 6 testes de `src/services/location/__tests__` que espionam o SDK usam a segunda forma.

## Helpers

Importe pelo alias `@test/*`, que está no `tsconfig.json` e no `moduleNameMapper` do jest.

### `setupFakeApi()`: servidor falso (`test/http/fakeApi.ts`)

Troca o adapter do axios no `apiAgility`, a peça que faria a chamada de rede, e o remove depois de cada teste.
Tudo acima do adapter é real: o `skipAuth`, a conversão de erro do `baseResponseAdapter` e o React Query. O
refresh do 401 só entra se o teste montar o `AuthCredentialsProvider`, que instala esse interceptor.

```ts
import { fail, networkError, ok, setupFakeApi, timeout } from '@test/http/fakeApi';

const http = setupFakeApi(); // no topo do arquivo ou do describe

beforeEach(() => {
    http.on('GET', '/routings/:id', ok({ id: 'r-1' }));               // { success: true, result }
});

it('...', async () => {
    http.on('PATCH', '/services/:id/start-attendance', fail(400, 'BAD', 'Código inválido'));
    http.once('POST', '/x', networkError());                         // só na próxima chamada; depois volta a permanente
    http.on('POST', '/eco', (req) => ok(req.body));                  // resposta calculada

    // ... age na tela ou no hook ...

    expect(http.lastCall('PATCH', '/services/:id/start-attendance')?.body).toEqual({ pickupCode: '1234' });
    expect(http.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['PATCH /services/service-1/start-attendance']);
});
```

- As respostas seguem o contrato do agility-services. `ok(result)` devolve `{ success: true, result }`.
  `fail(status, code, message)` devolve `{ success: false, error: { code, message } }`. `networkError()` sai sem
  resposta, e `timeout()` sai sem resposta com `ECONNABORTED`. As duas viram o `AU-000` do app, e o timeout leva
  `timeout: true`.
- Uma chamada sem rota responde 404 `FAKE_UNHANDLED` e entra em `http.unhandled`.
- O corpo é desserializado do JSON que iria para a rede. Campo `undefined` não aparece, como no servidor.
- Para o `apiIdentity` (login, Keycloak), use `createFakeApi(apiIdentity)` com `install()` e `uninstall()`.
- O próprio helper tem teste: `test/http/__tests__/fakeApi.test.ts`.

### `renderWithProviders()` e `createTestQueryClient()` (`test/render.tsx`)

```ts
import { createTestQueryClient, flush, renderWithProviders } from '@test/render';

const queryClient = createTestQueryClient();
queryClient.setQueryData(['routings', 'r-1'], { success: true, result: rota }); // pré-carga, como no aparelho
const { text } = await renderWithProviders(<Tela />, { queryClient });
await flush();                       // deixa a resposta do servidor falso e os onSuccess terminarem
expect(text()).toContain('...');
```

- O QueryClient copia os padrões do `src/app/_layout.tsx`: mutation com `networkMode: 'always'`, sem retry, e
  `staleTime` de 5 min. Há duas diferenças. A query não tem retry, porque o `tentarDeNovoSeCaiuARede` espera 1, 2 e
  4 s de relógio. E o `gcTime` é `Infinity`, que não agenda timer.
- A limpeza é automática. No `afterEach`, toda árvore montada por `renderWithProviders` é desmontada, todo client
  criado aqui recebe `clear()` e o `onlineManager` volta a online. Isso evita dois problemas conhecidos: o jest
  pendurado por timer do QueryClient e a query em erro que vaza para o teste seguinte.
- O `flush()` usa `setTimeout` real. Com `jest.useFakeTimers()`, deixe `setTimeout` em `doNotFake`, como fazem os
  testes de "hora do toque".

## O que fica fora

- **O aparelho.** Biometria (`expo-local-authentication`), GPS em background (o SDK de geolocation é mock no jest
  inteiro), câmera, push e o comportamento do Hermes são testados à mão, no aparelho, a cada release. O app também
  roda no navegador (`yarn web:smoke`) para o roteiro visual, que não cobre nada nativo.
- **O servidor de verdade.** O servidor falso responde o que o teste manda. Se o agility-services mudar o
  contrato, estes testes continuam verdes. A garantia do contrato do lado do servidor são os testes de lá.

## O que continua mockado, em números

Medido em 23/12/2026, na branch `test/menos-mock-mais-contrato`:

- 127 dos 269 arquivos de teste ainda fazem `jest.mock` de algum módulo interno. Ao todo são 531 chamadas
  (eram 540). A maior parte são as superfícies de UI e a fila offline listadas acima.
- 28 arquivos ainda mockam um `@/domain/agility/*/useCase` (eram 32), e 13 mockam `@/api/apiConfig`. São os
  candidatos à camada HTTP. Comece pelos fluxos que gravam no servidor: insucesso, retorno e transferência. O login já está na camada HTTP
  (`src/app/(public)/LoginScreen/__tests__/loginHttp.test.tsx`, com o servidor falso no `apiIdentity`).
