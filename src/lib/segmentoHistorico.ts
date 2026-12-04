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
