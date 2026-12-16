import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsOnline } from '@/services/network/useIsOnline';
import { useOutboxItems } from '@/services/outbox/useOutboxSync';

import { Box } from '../BoxBackGround/BoxBackGround';
import { Text } from '../Text/Text';

/**
 * Faixa no topo das abas: aparece sem internet ou enquanto há ações na fila de envio (rota, abastecimento),
 * e some com a fila vazia e a internet de volta. A ação que falhou não conta: ela não está mais esperando.
 */
export function OfflineBanner() {
    const online = useIsOnline();
    const { top } = useSafeAreaInsets();
    const aguardando = useOutboxItems().filter((item) => item.status !== 'FAILED').length;

    if (online && aguardando === 0) return null;

    const acoes = aguardando === 1 ? '1 ação' : `${aguardando} ações`;
    const texto = !online
        ? aguardando > 0
            ? `Sem internet — ${acoes} aguardando envio`
            : 'Sem internet'
        : `Enviando ${acoes}…`;

    return (
        <Box
            backgroundColor="yellow40"
            paddingHorizontal="x16"
            paddingVertical="y8"
            style={{ paddingTop: top + 8 }}
            alignItems="center"
            accessibilityRole="alert"
        >
            <Text preset="text13" fontWeightPreset="semibold" color="gray800">
                {texto}
            </Text>
        </Box>
    );
}
