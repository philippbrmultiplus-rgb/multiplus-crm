import type { BaseCalculo } from "./types";

/** rótulos usados no cadastro e na ficha do cliente */
export const BASE_CALCULO_LABEL: Record<BaseCalculo, string> = {
  carga: "Por carga",
  m3: "Por m³",
  tonelada: "Por tonelada",
};

/** complemento usado no campo de valor ("valor pago por m³") */
export const BASE_CALCULO_UNIDADE: Record<BaseCalculo, string> = {
  carga: "por carga",
  m3: "por m³",
  tonelada: "por tonelada",
};

/** quantidades do mês que entram no cálculo do valor pago */
export interface QuantidadeMes {
  /** m³ coletados no mês */
  volumeM3: number;
  /** toneladas coletadas no mês (quando a planilha informa) */
  toneladas: number;
  /** nº de cargas (viagens) do mês */
  cargas: number;
}

/** lê "R$ 50,00", "50,00", "50.00", "78,5" ou "50" — null quando não há número */
export function parseNumero(texto: string): number | null {
  if (!texto) return null;
  const achado = String(texto).match(/\d[\d.,]*/);
  if (!achado) return null;
  let bruto = achado[0].replace(/[.,]+$/, "");
  if (bruto.includes(",")) bruto = bruto.replace(/\./g, "").replace(",", ".");
  else if ((bruto.match(/\./g) ?? []).length > 1) bruto = bruto.replace(/\./g, "");
  const numero = Number(bruto);
  return Number.isFinite(numero) ? numero : null;
}

/** valor combinado por carga / m³ / tonelada, como está escrito no cadastro */
export function parseValorUnitario(texto: string): number | null {
  return parseNumero(texto);
}

/** quantidade que multiplica o valor unitário, conforme a base combinada */
export function quantidadeDaBase(base: BaseCalculo, q: QuantidadeMes): number {
  if (base === "m3") return q.volumeM3;
  if (base === "tonelada") return q.toneladas;
  return q.cargas;
}

/**
 * Valor a pagar no mês: valor unitário × quantidade lançada (volume, peso ou nº de
 * cargas). Devolve null quando falta o valor combinado ou a quantidade do mês.
 */
export function valorAPagarDoMes(
  base: BaseCalculo | null | undefined,
  valorUnitario: number | null | undefined,
  q: QuantidadeMes,
): number | null {
  if (!base || !valorUnitario || valorUnitario <= 0) return null;
  const quantidade = quantidadeDaBase(base, q);
  if (!quantidade || quantidade <= 0) return null;
  return Math.round(quantidade * valorUnitario * 100) / 100;
}

/** quantidades por mês a partir do histórico de coletas do cliente */
export interface MesColetado extends QuantidadeMes {
  /** primeiro dia do mês (yyyy-mm-01) */
  mes: string;
}

export function quantidadesPorMes(
  coletas: Array<{ date: string; volume?: number | null; toneladas?: number | null; trocas?: number }>,
): MesColetado[] {
  const mapa = new Map<string, MesColetado>();
  for (const c of coletas) {
    const dia = String(c.date ?? "").slice(0, 10);
    if (dia.length < 10) continue;
    const mes = `${dia.slice(0, 7)}-01`;
    const atual = mapa.get(mes) ?? { mes, volumeM3: 0, toneladas: 0, cargas: 0 };
    atual.volumeM3 += Number(c.volume ?? 0) || 0;
    atual.toneladas += Number(c.toneladas ?? 0) || 0;
    atual.cargas += Math.max(1, Number(c.trocas ?? 1) || 1);
    mapa.set(mes, atual);
  }
  return [...mapa.values()]
    .map((m) => ({
      ...m,
      volumeM3: Math.round(m.volumeM3 * 100) / 100,
      toneladas: Math.round(m.toneladas * 100) / 100,
    }))
    .sort((a, b) => (a.mes < b.mes ? 1 : -1));
}

/** data do mês (yyyy-mm-01) por extenso curto: "nov/2026" */
export function rotuloMes(mes: string): string {
  const [ano, m] = String(mes).split("-");
  const nomes = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const indice = Number(m) - 1;
  return `${nomes[indice] ?? m}/${ano}`;
}

/** R$ 1.234,56 */
export function formatarReais(valor: number): string {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** quantidade por extenso com a unidade da base: "1.046,2 m³", "78,5 t", "54 cargas" */
export function formatarQuantidade(base: BaseCalculo, q: QuantidadeMes): string {
  const numero = (v: number) =>
    v.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  if (base === "m3") return `${numero(q.volumeM3)} m³`;
  if (base === "tonelada") return `${numero(q.toneladas)} t`;
  return `${numero(q.cargas)} ${q.cargas === 1 ? "carga" : "cargas"}`;
}
