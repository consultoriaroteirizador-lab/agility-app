import { ActivityIndicator, Box, Button, Text } from '@/components';
import { measure } from '@/theme';

/** Estados de borda da tela genérica da parada (`parada/[pid]/index.tsx`). */

export function ParametrosDaRotaAusentes({ routeId, serviceId, onBack }: { routeId: string; serviceId: string; onBack: () => void }) {
  return (
    <Box flex={1} justifyContent="center" alignItems="center" px="x16" py="y32">
      <Text preset="text16" color="redError" mb="y8">
        Erro: Parâmetros da rota não encontrados
      </Text>
      <Text preset="text14" color="gray600" mb="y16">
        routeId: {routeId || 'N/A'}{'\n'}
        serviceId: {serviceId || 'N/A'}
      </Text>
      <Button title="Voltar" onPress={onBack} width={measure.x330} />
    </Box>
  );
}

export function CarregandoParada() {
  return (
    <Box flex={1} justifyContent="center" alignItems="center" px="x16" py="y32">
      <ActivityIndicator />
      <Text mt="y16">Carregando parada...</Text>
    </Box>
  );
}

export function ParadaNaoEncontrada({ onBack }: { onBack: () => void }) {
  return (
    <Box flex={1} justifyContent="center" alignItems="center" px="x16" py="y32">
      <Text preset="text16" color="gray600" mb="y8">
        Parada não encontrada
      </Text>
      <Button title="Voltar" onPress={onBack} width={measure.x330} />
    </Box>
  );
}
