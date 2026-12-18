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

## Andamento em 17/12/2026

As fases 1, 2 e 3 foram corrigidas na PR `fix/pendencias-app-16-12`:

- **Fase 1:** eram duas causas no `_layout` raiz. Na abertura, a credencial lida do armazenamento contava como login e o `queryClient.clear()` cancelava as buscas da tela aberta pelo link. Além disso, a navegação inicial sempre trocava a tela pedida pela lista.
- **Fase 2:** o erro era do simulador da web (`web-smoke/stubs/native-fns.js`), cujo `onLocation` devolvia uma Promise sem `remove`. No aparelho, o SDK sempre devolve `remove()`.
- **Fase 3:** o start já devolve a rota em andamento, e essa resposta agora é mesclada na rota em cache antes da invalidação.

## Fase 4 — achada em 17/12: tela da rota em "Em atendimento 0%" depois de finalizar a entrega

**O que se viu:** na rota 0000439, depois do "Finalizar" da única entrega, o app voltou à tela da rota mostrando a parada "Em atendimento" e "Progresso 0%".
- O back já tinha a parada como COMPLETED.
- Só recarregando o app a tela passou a "100% (1 de 1 concluídas)" e "Concluir Rota".

**Onde olhar:** a invalidação ou a projeção local depois do envio do comprovante, no fluxo de entrega.

**Pronto quando:** ao voltar da entrega finalizada, a tela da rota mostra a parada concluída sem recarregar.

### Fase 4 — conferência de 18/12/2026: não se repete

- **No navegador**, com o web-smoke da main em `7deea45`, a rota 0000449 tinha uma entrega da Gleyciane. Depois do "Finalizar", o app voltou à tela da rota em cerca de 10 s, já mostrando "Progresso 100% (1 de 1 concluídas)" e "Concluir Rota", sem recarregar.
  - Depois do envio, o app buscou de novo `GET /services?routingId=…` e `GET /routings/:id`.
- **No aparelho**, na rota 0000448, o print do Daniel mostra a tela da rota com "100% (1 de 1 concluídas)" logo depois de concluir a entrega.
- A 0000439 foi testada em 17/12, antes do merge da app#130 (`fix/pendencias-app-16-12`). É provável que a causa da Fase 1 também explique esta: o `queryClient.clear()` da abertura cancelava as buscas da tela.
- **Fase 4 fechada sem mudança de código.** Se voltar a aparecer, anote a rota e se o app foi aberto pelo link direto ou pela lista.
