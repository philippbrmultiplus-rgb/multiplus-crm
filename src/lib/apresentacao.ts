/**
 * Números da apresentação mensal: lê o que já está no app (volumes, clientes,
 * cadência e pagamentos) e monta o retrato do mês escolhido.
 */
import { diasUteisNoMes } from "./calendario";
import { diasUteisDoMes, metaDoAno, metaDoMes, metasDoMes } from "./metas";
import { formatDateBR } from "./geo";
import { BASE_LAT, BASE_LNG, roadKm, toLocalDateKey } from "./geo";
import type { AppState, CacambasTipo, Client, MonthlyVolume, SegmentoHistorico } from "./types";
import {
  indexarSegmentoHistorico,
  volumesPorSegmentoNoMes,
} from "./segmentoHistorico";
import { volumesComExcecoes } from "./segmentoExcecoes";

export const NOMES_MES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const SEM_CADASTRO = "Sem cadastro";

export interface ValorMes {
  mes: string;
  valor: number;
}

export interface SegmentoResumo {
  nome: string;
  /** um valor por mês comparado, em ordem cronológica */
  valores: ValorMes[];
  atual: number;
  anterior: number;
  /** variação % do mês anterior para o mês da apresentação */
  variacao: number;
  /** fatia do mês da apresentação (%) */
  participacao: number;
}

export interface GrupoResumo {
  nome: string;
  atual: number;
  anterior: number;
  variacao: number;
  segmentos: SegmentoResumo[];
}

export interface TopCliente {
  nome: string;
  atual: number;
  anterior: number;
  variacao: number;
  participacao: number;
}

/** volume de 2025 por mês (coluna amarela do modelo antigo) */
export const VOLUME_2025 = [2615, 3567, 4025, 3999, 4448, 3980, 4417, 4331, 4659, 5718, 4121, 3925];

export interface MesComparativoAno {
  nome: string;
  mes: string;
  v2025: number;
  v2026: number;
  dias2025: number;
  dias2026: number;
  /** crescimento de 2025 para 2026 no mesmo mês (%) */
  crescimento: number | null;
}

export interface MesComparativo {
  mes: string;
  nome: string;
  valor: number;
  diasUteis: number;
  diasUteisMes: number;
  parcial: boolean;
  atingimento: number;
  meta: number;
}

export interface ClienteVolume {
  nome: string;
  cidade: string;
  segmento: string;
  volume: number;
}

export interface ApresentacaoMensal {
  mes: string;
  mesNome: string;
  ano: number;
  meta: number;
  total: number;
  anterior: number;
  variacao: number;
  atingimento: number;
  diasUteis: number;
  diasUteisMes: number;
  parcial: boolean;
  corteEm: string | null;
  clientesAtendidos: number;
  meses: { mes: string; nome: string; nomeCurto: string }[];
  comerciais: SegmentoResumo[];
  logisticos: SegmentoResumo[];
  grupos: GrupoResumo[];
  top10: TopCliente[];
  comparativo: MesComparativo[];
  /** meta mensal de cada segmento (meta do dia × dias úteis) */
  metasSegmentos: { nome: string; dia: number; meta: number }[];
  /** caçambas preenchidas à mão no mês (null quando o mês não tem nada) */
  cacambas: { rollon: CacambasTipo; poli: CacambasTipo } | null;
  /** faturamento do mês preenchido à mão */
  faturamento: { linhas: { cliente: string; valor: number }[]; total: number };
  /** filas de espera de caçambas preenchidas à mão (uma para cada tipo) */
  filas: {
    tipo: "rollon" | "poli";
    titulo: string;
    linhas: { cliente: string; cidade: string; volume: number; distanciaKm: number | null }[];
    total: number;
  }[];
  /** comparativo de 2025 (modelo antigo) com 2026 (dados do app) */
  comparativoAnual: {
    meses: MesComparativoAno[];
    total2025: number;
    total2026: number;
    crescimentoTotal: number | null;
  };
  forecast: {
    realizado: number;
    mediaMensal: number;
    projecao: number;
    metaAnual: number;
    faltante: number;
    /** período somado no realizado (janeiro até o mês da apresentação) */
    mesInicio: string;
    mesFim: string;
    meses: number;
    porMes: { nome: string; valor: number }[];
  };
  filaEspera: ClienteVolume[];
  novos: ClienteVolume[];
  resultado: {
    clientesNovos: number;
    volumeNovos: number;
    clientesAtendidos: number;
    aReceber: number;
    clientesAReceber: number;
  };
}

/** distância rodoviária aproximada (km) da base até a cidade, usando as coordenadas dos clientes */
function chaveTexto(valor: string): string {
  return (valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function chaveCidade(valor: string): string {
  return (valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\b(SP|ESTADO|BRASIL)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** distância da base até o cliente (pelo nome) ou, se não achar, até a cidade */
export function distanciaDoCliente(
  cliente: string,
  cidade: string,
  clients: Client[],
  settings: { homeLat?: number | null; homeLng?: number | null },
): number | null {
  const baseLat = settings.homeLat ?? BASE_LAT;
  const baseLng = settings.homeLng ?? BASE_LNG;
  const nome = chaveTexto(cliente);
  if (nome) {
    const achado = clients.find(
      (c) => c.lat != null && c.lng != null && chaveTexto(c.name) === nome,
    );
    if (achado && achado.lat != null && achado.lng != null) {
      return roadKm(baseLat, baseLng, achado.lat, achado.lng);
    }
    const parcial = clients.filter(
      (c) => c.lat != null && c.lng != null && nome.length >= 4 && chaveTexto(c.name).startsWith(nome),
    );
    if (parcial.length === 1 && parcial[0].lat != null && parcial[0].lng != null) {
      return roadKm(baseLat, baseLng, parcial[0].lat, parcial[0].lng);
    }
  }
  return distanciaDaCidade(cidade, clients, settings);
}

export function distanciaDaCidade(
  cidade: string,
  clients: Client[],
  settings: { homeLat?: number | null; homeLng?: number | null },
): number | null {
  const alvo = chaveCidade(cidade);
  if (!alvo) return null;

  const comCoordenada = clients.filter(
    (c) => c.lat != null && c.lng != null && chaveCidade(c.city || "") !== "",
  );

  // nome exato (ignorando acento, " - SP" e pontuação)
  let achado = comCoordenada.find((c) => chaveCidade(c.city || "") === alvo);

  // nome começando igual (ex.: "Campina" -> "Campinas"), desde que aponte para uma única cidade
  if (!achado) {
    const candidatos = comCoordenada.filter((c) => chaveCidade(c.city || "").startsWith(alvo));
    const cidades = new Set(candidatos.map((c) => chaveCidade(c.city || "")));
    if (cidades.size === 1) achado = candidatos[0];
  }

  // nome contido na cidade (digitou "Ribeirão" para "Ribeirão Preto")
  if (!achado && alvo.length >= 4) {
    const candidatos = comCoordenada.filter((c) => chaveCidade(c.city || "").includes(alvo));
    const cidades = new Set(candidatos.map((c) => chaveCidade(c.city || "")));
    if (cidades.size === 1) achado = candidatos[0];
  }

  if (!achado || achado.lat == null || achado.lng == null) return null;
  const baseLat = settings.homeLat ?? BASE_LAT;
  const baseLng = settings.homeLng ?? BASE_LNG;
  return roadKm(baseLat, baseLng, achado.lat, achado.lng);
}

/** meses com lançamento, do mais antigo para o mais novo (yyyy-mm-01) */
export function mesesComVolume(volumes: MonthlyVolume[]): string[] {
  return [...new Set(volumes.map((v) => v.month))].sort();
}

export function nomeMesCurto(mes: string): string {
  const [, m] = mes.split("-").map(Number);
  return NOMES_MES[(m || 1) - 1];
}

/** valor em R$ de um texto como "R$ 800,00" (0 quando não dá para ler) */
function valorEmReais(texto: string | null | undefined): number {
  const limpo = String(texto ?? "").replace(/\s/g, "");
  const achado = limpo.match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/);
  if (!achado) return 0;
  const inteiro = Number(achado[1].replace(/\./g, ""));
  const centavos = Number(achado[2] ?? 0);
  return inteiro + centavos / 100;
}

/**
 * Nomes de segmento que andam juntos nos relatórios:
 * Rollon + Rollon/Carregamento na hora, todos os Poli, Terceiro + carregamento na hora.
 */
export function normalizarSegmento(segmento: string): string {
  const seg = (segmento || "").trim();
  if (seg.startsWith("Terceiro")) return "Terceiro";
  if (seg.startsWith("Poli")) return "Poli";
  if (seg.startsWith("Rollon")) return "Rollon";
  return seg || "Sem segmento";
}

function grupoDoSegmento(segmento: string): string | null {
  const seg = (segmento || "").trim();
  if (seg.startsWith("Rollon")) return "Rollon";
  if (seg.startsWith("Poli")) return "Poli";
  if (seg.startsWith("Porta a Porta")) return "Porta a Porta";
  if (seg.startsWith("Terceiro")) return "Terceiro";
  return null;
}

interface Linha {
  chave: string;
  nome: string;
  cidade: string;
  segmento: string;
  comercial: string;
  /** linha criada por uma coleta que entrou em outro segmento (não é cliente novo) */
  excecao?: boolean;
  valores: Map<string, number>;
}

function montarLinhas(
  volumes: MonthlyVolume[],
  clients: Client[],
  segmentHistory: SegmentoHistorico[] = [],
  segmentoExcecoes: AppState["segmentoExcecoes"] = [],
): Linha[] {
  const porCliente = new Map<string, Client>();
  for (const c of clients) porCliente.set(c.id, c);

  const indiceSegmentos = indexarSegmentoHistorico(segmentHistory);
  const comExcecao = volumesComExcecoes(volumes, segmentoExcecoes);

  const mapa = new Map<string, Linha>();

  /** soma o volume do mês na linha do cliente e segmento */
  const somar = (
    chave: string,
    nome: string,
    cidade: string,
    segmento: string,
    comercial: string,
    excecao: boolean,
    mes: string,
    volume: number,
  ) => {
    if (!(volume > 0)) return;
    let linha = mapa.get(chave);
    if (!linha) {
      linha = {
        chave,
        nome,
        cidade,
        segmento: normalizarSegmento(segmento),
        comercial,
        excecao,
        valores: new Map(),
      };
      mapa.set(chave, linha);
    }
    linha.valores.set(mes, (linha.valores.get(mes) ?? 0) + volume);
  };

  for (const v of comExcecao) {
    const cliente = v.clientId ? porCliente.get(v.clientId) : undefined;
    const nome = cliente?.name ?? v.label ?? SEM_CADASTRO;
    const cidade = cliente?.city ?? "";
    const comercial = cliente?.segmentoComercial?.trim() || "Sem segmento";
    if (!v.clientId) {
      somar(`sem:${v.label ?? v.id}`, nome, cidade, "", comercial, false, v.month, v.volumeM3);
      continue;
    }
    // dentro do mês, o volume lançado antes da troca de segmento fica no segmento anterior
    const atribuicoes = v.segmento
      ? [{ segmento: v.segmento, volumeM3: v.volumeM3 }]
      : volumesPorSegmentoNoMes(
          indiceSegmentos,
          v.clientId,
          v.month,
          cliente?.segment ?? "",
          v.volumeM3,
        );
    for (const a of atribuicoes) {
      somar(
        `${v.clientId}|${a.segmento}`,
        nome,
        cidade,
        a.segmento,
        comercial,
        Boolean(v.segmento),
        v.month,
        a.volumeM3,
      );
    }
  }
  return [...mapa.values()];
}

function resumirPorCampo(
  linhas: Linha[],
  campo: "segmento" | "comercial",
  meses: string[],
  totalMes: number,
): SegmentoResumo[] {
  const mapa = new Map<string, number[]>();
  for (const l of linhas) {
    const nome = l[campo];
    const valores = mapa.get(nome) ?? meses.map(() => 0);
    meses.forEach((m, i) => {
      valores[i] += l.valores.get(m) ?? 0;
    });
    mapa.set(nome, valores);
  }
  return [...mapa.entries()]
    .map(([nome, valores]) => {
      const atual = valores[valores.length - 1] ?? 0;
      const anterior = valores[valores.length - 2] ?? 0;
      return {
        nome,
        valores: meses.map((mes, i) => ({ mes, valor: Math.round(valores[i] * 10) / 10 })),
        atual,
        anterior,
        variacao: anterior > 0 ? ((atual - anterior) / anterior) * 100 : atual > 0 ? 100 : 0,
        participacao: totalMes > 0 ? (atual / totalMes) * 100 : 0,
      };
    })
    .sort((a, b) => b.atual - a.atual || a.nome.localeCompare(b.nome, "pt-BR"));
}

/** junta em uma linha por cliente as linhas separadas por segmento (troca no meio do mês) */
function linhasPorCliente(linhas: Linha[]): Linha[] {
  const mapa = new Map<string, Linha>();
  for (const l of linhas) {
    const chave = l.chave.startsWith("sem:") ? l.chave : l.chave.split("|")[0];
    const atual = mapa.get(chave);
    if (!atual) {
      mapa.set(chave, { ...l, chave, valores: new Map(l.valores) });
      continue;
    }
    for (const [mes, valor] of l.valores) {
      atual.valores.set(mes, (atual.valores.get(mes) ?? 0) + valor);
    }
    atual.excecao = Boolean(atual.excecao && l.excecao);
  }
  return [...mapa.values()];
}

/** segmento com o maior volume do cliente naquele mês (rótulo das listas por cliente) */
function segmentoDoMes(linhas: Linha[], chaveCliente: string, mes: string): string {
  let escolhido = "";
  let maior = -1;
  for (const l of linhas) {
    if (l.chave.split("|")[0] !== chaveCliente) continue;
    const volume = l.valores.get(mes) ?? 0;
    if (volume > maior) {
      maior = volume;
      escolhido = l.segmento;
    }
  }
  return escolhido;
}

/** monta todos os números da apresentação do mês pedido (yyyy-mm-01) */
export function construirApresentacao(state: AppState, mes: string): ApresentacaoMensal {
  const hoje = toLocalDateKey(new Date().toISOString());
  const mesAtual = hoje.slice(0, 7);
  const alvo = mes.slice(0, 10);
  const [ano, numeroMes] = alvo.split("-").map(Number);

  const todos = mesesComVolume(state.volumes);
  // o comparativo dos slides usa os 3 últimos meses (2 anteriores + o mês da apresentação)
  const anteriores = todos.filter((m) => m < alvo).slice(-2);
  const mesesBase = [...anteriores, alvo];
  const parcial = alvo.slice(0, 7) === mesAtual;

  const linhas = montarLinhas(
    state.volumes,
    state.clients,
    state.segmentHistory ?? [],
    state.segmentoExcecoes ?? [],
  );
  const totalDoMes = (m: string) => linhas.reduce((acc, l) => acc + (l.valores.get(m) ?? 0), 0);

  const total = totalDoMes(alvo);
  const anterior = totalDoMes(anteriores[anteriores.length - 1] ?? "");
  // meta do mês = metas diárias de cada segmento × dias úteis do mês
  const meta = metaDoMes(state.metas ?? [], alvo, state.settings);

  const diasUteisMes = diasUteisNoMes(alvo, null, state.settings.workingDays);
  const diasUteis = diasUteisNoMes(alvo, parcial ? hoje : null, state.settings.workingDays);

  const metasDia = metasDoMes(state.metas ?? [], alvo, state.settings);
  const diasDaMeta = diasUteisDoMes(state.settings, alvo);
  const metasSegmentos = [
    { nome: "Rollon", dia: metasDia.rollon, meta: metasDia.rollon * diasDaMeta },
    { nome: "Poli", dia: metasDia.poli, meta: metasDia.poli * diasDaMeta },
    { nome: "Porta a Porta", dia: metasDia.pap, meta: metasDia.pap * diasDaMeta },
    { nome: "Terceiro", dia: metasDia.terceiro, meta: metasDia.terceiro * diasDaMeta },
  ].filter((m) => m.dia > 0);

  // "Sem segmento" não entra no gráfico de segmentos comercial
  const comerciais = resumirPorCampo(linhas, "comercial", mesesBase, total).filter(
    (s) => s.nome !== "Sem segmento",
  );
  const logisticos = resumirPorCampo(linhas, "segmento", mesesBase, total);

  const grupos: GrupoResumo[] = ["Rollon", "Poli", "Porta a Porta", "Terceiro"].map((nome) => {
    const doGrupo = linhas.filter((l) => grupoDoSegmento(l.segmento) === nome);
    const atual = doGrupo.reduce((acc, l) => acc + (l.valores.get(alvo) ?? 0), 0);
    const antes = doGrupo.reduce((acc, l) => acc + (l.valores.get(anteriores[anteriores.length - 1] ?? "") ?? 0), 0);
    return {
      nome,
      atual,
      anterior: antes,
      variacao: antes > 0 ? ((atual - antes) / antes) * 100 : atual > 0 ? 100 : 0,
      segmentos: resumirPorCampo(doGrupo, "comercial", mesesBase, atual).filter((s) =>
        s.valores.some((v) => v.valor > 0),
      ),
    };
  });

  const linhasDoCliente = linhasPorCliente(linhas);
  const mesAnterior = anteriores[anteriores.length - 1] ?? "";

  const top10: TopCliente[] = linhasDoCliente
    .map((l) => {
      const atual = l.valores.get(alvo) ?? 0;
      const antes = l.valores.get(anteriores[anteriores.length - 1] ?? "") ?? 0;
      return {
        nome: l.nome,
        atual,
        anterior: antes,
        variacao: antes > 0 ? ((atual - antes) / antes) * 100 : atual > 0 ? 100 : 0,
        participacao: total > 0 ? (atual / total) * 100 : 0,
      };
    })
    .filter((c) => c.atual > 0)
    .sort((a, b) => b.atual - a.atual || a.nome.localeCompare(b.nome, "pt-BR"))
    .slice(0, 10);

  const comparativo: MesComparativo[] = mesesBase.map((m) => {
    const emAndamento = m.slice(0, 7) === mesAtual;
    const valor = totalDoMes(m);
    // cada mês tem a própria meta (os dias úteis mudam e o Porta a Porta entra em outubro)
    const metaDoPeriodo = metaDoMes(state.metas ?? [], m, state.settings);
    return {
      mes: m,
      nome: nomeMesCurto(m),
      valor,
      diasUteis: diasUteisNoMes(m, emAndamento ? hoje : null, state.settings.workingDays),
      diasUteisMes: diasUteisNoMes(m, null, state.settings.workingDays),
      parcial: emAndamento,
      atingimento: metaDoPeriodo > 0 ? (valor / metaDoPeriodo) * 100 : 0,
      meta: metaDoPeriodo,
    };
  });

  // forecast: soma todos os meses do ano até o mês da apresentação
  const mesesDoAno = todos.filter((m) => m >= `${ano}-01-01` && m <= alvo);
  // caçambas e fila de espera: vêm do preenchimento manual do mês
  const registroCacambas = (state.cacambas ?? []).find((c) => c.mes === alvo) ?? null;
  const faturamentoLinhas = (state.faturamento ?? [])
    .filter((f) => f.mes === alvo)
    .sort((a, b) => a.posicao - b.posicao)
    .map((f) => ({ cliente: f.cliente, valor: f.valor }));
  const faturamento = {
    linhas: faturamentoLinhas,
    total: faturamentoLinhas.reduce((acc, l) => acc + l.valor, 0),
  };

  const filas = (["rollon", "poli"] as const).map((tipo) => {
    const linhas = (state.fila ?? [])
      .filter((f) => f.mes === alvo && f.tipo === tipo)
      .sort((a, b) => a.posicao - b.posicao)
      .map((f) => ({
        cliente: f.cliente,
        cidade: f.cidade,
        volume: f.volume,
        distanciaKm: distanciaDoCliente(f.cliente, f.cidade, state.clients, state.settings),
      }));
    return {
      tipo,
      titulo: tipo === "rollon" ? "Fila de espera - caçamba de 26 m³" : "Fila de espera - caçamba de 5 m³",
      linhas,
      total: linhas.reduce((acc, l) => acc + l.volume, 0),
    };
  });

  const comparativoAnual = {
    meses: VOLUME_2025.map((v2025, i) => {
      const mes = `${ano}-${String(i + 1).padStart(2, "0")}-01`;
      const v2026 = totalDoMes(mes);
      return {
        nome: NOMES_MES[i].slice(0, 3),
        mes,
        v2025,
        v2026,
        dias2025: diasUteisNoMes(`2025-${String(i + 1).padStart(2, "0")}-01`, null, state.settings.workingDays),
        dias2026: diasUteisNoMes(mes, null, state.settings.workingDays),
        // sem movimento em um dos anos não há crescimento a comparar
        crescimento: v2025 > 0 && v2026 > 0 ? ((v2026 - v2025) / v2025) * 100 : null,
      };
    }),
    total2025: VOLUME_2025.reduce((acc, v) => acc + v, 0),
    total2026: 0,
    crescimentoTotal: null as number | null,
  };
  comparativoAnual.total2026 = comparativoAnual.meses.reduce((acc, m) => acc + m.v2026, 0);
  comparativoAnual.crescimentoTotal =
    comparativoAnual.total2025 > 0
      ? ((comparativoAnual.total2026 - comparativoAnual.total2025) / comparativoAnual.total2025) * 100
      : null;

  const realizado = mesesDoAno.reduce((acc, m) => acc + totalDoMes(m), 0);
  const mediaMensal = mesesDoAno.length ? realizado / mesesDoAno.length : 0;
  const projecao = mediaMensal * 12;

  const filaEspera: ClienteVolume[] = linhasDoCliente
    .filter((l) => (l.valores.get(alvo) ?? 0) <= 0 && (l.valores.get(mesAnterior) ?? 0) > 0)
    .map((l) => ({
      nome: l.nome,
      cidade: l.cidade,
      segmento: segmentoDoMes(linhas, l.chave, mesAnterior),
      volume: l.valores.get(mesAnterior) ?? 0,
    }))
    .sort((a, b) => b.volume - a.volume || a.nome.localeCompare(b.nome, "pt-BR"));

  // primeiro mês em que o cliente aparece na planilha, mesmo com volume zerado:
  // quem já estava na carteira em mês anterior não entra como cliente novo no mês
  const primeiroMesDoCliente = new Map<string, string>();
  for (const v of state.volumes) {
    if (!v.clientId) continue;
    const atual = primeiroMesDoCliente.get(v.clientId);
    if (!atual || v.month < atual) primeiroMesDoCliente.set(v.clientId, v.month);
  }

  // clientes marcados no cadastro para não aparecerem como novos na apresentação
  const excluidosDosNovos = new Set(
    state.clients.filter((c) => c.excluirNovos).map((c) => c.id),
  );

  const novos: ClienteVolume[] = linhasDoCliente
    .filter((l) => {
      if (l.excecao) return false;
      if (excluidosDosNovos.has(l.chave)) return false;
      if ((l.valores.get(alvo) ?? 0) <= 0) return false;
      const primeiro = l.chave.startsWith("sem:")
        ? [...l.valores.keys()].sort()[0]
        : primeiroMesDoCliente.get(l.chave);
      return primeiro === alvo;
    })
    .map((l) => ({
      nome: l.nome,
      cidade: l.cidade,
      segmento: segmentoDoMes(linhas, l.chave, alvo),
      volume: l.valores.get(alvo) ?? 0,
    }))
    .sort((a, b) => b.volume - a.volume || a.nome.localeCompare(b.nome, "pt-BR"));

  const idsAReceber = new Set<string>();
  let aReceber = 0;
  for (const p of state.payments) {
    const modalidade = String(p.modalidade ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    if (!p.clientId || !/a\s*receber/i.test(modalidade)) continue;
    idsAReceber.add(p.clientId);
    aReceber += valorEmReais(p.valor);
  }

  return {
    mes: alvo,
    mesNome: NOMES_MES[(numeroMes || 1) - 1],
    ano,
    meta,
    total,
    anterior,
    variacao: anterior > 0 ? ((total - anterior) / anterior) * 100 : 0,
    atingimento: meta > 0 ? (total / meta) * 100 : 0,
    diasUteis,
    diasUteisMes,
    /** meta de entrada de um dia útil (soma das metas diárias dos segmentos) */
    metaDia: metasDia.total,
    /** média de entrada por dia útil decorrido no mês */
    mediaDia: diasUteis > 0 ? total / diasUteis : 0,
    parcial,
    corteEm: parcial ? formatDateBR(hoje) : null,
    clientesAtendidos: linhas.filter((l) => (l.valores.get(alvo) ?? 0) > 0).length,
    meses: mesesBase.map((m) => ({
      mes: m,
      nome: `${nomeMesCurto(m)}/${m.slice(0, 4)}`,
      nomeCurto: nomeMesCurto(m),
    })),
    comerciais,
    logisticos,
    grupos,
    top10,
    comparativo,
    metasSegmentos,
    cacambas: registroCacambas ? { rollon: registroCacambas.rollon, poli: registroCacambas.poli } : null,
    faturamento,
    filas,
    comparativoAnual,
    forecast: {
      realizado,
      mediaMensal,
      projecao,
      metaAnual: metaDoAno(state.metas ?? [], ano, state.settings),
      faltante: Math.max(0, metaDoAno(state.metas ?? [], ano, state.settings) - realizado),
      mesInicio: mesesDoAno.length ? nomeMesCurto(mesesDoAno[0]) : nomeMesCurto(alvo),
      mesFim: nomeMesCurto(alvo),
      meses: mesesDoAno.length,
      porMes: mesesDoAno.map((m) => ({ nome: nomeMesCurto(m), valor: totalDoMes(m) })),
    },
    filaEspera,
    novos,
    resultado: {
      clientesNovos: novos.length,
      volumeNovos: novos.reduce((acc, n) => acc + n.volume, 0),
      clientesAtendidos: linhas.filter((l) => (l.valores.get(alvo) ?? 0) > 0).length,
      aReceber,
      clientesAReceber: idsAReceber.size,
    },
  };
}
