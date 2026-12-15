import React, { useEffect, useRef, useState } from 'react';
import { Image, PixelRatio, Text, View } from 'react-native';

import * as ImageManipulator from 'expo-image-manipulator';
import type { ImagePickerAsset } from 'expo-image-picker';
import { captureRef } from 'react-native-view-shot';

import { longSideResize } from '@/domain/agility/service/proofStamp';

/** Um desenho que não termina nisso (imagem que não decodifica, captura presa) sai sem carimbo. */
const TIMEOUT_MS = 10000;
/** Tamanho da fonte da faixa em relação à largura da imagem. */
const FONTE_POR_LARGURA = 0.028;
const FUNDO_FAIXA = 'rgba(0, 0, 0, 0.6)';
/** Redução e captura: a foto passa por dois JPEG aqui e um terceiro no upload. */
const QUALIDADE_INTERMEDIARIA = 0.9;

/** Vai junto no log de falha: sem ele não dá para saber de qual pedido era a foto. */
export interface StampContext {
  serviceId: string | null;
}

interface Desenho {
  uri: string;
  /** Pixels da imagem reduzida (já orientada pelo EXIF: é o que o manipulateAsync devolve). */
  width: number;
  height: number;
  lines: string[];
}

interface Pedido {
  asset: ImagePickerAsset;
  lines: string[];
  contexto: StampContext;
  resolve: (asset: ImagePickerAsset) => void;
  settled: boolean;
  /** `onLoad` repetido não dispara uma segunda captura. */
  capturando?: boolean;
  timer?: ReturnType<typeof setTimeout>;
  desenho?: Desenho;
}

function comExtensaoJpg(fileName: string | null | undefined): string | null | undefined {
  return fileName ? fileName.replace(/\.[^.]*$/, '') + '.jpg' : fileName;
}

/**
 * Fila de desenhos: um por vez, e nenhum pedido fica sem resposta. Toda falha
 * resolve com o asset ORIGINAL — a foto segue sem carimbo, a entrega não trava.
 */
function criarFila(
  setDesenho: (d: Desenho | null) => void,
  viewRef: React.RefObject<View | null>,
) {
  const fila: Pedido[] = [];
  let atual: Pedido | null = null;
  let montado = true;

  const finalizar = (pedido: Pedido, resultado: ImagePickerAsset) => {
    if (pedido.settled) return;
    pedido.settled = true;
    if (pedido.timer) clearTimeout(pedido.timer);
    pedido.resolve(resultado);
    if (atual === pedido) {
      atual = null;
      if (montado) {
        setDesenho(null);
        iniciarProximo();
      }
    }
  };

  const falhar = (pedido: Pedido, err: unknown) => {
    if (pedido.settled) return;
    console.error('[carimbo] falha ao desenhar', pedido.contexto, err);
    finalizar(pedido, pedido.asset);
  };

  const iniciarProximo = () => {
    if (atual || !montado) return;
    const pedido = fila.shift();
    if (!pedido) return;
    atual = pedido;
    pedido.timer = setTimeout(() => falhar(pedido, new Error('desenho excedeu 10 s')), TIMEOUT_MS);

    const resize = longSideResize(pedido.asset.width, pedido.asset.height);
    ImageManipulator.manipulateAsync(pedido.asset.uri, resize ? [{ resize }] : [], {
      // Etapa intermediária: a compressão final é a do upload (`compressImage`).
      compress: QUALIDADE_INTERMEDIARIA,
      format: ImageManipulator.SaveFormat.JPEG,
    })
      .then((reduzida) => {
        if (pedido.settled) return;
        pedido.desenho = {
          uri: reduzida.uri,
          width: reduzida.width,
          height: reduzida.height,
          lines: pedido.lines,
        };
        setDesenho(pedido.desenho);
      })
      .catch((err) => falhar(pedido, err));
  };

  return {
    stampAsset(asset: ImagePickerAsset, lines: string[], contexto: StampContext): Promise<ImagePickerAsset> {
      if (!montado) return Promise.resolve(asset);
      return new Promise<ImagePickerAsset>((resolve) => {
        fila.push({ asset, lines, contexto, resolve, settled: false });
        iniciarProximo();
      });
    },

    /**
     * Imagem decodificada no canvas. Espera mais um frame antes de capturar: o
     * `onLoad` chega antes de o bitmap estar de fato desenhado na View, e capturar
     * nesse instante pode sair com a área da foto vazia. Só o aparelho confirma.
     */
    aoCarregar() {
      const pedido = atual;
      const desenho = pedido?.desenho;
      if (!pedido || !desenho || pedido.settled || pedido.capturando) return;
      pedido.capturando = true;
      requestAnimationFrame(() => {
        if (pedido.settled) return;
        const view = viewRef.current;
        if (!view) {
          falhar(pedido, new Error('canvas do carimbo não montado'));
          return;
        }
        // Sem `width`/`height`: no iOS o view-shot os trata como pontos e multiplica
        // pela escala da tela (sairia ~3x maior). O canvas já está em dp = px /
        // PixelRatio, então a captura sai com `desenho.width × desenho.height` px
        // nas duas plataformas. Só o aparelho confirma.
        //
        // Dentro do `then`: um erro lançado na hora pelo captureRef (o view-shot chama
        // `findNodeHandle` antes de criar a promessa) também cai no `catch`, em vez de
        // escapar e deixar a foto esperando os 10 s do timeout.
        Promise.resolve()
          .then(() =>
            captureRef(view, {
              format: 'jpg',
              quality: QUALIDADE_INTERMEDIARIA,
              result: 'tmpfile',
            }),
          )
          .then((uri) =>
            finalizar(pedido, {
              ...pedido.asset,
              uri,
              width: desenho.width,
              height: desenho.height,
              // A captura é sempre JPEG; um HEIC da câmera do iOS não pode subir rotulado como HEIC.
              mimeType: 'image/jpeg',
              fileName: comExtensaoJpg(pedido.asset.fileName),
              fileSize: undefined,
            }),
          )
          .catch((err) => falhar(pedido, err));
      });
    },

    aoFalharImagem(err: unknown) {
      if (atual) falhar(atual, err);
    },

    montar() {
      montado = true;
    },

    /** Tela saiu no meio do desenho: todo pedido pendente volta com a foto original. */
    desmontar() {
      montado = false;
      const pendentes = atual ? [atual, ...fila] : [...fila];
      atual = null;
      fila.length = 0;
      pendentes.forEach((p) => falhar(p, new Error('tela desmontada durante o desenho')));
    },
  };
}

/**
 * Carimba a foto do comprovante: reduz (lado maior 1024 px, proporção mantida),
 * desenha a imagem + a faixa num canvas fora da área visível e captura esse
 * canvas em JPEG nas mesmas dimensões em pixels.
 *
 * `canvas` PRECISA estar montado na tela que usa `stampAsset`. Nunca rejeita:
 * qualquer falha (ou 10 s sem terminar) devolve o asset original.
 */
export function useProofStamper(): {
  stampAsset: (asset: ImagePickerAsset, lines: string[], contexto: StampContext) => Promise<ImagePickerAsset>;
  canvas: React.ReactElement | null;
} {
  const [desenho, setDesenho] = useState<Desenho | null>(null);
  const viewRef = useRef<View>(null);
  const [fila] = useState(() => criarFila(setDesenho, viewRef));

  useEffect(() => {
    fila.montar();
    return () => fila.desmontar();
  }, [fila]);

  let canvas: React.ReactElement | null = null;
  if (desenho) {
    // Layout em dp para a View ter exatamente `width × height` px no aparelho.
    const escala = PixelRatio.get();
    const larguraDp = desenho.width / escala;
    const alturaDp = desenho.height / escala;
    const fonte = larguraDp * FONTE_POR_LARGURA;
    const margem = fonte * 0.6;

    canvas = (
      // Fora da área visível, mas montado, com layout e opacidade 1: no Android uma
      // View com opacity 0 ou não desenhada sai transparente/preta no captureRef, e
      // `collapsable={false}` impede que o RN a elimine da árvore nativa por ser só
      // um contêiner. `left: -10000` a tira da tela sem tirar do layout. Só o
      // aparelho confirma que a captura sai com a foto.
      <View
        key={desenho.uri}
        ref={viewRef}
        collapsable={false}
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: -10000,
          top: 0,
          width: larguraDp,
          height: alturaDp,
          backgroundColor: '#000',
        }}
      >
        <Image
          source={{ uri: desenho.uri }}
          style={{ width: larguraDp, height: alturaDp }}
          // Sem o fade padrão do Android (300 ms), a captura pegaria a foto a meio caminho.
          fadeDuration={0}
          onLoad={fila.aoCarregar}
          onError={(e) => fila.aoFalharImagem(e?.nativeEvent?.error ?? e)}
        />
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: FUNDO_FAIXA,
            paddingHorizontal: margem,
            paddingVertical: margem,
          }}
        >
          {desenho.lines.map((linha, i) => (
            <Text
              key={i}
              allowFontScaling={false}
              style={{ color: '#fff', fontSize: fonte, lineHeight: fonte * 1.3 }}
            >
              {linha}
            </Text>
          ))}
        </View>
      </View>
    );
  }

  return { stampAsset: fila.stampAsset, canvas };
}
