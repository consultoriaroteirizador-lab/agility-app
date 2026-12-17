// Geolocalizacao em segundo plano sem versao web: toda funcao resolve vazio.
// `then` volta undefined para o modulo nao parecer uma Promise.
// O retorno tambem tem `remove`: os `onLocation`/`onHttp`/... do SDK devolvem uma inscricao,
// e o logout chama `sub.remove()` em cada uma (backgroundLocationService, cleanup).
function nativeFn() {
  const result = Promise.resolve({});
  result.remove = () => {};
  return result;
}

const stub = new Proxy(nativeFn, {
  get(target, key) {
    if (key === '__esModule') return true;
    if (key === 'default') return stub;
    if (typeof key === 'symbol' || key === 'then') return undefined;
    if (key in target) return target[key];
    return stub;
  },
});

module.exports = stub;
