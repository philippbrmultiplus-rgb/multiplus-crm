import type { SegmentoHistorico } from "./types";

/**
 * Histórico de segmento logístico: o cliente tem um segmento válido a partir de uma
 * data. Trocar o segmento no cadastro cria uma nova vigência — os volumes lançados
 * antes continuam no segmento anterior, e só as entradas seguintes usam o novo.
 */
export type IndiceSegmentos = Map<string, SegmentoHistorico[]>;

export function indexarSegmentoHistorico(historico: SegmentoHistorico[]): IndiceSegmentos {
  const mapa = new Map<string, SegmentoHistorico[]>();
  for (const h of historico) {
    if (!h?.clientId) continue;
    const lista = mapa.get(h.clientId) ?? [];
    lista.push(h);
    mapa.set(h.clientId, lista);
  }
  for (const lista of mapa.values()) lista.sort((a, b) => a.from.localeCompare(b.from));
  return mapa;
}

/**
 * Segmento do cliente na data informada. Sem histórico, devolve o segmento do cadastro.
 * `data` aceita "yyyy-mm-dd" (um dia) ou o primeiro dia do mês.
 */
export function segmentoNaData(
  indice: IndiceSegmentos,
  clientId: string,
  data: string,
  segmentoAtual: string,
): string {
  const lista = indice.get(clientId);
  if (!lista || lista.length === 0) return segmentoAtual;
  const dia = String(data ?? "").slice(0, 10);
  if (!dia) return segmentoAtual;
  let vigente = lista[0].segment;
  for (const item of lista) {
    if (item.from <= dia) vigente = item.segment;
    else break;
  }
  return vigente;
}

/**
 * Segmento usado nos relatórios mensais: vale o segmento vigente no último dia do mês.
 * Meses anteriores à troca continuam no segmento antigo; o mês em que a troca foi feita
 * (e os seguintes) já aparecem com o novo segmento.
 */
export function segmentoNoMes(
  indice: IndiceSegmentos,
  clientId: string,
  mes: string,
  segmentoAtual: string,
): string {
  const [ano, numeroMes] = String(mes ?? "").slice(0, 7).split("-").map(Number);
  if (!ano || !numeroMes) return segmentoAtual;
  const ultimoDia = new Date(Date.UTC(ano, numeroMes, 0)).toISOString().slice(0, 10);
  return segmentoNaData(indice, clientId, ultimoDia, segmentoAtual);
}

export interface VolumeNoSegmento {
  segmento: string;
  volumeM3: number;
}

/**
 * Divide o volume de um mês entre os segmentos vigentes naquele mês.
 * Quando o segmento logístico muda no meio do mês, o volume já lançado até a data da
 * troca continua no segmento anterior e só as entradas a partir da troca vão para o novo.
 */
export function volumesPorSegmentoNoMes(
  indice: IndiceSegmentos,
  clientId: string,
  mes: string,
  segmentoAtual: string,
  volumeM3: number,
): VolumeNoSegmento[] {
  const referencia = String(mes ?? "").slice(0, 7);
  const [ano, numeroMes] = referencia.split("-").map(Number);
  if (!(volumeM3 > 0)) return [];
  if (!ano || !numeroMes || !clientId) return [{ segmento: segmentoAtual, volumeM3 }];

  const inicio = `${referencia}-01`;
  const ultimoDia = new Date(Date.UTC(ano, numeroMes, 0)).toISOString().slice(0, 10);
  const lista = indice.get(clientId) ?? [];
  const trocasNoMes = lista.filter((h) => {
    const dia = String(h.from ?? "").slice(0, 10);
    return dia > inicio && dia <= ultimoDia;
  });
  if (trocasNoMes.length === 0) {
    return [{ segmento: segmentoNaData(indice, clientId, ultimoDia, segmentoAtual), volumeM3 }];
  }

  const arredondar = (v: number) => Math.round(v * 100) / 100;
  const saida: VolumeNoSegmento[] = [];
  const somar = (segmento: string, volume: number) => {
    const valor = arredondar(volume);
    if (valor <= 0) return;
    const ultimo = saida[saida.length - 1];
    if (ultimo && ultimo.segmento === segmento) {
      ultimo.volumeM3 = arredondar(ultimo.volumeM3 + valor);
    } else {
      saida.push({ segmento, volumeM3: valor });
    }
  };

  let segmento = segmentoNaData(indice, clientId, inicio, segmentoAtual);
  let atribuido = 0;
  for (const troca of trocasNoMes) {
    // sem o volume conhecido, o mês fica no segmento anterior (não move volume sem data)
    const limite = Math.min(
      Math.max(troca.volumeAntes != null ? troca.volumeAntes : volumeM3, atribuido),
      volumeM3,
    );
    somar(segmento, limite - atribuido);
    atribuido = limite;
    segmento = troca.segment;
  }
  somar(segmento, volumeM3 - atribuido);
  return saida;
}
