import { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Agility App',
  slug: 'agility-app',
  newArchEnabled: true,
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'agility-app',
  userInterfaceStyle: 'automatic',

  ios: {
    supportsTablet: false,
    bundleIdentifier: 'br.com.agility.agilityapp',
    buildNumber: '1',
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription: 'Este app precisa da sua localização para rastrear suas rotas de entrega.',
      NSLocationAlwaysUsageDescription: 'Este app precisa da sua localização para rastrear suas rotas de entrega mesmo em segundo plano.',
      NSLocationAlwaysAndWhenInUseUsageDescription: 'Este app precisa da sua localização para rastrear suas rotas de entrega mesmo em segundo plano.',
      NSFaceIDUsageDescription: 'Este app usa Face ID ou Touch ID para autenticação rápida e segura.',
      UIBackgroundModes: ['location', 'fetch', 'remote-notification'],
      // Sem isso, Linking.canOpenURL('whatsapp://...') no PessoaContatoRow sempre
      // devolve false no iOS 9+ (esquema custom fora de LSApplicationQueriesSchemes
      // é invisível para o app) e o fallback wa.me vira o único caminho, mesmo com
      // o WhatsApp instalado.
      LSApplicationQueriesSchemes: ['whatsapp'],
      // Licença do Background Geolocation para iOS
      TSLocationManagerLicense: 'eyJhbGciOiJFZERTQSIsImtpZCI6ImVkMjU1MTktbWFpbi12MSJ9.eyJvcyI6ImlvcyIsImFwcF9pZCI6ImJyLmNvbS5hZ2lsaXR5LmFnaWxpdHlhcHAiLCJvcmRlcl9udW1iZXIiOjE1MzQ0LCJyZW5ld2FsX3VybCI6Imh0dHBzOi8vc2hvcC50cmFuc2lzdG9yc29mdC5jb20vY2FydC8xNjUwNzg2MTUwNToxP25vdGU9MTAyMTMiLCJjdXN0b21lcl9pZCI6OTI5MiwicHJvZHVjdCI6InJlYWN0LW5hdGl2ZS1iYWNrZ3JvdW5kLWdlb2xvY2F0aW9uIiwia2V5X3ZlcnNpb24iOjEsImFsbG93ZWRfc3VmZml4ZXMiOlsiLmRldiIsIi5kZXZlbG9wbWVudCIsIi5zdGFnaW5nIiwiLnN0YWdlIiwiLnFhIiwiLnVhdCIsIi50ZXN0IiwiLmRlYnVnIl0sIm1heF9idWlsZF9zdGFtcCI6MjAyNzAyMjYsImdyYWNlX2J1aWxkcyI6MCwiZW50aXRsZW1lbnRzIjpbImNvcmUiXSwiaWF0IjoxNzY5NDUyMzM3fQ.iliR5Dui32zcTsa1OxEpMIoa_PrDtGy-4Y8IQg8PzwAHgR-s0iWh8TK3oxe-4wjv275_HhyqMDPNHSXnna0QAQ',
    },
  },

  android: {
    package: 'br.com.agility.agilityapp',
    versionCode: 1,
    // Liga o FCM ao build: sem esta chave, getExpoPushTokenAsync falha no Android, o
    // registro do aparelho (POST /notifications/push-token) nunca sai e nenhum push chega.
    // O arquivo é do projeto Firebase agility-router-app, pacote br.com.agility.agilityapp.
    // Fora do git: no EAS vem da variável de ambiente do tipo arquivo GOOGLE_SERVICES_JSON
    // (eas env:create --type file); local, o arquivo na raiz (ignorado pelo git).
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
    // O Auto Backup do Android sobe o diretório do app para o Google Drive do
    // usuário. O que está no SecureStore continua ilegível (a chave do Keystore
    // não é copiada), mas o SDK de Background Geolocation persiste o JWT + refresh
    // token na config nativa dele, em claro — e essa subiria junto. Default do
    // Expo é true; aqui é explicitamente false.
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#ffffff',
    },
    softwareKeyboardLayoutMode: 'pan',
    permissions: [
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'USE_BIOMETRIC',
      'USE_FINGERPRINT',
      'VIBRATE',
      'RECEIVE_BOOT_COMPLETED',
      'WAKE_LOCK',
    ],
  },

  web: {
    bundler: 'metro',
    // 'static' renderiza no servidor e quebra no import dos modulos nativos; o
    // smoke no navegador (npm run web:smoke) usa SPA.
    output: process.env.EXPO_WEB_SMOKE === '1' ? 'single' : 'static',
    favicon: './assets/images/favicon.png',
  },

  plugins: [
    ['expo-router', { root: 'src/app' }],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        resizeMode: 'contain',
        imageWidth: 280,
        backgroundColor: '#4B0082',
      },
    ],
    'expo-font',
    'expo-video',
    'expo-secure-store',
    'expo-web-browser',
    [
      'expo-notifications',
      {
        icon: './assets/images/icon.png',
        color: '#FF6600',
        sounds: [],
      },
    ],
    [
      'expo-location',
      {
        locationAlwaysAndWhenInUsePermission: 'Permitir que o app acesse sua localização para rastreamento de rotas.',
        locationWhenInUsePermission: 'Permitir que o app acesse sua localização.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
      },
    ],
    'expo-local-authentication',
    [
      'expo-build-properties',
      {
        ios: {
          backgroundModes: ['location', 'fetch'],
        },
        android: {
          extraManifestMergerClassPath: 'androidx.core.core',
          googleServicesVersion: '4.4.2',
          // Equivalente Android do LSApplicationQueriesSchemes do iOS: no Android 11+
          // (API 30+), sem declarar o pacote em <queries>, o app nao enxerga o
          // WhatsApp instalado e Linking.canOpenURL('whatsapp://...') tambem falha.
          manifestQueries: {
            package: ['com.whatsapp'],
          },
        },
      },
    ],
    // Plugin do Background Geolocation
    [
      'react-native-background-geolocation',
      {
        // A licença Android será adicionada ao AndroidManifest.xml durante o prebuild
        license: 'eyJhbGciOiJFZERTQSIsImtpZCI6ImVkMjU1MTktbWFpbi12MSJ9.eyJvcyI6ImFuZHJvaWQiLCJhcHBfaWQiOiJici5jb20uYWdpbGl0eS5hZ2lsaXR5YXBwIiwib3JkZXJfbnVtYmVyIjoxNTM0NCwicmVuZXdhbF91cmwiOiJodHRwczovL3Nob3AudHJhbnNpc3RvcnNvZnQuY29tL2NhcnQvMTY1MDc4NjE1MDU6MT9ub3RlPTEwMjEzIiwiY3VzdG9tZXJfaWQiOjkyOTIsInByb2R1Y3QiOiJyZWFjdC1uYXRpdmUtYmFja2dyb3VuZC1nZW9sb2NhdGlvbiIsImtleV92ZXJzaW9uIjoxLCJhbGxvd2VkX3N1ZmZpeGVzIjpbIi5kZXYiLCIuZGV2ZWxvcG1lbnQiLCIuc3RhZ2luZyIsIi5zdGFnZSIsIi5xYSIsIi51YXQiLCIudGVzdCIsIi5kZWJ1ZyJdLCJtYXhfYnVpbGRfc3RhbXAiOjIwMjcwMjI2LCJncmFjZV9idWlsZHMiOjAsImVudGl0bGVtZW50cyI6WyJjb3JlIl0sImlhdCI6MTc2OTQ1MjMzN30.f1eo_Of7GJTtepT7N-cSs8jsM7uGBXl_PLns3dBf4aVHZ1Lw7rzeO2b_oV3PmpZ36tLLbnWVbHZd5igNsrKsCg',
      },
    ],
  ],

  experiments: {
    typedRoutes: true,
  },

  extra: {
    router: {},
    eas: {
      projectId: '38a03953-d99c-4fbd-b51e-03fc7f397345',
    },
    appEnv: process.env.APP_ENV || 'development',
    apiKey: process.env.API_KEY || '',
  },
});
