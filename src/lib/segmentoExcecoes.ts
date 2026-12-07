import type { MonthlyVolume, SegmentoExcecao } from "./types";

const arredondar = (v: number) => Math.round(v * 100) / 100;

/**
 * Aplica as exceções de segmento aos volumes mensais: o volume de uma coleta que foi
 * feita em outro segmento sai do segmento do cadastro e entra no segmento informado.
 * O total do cliente no mês não muda — só a divisão entre os segmentos.
 */
export function volumesComExcecoes(
  volumes: MonthlyVolume[],
  excecoes: SegmentoExcecao[] = [],
): MonthlyVolume[] {
  const porClienteMes = new Map<string, SegmentoExcecao[]>();
  for (const e of excecoes) {
    if (!e?.clientId || !e.segment || !(e.volumeM3 > 0)) continue;
    const chave = `${e.clientId}|${String(e.month ?? "").slice(0, 10)}`;
    const lista = porClienteMes.get(chave) ?? [];
    lista.push(e);
    porClienteMes.set(chave, lista);
  }
  if (porClienteMes.size === 0) return volumes;

  const saida: MonthlyVolume[] = [];
  for (const v of volumes) {
    const chave = v.clientId ? `${v.clientId}|${String(v.month ?? "").slice(0, 10)}` : "";
    const lista = chave ? porClienteMes.get(chave) : undefined;
    if (!lista || lista.length === 0) {
      saida.push(v);
      continue;
    }
    const excedenteBruto = arredondar(lista.reduce((acc, e) => acc + e.volumeM3, 0));
    // nunca tira do mês mais do que o volume lançado: o total do cliente não muda
    const fator = excedenteBruto > v.volumeM3 && excedenteBruto > 0 ? v.volumeM3 / excedenteBruto : 1;
    const atribuidas = lista.map((e) => ({
      ...e,
      volumeM3: arredondar(e.volumeM3 * fator),
      toneladas: arredondar(e.toneladas * fator),
    }));
    const excedente = arredondar(atribuidas.reduce((acc, e) => acc + e.volumeM3, 0));
    const excedenteToneladas = arredondar(atribuidas.reduce((acc, e) => acc + e.toneladas, 0));
    const restante = arredondar(v.volumeM3 - excedente);
    if (restante > 0) {
      const toneladasRestantes =
        v.toneladas != null ? Math.max(0, arredondar(v.toneladas - excedenteToneladas)) : null;
      saida.push({ ...v, volumeM3: restante, toneladas: toneladasRestantes });
    }
    for (const e of atribuidas) {
      if (!(e.volumeM3 > 0)) continue;
      saida.push({
        id: `${v.id}::${e.segment}`,
        clientId: v.clientId,
        label: v.label,
        month: v.month,
        volumeM3: e.volumeM3,
        toneladas: e.toneladas > 0 ? e.toneladas : null,
        segmento: e.segment,
      });
    }
  }
  return saida;
}
