# Agility — app do motorista

App mobile (Android e iOS) que o motorista usa para receber e executar rotas: ofertas de rota,
execução das paradas (coleta, entrega, retorno, insucesso), comprovantes com foto e assinatura,
rastreamento em segundo plano, chat de suporte, carteira e abastecimento.

Conversa com a API do `agility-services` e com o Keycloak (login).

## Stack

| Camada | Tecnologia |
| --- | --- |
| Base | Expo SDK 54, React Native 0.81, React 19, TypeScript (`strict`) |
| Navegação | expo-router 6 (rotas por arquivo em `src/app`) |
| Dados do servidor | TanStack Query 5, com cache persistido em SQLite para uso offline |
| Estado local | zustand (estado de tela/UI) e Context (sessão, parada, rota) |
| HTTP / tempo real | axios (`src/api/apiConfig.ts`) e socket.io |
| UI | `@shopify/restyle` (tema em `src/theme`) |
| Mapa | MapLibre (`@maplibre/maplibre-react-native`) |
| Localização | `react-native-background-geolocation` |
| Formulários | react-hook-form + zod |
| Testes | Jest (`jest-expo`) |

## Estrutura

```text
src/
  app/          Telas (expo-router). Cada rota guarda junto o que só ela usa:
                _components/, _hooks/, _utils/, _context/ (pastas com "_" não viram rota).
  domain/       Integração com a API, por módulo (domain/agility/<módulo>):
                  <módulo>API.ts      chamadas HTTP
                  <módulo>Service.ts  adaptação de request/response
                  useCase/            hooks do TanStack Query que as telas consomem
                domain/queryKeys.ts concentra as chaves de cache.
  api/          Cliente axios, adaptador de resposta e mensagens de erro da API
                (com redação de campos sensíveis nos logs de desenvolvimento).
  services/     Serviços transversais:
                  authCredentials/  sessão, token e refresh
                  offline/, outbox/ fila de ações offline (SQLite) e cache persistido
                  location/         rastreamento em segundo plano e geofence
                  socket/           conexão autenticada dos sockets (chat, notificações, monitoramento)
                  notification/     push (Expo) e central de notificações
                  storage/          SecureStore e armazenamento local
  components/   Componentes de UI reutilizáveis (sobre o restyle)
  theme/        Tema (cores, espaçamentos, tipografia)
  config/       Ambiente e URLs da API
test/           Setup global do Jest (fuso horário fixo)
web-smoke/      Modo navegador para conferir telas sem aparelho (ver web-smoke/README.md)
project-docs/   Specs, planos e auditorias
docs/           Checklists de publicação nas lojas e guias
```

Fluxo de dados: **tela → useCase (TanStack Query) → Service → API (axios)**. As telas não chamam
o axios direto.

### Offline

Ações de rota feitas sem rede (iniciar, check de item, finalizar parada etc.) vão para uma fila em
SQLite por usuário (`src/services/outbox`), com as fotos copiadas para um lugar durável. A fila é
drenada quando a rede volta; cada item leva um id que o backend usa como chave de idempotência.
Enquanto isso, a ação é projetada no cache local (`src/services/offline/localProjection.ts`) para
o motorista seguir no fluxo. O cache do TanStack Query é persistido em SQLite
(`src/services/offline/queryPersister.ts`).

## Ambientes

O ambiente vem de `APP_ENV`, definido por perfil no `eas.json` e lido em `src/config/environment.ts`.
As URLs ficam em `src/config/urls.ts`.

> Hoje os dois perfis (`development` e `production`) apontam para o ambiente de desenvolvimento
> (`dev.agilitylabs.com.br`), que é o ambiente em uso. O cluster de produção ainda não roda a
> aplicação; quando rodar, só o bloco `production` de `urls.ts` muda.

## Rodando localmente

Pré-requisitos: Node 20+, Yarn 1, Android Studio (emulador ou aparelho) e/ou Xcode.

O app usa módulos nativos (geolocalização em segundo plano, MapLibre, SQLite), então **não roda no
Expo Go**: é preciso um development build.

```bash
yarn install
yarn android        # gera e instala o development build no emulador/aparelho
yarn start          # sobe o Metro para um development build já instalado
yarn web:smoke      # app no navegador, contra o dev (ver web-smoke/README.md)
```

## Scripts

| Script | O que faz |
| --- | --- |
| `yarn test` | Roda a suíte do Jest uma vez |
| `yarn test:watch` | Jest em modo watch |
| `yarn test:ci` | Jest como no CI (`--ci`, 2 workers) |
| `yarn typecheck` | `tsc --noEmit` |
| `yarn lint` | ESLint (`expo lint`) |
| `yarn format` | Prettier |

> Os tipos das rotas (`.expo/types/router.d.ts`) são gerados pelo `expo start`. Se o `typecheck`
> acusar uma rota que existe, rode `yarn start` uma vez para regerar.

## Qualidade

- **CI** (`.github/workflows/ci.yml`): lint, typecheck e testes em cada PR e push na `main`.
- **pre-commit** (husky): lint.
- Testes ficam ao lado do código, em `__tests__/`.
- Estratégia de testes (domínio puro, servidor HTTP falso, caracterização de tela), quando mockar e os helpers:
  [`test/README.md`](test/README.md).

## Build e publicação

Builds pelo EAS (`eas.json`), perfis `development`, `preview` e `production`. Checklists de
publicação em `docs/publicacao-lojas-checklist-*.md`.

A config do Firebase (`google-services.json`, usada pelo push no Android) fica fora do git. No EAS, ela entra
como variável de ambiente do tipo arquivo, e o `app.config.ts` lê `GOOGLE_SERVICES_JSON`:

```bash
eas env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json \
  --visibility secret --environment development --environment preview --environment production
```

Para rodar localmente, coloque o arquivo na raiz (peça a quem mantém o projeto Firebase `agility-router-app`).
O app não usa o `GoogleService-Info.plist`: no iOS, o push sai pelo APNs do Expo.
