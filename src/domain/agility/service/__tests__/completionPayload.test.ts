import { chaveDaFoto, isBase64, montarPayloadDeConclusao, separarFotosParaFila, type DadosDaConclusao } from '../completionPayload';
import { PaymentMethodType } from '../dto/types';

const base: DadosDaConclusao = { signatureUrl: null, photoUrls: [], chavesLocaisDaColeta: [] };

describe('montarPayloadDeConclusao', () => {
    it('sem evidência nenhuma, o corpo vai vazio', () => {
        expect(montarPayloadDeConclusao(base)).toEqual({});
    });

    it('entrega completa: apara os textos e mantém a ordem das chaves do envio', () => {
        const payload = montarPayloadDeConclusao({
            ...base,
            observation: '  portão azul  ',
            signatureUrl: 'services/s1/assinatura.png',
            recipient: { nome: ' Ana ', tipoDocumento: 'CPF', numeroDocumento: ' 123 ', relationCode: 'PORTEIRO', relationLabel: 'Porteiro' },
            photoUrls: ['k1', 'k2'],
            requiresPayment: true,
            paymentAmount: 'R$ 123,45',
            paymentMethod: PaymentMethodType.PIX,
            coords: { latitude: -23.5, longitude: -46.6, accuracy: 12 },
            deliveryCode: ' 4321 ',
        });
        expect(payload).toEqual({
            notes: 'portão azul',
            customerSignature: 'services/s1/assinatura.png',
            receivedBy: 'Ana',
            receivedByDocumentType: 'CPF',
            receivedByDocument: '123',
            receivedByRelationCode: 'PORTEIRO',
            receivedByRelationLabel: 'Porteiro',
            photoProof: 'k1,k2',
            receivedValue: 12345,
            paymentMethod: PaymentMethodType.PIX,
            latitude: -23.5,
            longitude: -46.6,
            accuracy: 12,
            deliveryCode: '4321',
        });
        expect(Object.keys(payload)).toEqual([
            'notes', 'customerSignature', 'receivedBy', 'receivedByDocumentType', 'receivedByDocument',
            'receivedByRelationCode', 'receivedByRelationLabel', 'photoProof', 'receivedValue', 'paymentMethod',
            'latitude', 'longitude', 'accuracy', 'deliveryCode',
        ]);
    });

    it('uma foto vai sozinha, sem vírgula', () => {
        expect(montarPayloadDeConclusao({ ...base, photoUrls: ['k1'] }).photoProof).toBe('k1');
    });

    it('relação só com code (sem rótulo) não vai', () => {
        const payload = montarPayloadDeConclusao({ ...base, recipient: { nome: 'Ana', relationCode: 'PORTEIRO' } });
        expect(payload).toEqual({ receivedBy: 'Ana' });
    });

    it('cobrança só quando o serviço exige, e só valor maior que zero', () => {
        const semExigir = montarPayloadDeConclusao({ ...base, requiresPayment: false, paymentAmount: 'R$ 10,00', paymentMethod: PaymentMethodType.CASH });
        expect(semExigir).toEqual({});
        const zerado = montarPayloadDeConclusao({ ...base, requiresPayment: true, paymentAmount: 'R$ 0,00' });
        expect(zerado).toEqual({});
    });

    it('GPS sem precisão ainda grava a chave accuracy (undefined), como antes', () => {
        const payload = montarPayloadDeConclusao({ ...base, coords: { latitude: 1, longitude: 2 } });
        expect(Object.keys(payload)).toEqual(['latitude', 'longitude', 'accuracy']);
        expect(payload.accuracy).toBeUndefined();
    });

    it('código de entrega vence o motivo de dispensa; sem código, vai o motivo e o texto', () => {
        expect(montarPayloadDeConclusao({ ...base, deliveryCode: '1', bypassReasonCode: 'SEM_CODIGO' })).toEqual({ deliveryCode: '1' });
        expect(montarPayloadDeConclusao({ ...base, bypassReasonCode: ' SEM_CODIGO ', bypassReasonText: ' cliente ausente ' })).toEqual({
            reasonCode: 'SEM_CODIGO',
            reasonText: 'cliente ausente',
        });
        expect(montarPayloadDeConclusao({ ...base, bypassReasonCode: 'SEM_CODIGO', bypassReasonText: '  ' })).toEqual({ reasonCode: 'SEM_CODIGO' });
    });

    it('TRANSFER: anexa a coleta da origem, com as fotos que subiram agora depois das que já tinham subido', () => {
        const payload = montarPayloadDeConclusao({
            ...base,
            pickupEvidence: {
                receivedBy: 'Carlos',
                receivedByDocumentType: 'RG',
                receivedByDocument: '999',
                receivedByRelationCode: 'X',
                receivedByRelationLabel: 'Xis',
                signatureUrl: 'services/s1/sig-coleta.png',
                photoUrls: ['c1'],
                notes: 'ok',
            },
            chavesLocaisDaColeta: ['c2'],
        });
        expect(payload.pickupCompletion).toEqual({
            customerSignature: 'services/s1/sig-coleta.png',
            receivedBy: 'Carlos',
            photoProof: 'c1,c2',
            notes: 'ok',
            receivedByDocumentType: 'RG',
            receivedByDocument: '999',
            receivedByRelationCode: 'X',
            receivedByRelationLabel: 'Xis',
        });
    });

    it('TRANSFER sem foto da coleta: photoProof da coleta fica undefined; sem documento nem relação completa, não vão', () => {
        const payload = montarPayloadDeConclusao({
            ...base,
            pickupEvidence: { photoUrls: [], receivedByRelationCode: 'X' },
        });
        expect(payload.pickupCompletion).toEqual({
            customerSignature: undefined,
            receivedBy: undefined,
            photoProof: undefined,
            notes: undefined,
        });
    });
});

describe('fotos da evidência', () => {
    it('chaveDaFoto: a chave que subiu, ou a URL remota; a do aparelho não tem chave', () => {
        expect(chaveDaFoto({ uri: 'file:///a.jpg', __s3Url: 'services/a.jpg' })).toBe('services/a.jpg');
        expect(chaveDaFoto({ uri: 'https://cdn/a.jpg' })).toBe('https://cdn/a.jpg');
        expect(chaveDaFoto({ uri: 'http://cdn/a.jpg' })).toBe('http://cdn/a.jpg');
        expect(chaveDaFoto({ uri: 'file:///a.jpg' })).toBeUndefined();
    });

    it('separarFotosParaFila: as que subiram vão pela chave, as do aparelho pela URI local, na ordem', () => {
        expect(
            separarFotosParaFila([
                { uri: 'file:///1.jpg', __s3Url: 'k1' },
                { uri: 'file:///2.jpg', __localUri: 'file:///orig-2.jpg' },
                { uri: 'https://cdn/3.jpg' },
                { uri: 'file:///4.jpg' },
            ]),
        ).toEqual({ chaves: ['k1', 'https://cdn/3.jpg'], locais: ['file:///orig-2.jpg', 'file:///4.jpg'] });
    });

    it('isBase64: só data URI', () => {
        expect(isBase64('data:image/png;base64,AAA')).toBe(true);
        expect(isBase64('https://cdn/sig.png')).toBe(false);
        expect(isBase64(null)).toBe(false);
        expect(isBase64(undefined)).toBe(false);
    });
});
