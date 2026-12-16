import { useState } from 'react';

import { mensagemDaApi } from '@/api/apiErrorMessage';
import { Box, Button } from '@/components';
import Modal from '@/components/Modal/Modal';
import { RoutingStatus } from '@/domain/agility/routing/dto/types';
import { useFindOneRouting, useReopenStop } from '@/domain/agility/routing/useCase';
import { avisarSeSemInternet } from '@/services/offline/runOrQueue';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

interface ReabrirParadaProps {
    serviceId: string;
    routingId?: string | null;
    /** A parada terminou em insucesso (FAILED). */
    failed: boolean;
}

/**
 * F6 item 22: o motorista reabre a parada com insucesso, e ela volta pendente no fim da rota. Mora na tela da parada
 * finalizada (EtapaConcluida), que é onde a parada com insucesso abre; só aparece com a rota em andamento. O back
 * recusa com 409 legível quando a mercadoria já voltou ao CD ou a parada já foi reaberta uma vez.
 */
export function ReabrirParada({ serviceId, routingId, failed }: ReabrirParadaProps) {
    const { routing } = useFindOneRouting(failed && routingId ? routingId : null);
    const { showToast } = useToastService();
    const [confirmando, setConfirmando] = useState(false);
    const { reopenStop, isLoading } = useReopenStop({
        onSuccess: () => {
            setConfirmando(false);
            showToast({ message: 'Parada reaberta. Ela está agora no fim da rota.', type: 'success' });
        },
        onError: (error: unknown) => {
            setConfirmando(false);
            showToast({ message: mensagemDaApi(error, 'Não foi possível reabrir a parada'), type: 'error' });
        },
    });

    if (!failed || !routingId || routing?.status !== RoutingStatus.IN_PROGRESS) return null;

    return (
        <Box alignItems="center" marginTop="y16">
            <Button
                title={isLoading ? 'Reabrindo...' : 'Reabrir parada'}
                preset="outline"
                onPress={() => setConfirmando(true)}
                disabled={isLoading}
                width={measure.x330}
            />
            <Modal
                isVisible={confirmando}
                preset="action"
                title="Reabrir parada"
                text="A parada volta pendente no fim da rota. Você só pode reabrir uma vez. O motivo do insucesso fica registrado."
                buttonActionTitle={isLoading ? 'Reabrindo...' : 'Reabrir'}
                buttonCloseTitle="Cancelar"
                onPress={() => {
                    // Reabrir muda a ordem da rota no servidor: só com internet.
                    if (avisarSeSemInternet(showToast)) {
                        setConfirmando(false);
                        return;
                    }
                    reopenStop({ routingId, serviceId });
                }}
                onClose={() => setConfirmando(false)}
            />
        </Box>
    );
}
