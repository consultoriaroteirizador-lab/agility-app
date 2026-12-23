/**
 * Mocks globais de bibliotecas NATIVAS, que não têm implementação no jest.
 *
 * Só entra aqui módulo de terceiro que depende de código nativo (ou de WebView/fonte) e que a suíte inteira
 * mockava do mesmo jeito, arquivo a arquivo. Módulo interno (`@/...`) NÃO entra: mock de código nosso esconde
 * defeito nosso, e cada teste decide o que finge (ver `test/README.md`).
 *
 * Sobrescrever num teste continua valendo: um `jest.mock` local do mesmo módulo, no arquivo de teste, troca a
 * fábrica daqui (este arquivo só registra a fábrica, não importa o módulo). Para mudar só um retorno, prefira
 * `jest.mocked(BackgroundGeolocation.ready).mockResolvedValue(...)` no próprio teste.
 *
 * As fábricas copiam a forma que os testes já usavam, para a troca não mudar comportamento de nenhum deles.
 */

jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() },
}));

jest.mock('react-native-webview', () => ({ WebView: () => null }));

// Mock oficial da lib: guarda em memória e expõe os métodos como jest.fn.
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// Os dois conjuntos de ícone que o app importa. A fonte não carrega no jest.
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));
