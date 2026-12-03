// Substituto web do react-native-view-shot (so no web:smoke).
//
// O `captureRef` do pacote chama `findNodeHandle` antes de tudo, e o
// react-native-web nao tem `findNodeHandle`: na web o carimbo da foto do
// comprovante falhava sempre. Aqui a ref da View ja e o elemento do DOM, entao
// o html2canvas (dependencia do proprio view-shot) desenha direto dele.
import html2canvas from 'html2canvas';

export async function captureRef(view, options = {}) {
  const el = view && typeof view === 'object' && 'current' in view ? view.current : view;
  if (!el) throw new Error('[web-smoke] captureRef sem elemento');
  // scale 1, medido em 03/12: com scale = devicePixelRatio (1,14 numa tela com zoom)
  // o html2canvas passou dos 10 s do carimbo e a foto saiu sem faixa; com 1 leva
  // ~0,4 s. Numa tela com zoom a imagem sai menor (px / devicePixelRatio), mas
  // com a mesma proporcao e a mesma faixa.
  const canvas = await html2canvas(el, { logging: false, scale: 1 });
  const tipo = options.format === 'png' ? 'image/png' : 'image/jpeg';
  return canvas.toDataURL(tipo, options.quality ?? 0.9);
}

export function captureScreen(options) {
  return captureRef(document.body, options);
}

export function releaseCapture() {}

export default { captureRef, captureScreen, releaseCapture };
