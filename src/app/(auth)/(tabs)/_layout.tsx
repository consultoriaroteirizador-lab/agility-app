import { View } from 'react-native';

import { Tabs } from 'expo-router';

import { CustomTabBar } from '@/components/CustomTabBar/CustomTabBar';
import { OfflineBanner } from '@/components/OfflineBanner';

export default function TabsLayout() {
  return (
    <View style={{ flex: 1 }}>
      <OfflineBanner />
      <Tabs
        tabBar={(props) => <CustomTabBar {...props} />}
        screenOptions={{
          headerShown: false,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Rotas',
            tabBarLabel: 'Rotas',
          }}
        />
        <Tabs.Screen
          name="ofertas"
          options={{
            title: 'Ofertas',
            tabBarLabel: 'Ofertas',
          }}
        />
        <Tabs.Screen
          name="notificacoes"
          options={{
            title: 'Notificações',
            tabBarLabel: 'Notificações',
          }}
        />
        <Tabs.Screen
          name="menu"
          options={{
            title: 'Menu',
            tabBarLabel: 'Menu',
            // A aba Menu sempre reabre na sua home: ao sair dela, a pilha aninhada
            // volta para o topo (evita reabrir direto no Suporte quando ele é
            // acessado a partir de um pedido em outra aba).
            popToTopOnBlur: true,
          }}
        />
        <Tabs.Screen
          name="rotas-detalhadas"
          options={{
            href: null, 
          }}
        />
      </Tabs>
    </View>
  );
}