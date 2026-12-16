# Pendências do app do motorista achadas na conferência de 16/12/2026

Origem: conferência no navegador (web-smoke, 430×932) das abas "Realizado" do documento do cliente.
As rotas de teste foram as 0000436, 0000437 e 0000438, do tenant `transportadora-express`, no dev.

Nenhum dos três itens bloqueou o teste. Todos são menores e cada um vira uma fase curta.

## Fase 1 — Tela da rota parada em "Carregando rota..." ao abrir pelo link direto

**O que se viu:** a rota 0000436 foi aberta digitando `/rotas-detalhadas/<id>` no navegador.
- A tela ficou em "Carregando rota..." mais de 20 s.
- No carregamento direto, `GET /routings/<id>` e `GET /services?routingId=<id>` responderam 200, e mesmo assim a tela não saiu do carregando.
- Voltando à lista e tocando de novo no card, o app não fez chamada nova: a lista de recursos do navegador mostrou só `/routings/broadcasting`, repetido.
- Recarregando o app em `/` e abrindo a rota pela lista, ela carregou na hora.

**Onde olhar:**
- `src/app/(auth)/(tabs)/rotas-detalhadas/[id]/index.tsx`: `if (loading) return <LoadingState />`.
- `_hooks/useRouteDetails.ts`: `loading = isLoadingRouting || isLoadingServices`.
- Suspeita a confirmar: o estado de carregamento não é atualizado depois da resposta, ou fica preso num cache de query. Uma causa possível é a ordem de montagem do deep link, com o `rotaId` ou a sessão chegando depois da query.

**Pronto quando:** abrir `/rotas-detalhadas/<id>` direto carrega a rota, ou leva a uma tela de erro com saída. Nunca fica preso no carregando.

## Fase 2 — Erro não tratado ao sair da conta (limpeza da localização em segundo plano)

**O que se viu:** em Menu > Sair, o overlay de desenvolvimento mostrou "Uncaught Error".
- A pilha passa por `subscriptions.forEach$argument_0` e `cleanupBackgroundGeolocation`, em `src/services/location/backgroundLocationService.ts`.
- O logout terminou mesmo assim.

**Onde olhar:** `backgroundLocationService.ts:912`, onde está `subscriptions.forEach(sub => sub.remove())`, sem proteção.
- Na web, a inscrição devolvida pelo stub do SDK provavelmente não tem `remove`.
- Falta conferir se acontece também no aparelho. Se for só na web, a correção é a mesma: cada `remove()` vai dentro de try/catch, ou com `?.`.

**Pronto quando:** sair da conta não dispara erro, na web e no aparelho.

## Fase 3 — Botão "Iniciar Rota" continua na tela depois que a rota inicia

**O que se viu:** na rota 0000438 o primeiro toque em "Iniciar Rota" iniciou a rota.
- O cabeçalho passou a "Iniciada há 7 segundos", mas o botão continuou visível.
- Um segundo toque deu "Não foi possível iniciar a rota. Tente novamente.", porque o back recusa iniciar de novo.

**Onde olhar:** `src/app/(auth)/(tabs)/rotas-detalhadas/[id]/_components/RouteActions.tsx`, que decide o botão pelo status da rota. Conferir se o status local é atualizado, ou a query invalidada, logo após o sucesso do start.

**Pronto quando:** depois do start o botão some, ou fica desabilitado, até a tela refletir a rota em andamento.
