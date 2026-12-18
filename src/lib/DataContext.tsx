import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
/* eslint-disable @typescript-eslint/no-explicit-any -- linhas (rows) do Supabase */
import { toast } from "sonner";
import { SUPABASE_URL, supabase } from "@/integrations/supabase/client";
import { clientsPLN, seedPaymentsPLN } from "@/data/clientsPLN";
import type {
  AppState,
  CacambasMes,
  CacambasTipo,
  Client,
  ClientAlert,
  ClientCadence,
  ClientNote,
  ClientPayment,
  ClientProspectNote,
  FaturamentoCliente,
  FilaCliente,
  InternalProspect,
  InternalProspectNote,
  MetaMes,
  MonthlyVolume,
  PermissaoUsuario,
  Role,
  RouteActivity,
  RoutePlanResult,
  RouteVisit,
  Settings,
  Atividade,
  AtividadeComentario,
  AtividadeStatus,
  SegmentoHistorico,
  SegmentoExcecao,
  Tier,
  Visit,
  VisitStatus,
  WeeklyRoute,
  ProspectVisitInput,
} from "./types";
import { generateWeekRoute, mergeWeekRoute } from "./route";
import { carregarPlanilha, type LancamentoPlanilha } from "./planilha";
import { formatDateBR, toLocalDateKey } from "./geo";
import { tierOfFreq } from "./cadence";

/**
 * Memória local (cache do navegador) separada por unidade: o mesmo código roda em
 * vários projetos e cada um tem a sua base — a chave leva o endereço da nuvem para
 * que os dados de uma unidade nunca apareçam em outra.
 */
const CHAVE_UNIDADE = (() => {
  try {
    return new URL(SUPABASE_URL).host.replace(/[^a-z0-9]/gi, "").slice(0, 24);
  } catch {
    return "local";
  }
})();
const STORAGE_KEY = `mp-app-state.v1.${CHAVE_UNIDADE}`;

/** mensagem amigável quando o navegador não consegue falar com o servidor */
const MENSAGEM_SEM_CONEXAO =
  "O servidor não respondeu (tempo esgotado). Se a internet está funcionando, desative VPN / iCloud Private Relay / bloqueador de anúncios ou DNS particular neste aparelho e tente de novo — ou use outro aparelho.";

/** erros de rede do navegador (o famoso "Failed to fetch") */
function falhaDeRede(mensagem: string): boolean {
  return /failed to fetch|networkerror|network error|load failed|fetch failed|econn|timeout/i.test(
    mensagem,
  );
}

/** fotos já enviadas que não conseguiram anexar à visita (queda de conexão no meio do caminho) */
const PENDING_PHOTOS_KEY = "rs-pending-photos.v1";

interface PendingPhoto {
  visitId: string;
  urls: string[];
}

function loadPendingPhotos(): PendingPhoto[] {
  try {
    const raw = localStorage.getItem(PENDING_PHOTOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingPhoto[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingPhotos(list: PendingPhoto[]) {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_PHOTOS_KEY);
    else localStorage.setItem(PENDING_PHOTOS_KEY, JSON.stringify(list));
  } catch {
    // storage indisponível — ignora
  }
}

/** anotações de prospecção que não conseguiram salvar (conexão/sessão) */
const PENDING_NOTES_KEY = "rs-pending-notes.v1";

interface PendingNote {
  tabela: "client_prospect_notes" | "internal_prospect_notes";
  row: Record<string, unknown>;
}

function loadPendingNotes(): PendingNote[] {
  try {
    const raw = localStorage.getItem(PENDING_NOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingNote[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingNotes(list: PendingNote[]) {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_NOTES_KEY);
    else localStorage.setItem(PENDING_NOTES_KEY, JSON.stringify(list));
  } catch {
    // storage indisponível — ignora
  }
}

function enqueuePendingNote(item: PendingNote) {
  const pendentes = loadPendingNotes().filter((p) => !(p.row?.id === item.row?.id));
  pendentes.push(item);
  savePendingNotes(pendentes);
}

// eslint-disable-next-line react-refresh/only-export-components
export const defaultSettings: Settings = {
  homeLat: -22.7819623,
  homeLng: -47.1286510,
  workStart: "07:00",
  workEnd: "17:00",
  visitTimeMin: 30,
  travelSpeedKmh: 75,
  workingDays: [1, 2, 3, 4, 5],
  tierAThreshold: 100,
  tierBThreshold: 20,
  visitRadiusM: 300,
  planilhaVersao: null,
  unidadeNome: "Multiplus Paulínia",
  metaDiaRollon: 260,
  metaDiaPoli: 60,
  metaDiaTerceiro: 8.5,
  metaDiaPap: 10,
  metaMes: 6000,
  empresaRazao: "MULTIPLUS RECICLAGEM DE GESSO LTDA",
  empresaCnpj: "54.927.423/0001-80",
  empresaIe: "096/4011336",
  empresaEndereco: "AV SEVERO DULLIUS, N°125, ANCHIETA",
  empresaCidade: "Porto Alegre",
  empresaUf: "RS",
  empresaCep: "90200-310",
  contratoForo: "Porto Alegre/RS",
  contratoPrazoMeses: 36,
  contratoValorViagem: 1400,
  contratoValorEquipamento: 1400,
  contratoTestemunhaNome: "Fernando Melini",
  contratoTestemunhaCpf: "078.988.489-50",
};

// eslint-disable-next-line react-refresh/only-export-components
export function computeTier(avgMonthly: number, s: Settings): Tier {
  if (avgMonthly >= s.tierAThreshold) return "A";
  if (avgMonthly >= s.tierBThreshold) return "B";
  return "C";
}

function freqOfTier(tier: Tier, active: boolean): number {
  if (!active) return 0;
  if (tier === "A") return 2;
  if (tier === "B") return 1;
  return 0.5;
}

/** grupo derivado da frequência da planilha (a base não traz volume em toneladas) */
function tierFromSegment(segment: string): Tier {
  if (segment.includes("/Carregamento na hora")) return "B";
  if (segment.includes("/Esporádico")) return "C";
  if (segment === "Porta a Porta") return "C";
  return "A";
}

// eslint-disable-next-line react-refresh/only-export-components
export function seedClients(): Client[] {
  return clientsPLN.map((c, i) => {
    const tier = tierFromSegment(c.segment);
    return {
      id: `cli-${i}`,
      name: c.name,
      segment: c.segment,
      segmentoComercial: c.segmentoComercial || null,
      address: c.address,
      city: c.city,
      state: c.state,
      active: c.active,
      total2025: 0,
      total2026: 0,
      avgMonthly: 0,
      tier,
      freqMonth: freqOfTier(tier, c.active),
      isProspecao: false,
      lat: null,
      lng: null,
      geocodeStatus: "pendente",
    };
  });
}

function alertFromRow(r: Record<string, any>): ClientAlert {
  return {
    id: r.id,
    clientId: r.client_id,
    motivo: r.motivo ?? "",
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    photoUrl: r.photo_url ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function activityFromRow(r: Record<string, any>): RouteActivity {
  return {
    id: r.id,
    weekStart: (r.week_start ?? "").slice(0, 10),
    day: Number(r.day ?? 1),
    titulo: r.titulo ?? "",
    obs: r.obs ?? null,
    durationMin: Number(r.duration_min ?? 0),
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function volumeFromRow(r: Record<string, any>): MonthlyVolume {
  return {
    id: r.id,
    clientId: r.client_id ?? null,
    label: r.label ?? null,
    month: (r.month ?? "").slice(0, 10),
    volumeM3: Number(r.volume_m3 ?? 0),
    toneladas: r.toneladas != null ? Number(r.toneladas) : null,
  };
}

/** consulta um endereço no serviço de geocodificação (OpenStreetMap/Nominatim) */
async function geocodificarEndereco(endereco: string): Promise<{ lat: number; lng: number } | null> {
  if (endereco.replace(/\s|,|-/g, "").length <= 6) return null;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(endereco)}`,
      { headers: { "Accept-Language": "pt-BR" } },
    );
    const data = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (!data || !data[0]) return null;
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch {
    return null;
  }
}

function paymentFromRow(r: Record<string, any>): ClientPayment {
  return {
    id: r.id,
    clientId: r.client_id ?? null,
    label: r.label ?? null,
    valor: r.valor_a_pagar ?? "",
    maquina: r.a_pagar_maquina ?? null,
    servico: r.tipo_servico ?? null,
    modalidade: r.modalidade ?? null,
    base: (r.base_calculo as ClientPayment["base"]) ?? null,
    valorUnitario: r.valor_unitario != null ? Number(r.valor_unitario) : null,
    direcao: (r.direcao as ClientPayment["direcao"]) ?? "pagar",
    condicao: (r.condicao as ClientPayment["condicao"]) ?? null,
    quantidadeAntecipada:
      r.quantidade_antecipada != null ? Number(r.quantidade_antecipada) : null,
    boletoEmissao: r.boleto_emissao ? String(r.boleto_emissao).slice(0, 10) : null,
  };
}

function atividadeFromRow(r: Record<string, any>): Atividade {
  return {
    id: String(r.id),
    clientId: r.cliente_id ?? null,
    clienteNome: String(r.cliente_nome ?? ""),
    responsavel: String(r.responsavel ?? ""),
    segmentoComercial: String(r.segmento_comercial ?? ""),
    cidade: String(r.cidade ?? ""),
    abertura: String(r.abertura ?? "").slice(0, 10),
    prazoFinal: String(r.prazo_final ?? "").slice(0, 10),
    acao: String(r.acao ?? ""),
    atualizacaoComercial: String(r.atualizacao_comercial ?? ""),
    atualizacaoEm: r.atualizacao_em ? String(r.atualizacao_em) : null,
    atualizacaoAutor: r.atualizacao_autor ?? null,
    status: (r.status as AtividadeStatus) ?? "aberta",
    criadoPor: r.criado_por ?? null,
    finalizadoEm: r.finalizado_em ? String(r.finalizado_em) : null,
    aprovadoPor: r.aprovado_por ?? null,
    recusadoEm: r.recusado_em ? String(r.recusado_em) : null,
    motivoRecusa: r.motivo_recusa ?? null,
    recusadoPor: r.recusado_por ?? null,
    createdAt: String(r.created_at ?? ""),
    updatedAt: String(r.updated_at ?? ""),
  };
}

function cadenceFromRow(r: Record<string, any>): ClientCadence {
  return {
    clientId: r.client_id ?? null,
    nomePlanilha: r.nome_planilha ?? null,
    mediaDias: r.media_dias != null ? Number(r.media_dias) : null,
    coletas: Number(r.coletas ?? 0),
    ultimaColeta: r.ultima_coleta ? String(r.ultima_coleta).slice(0, 10) : null,
    datas: Array.isArray(r.datas) ? r.datas.map((d: unknown) => String(d).slice(0, 10)) : [],
  };
}

/** liberação temporária de um usuário (tabela user_permissoes) */
function permissaoFromRow(r: Record<string, any>): PermissaoUsuario {
  return {
    userId: String(r.user_id),
    editarClientes: r.editar_clientes ?? false,
    gerirRota: r.gerir_rota ?? false,
    atualizarPlanilha: r.atualizar_planilha ?? false,
    atualizadoEm: r.atualizado_em ?? null,
  };
}

function internalProspectFromRow(r: Record<string, any>): InternalProspect {
  return {
    nome: r.nome ?? "",
    cidade: r.cidade ?? "",
    endereco: r.endereco ?? "",
    contato: r.contato ?? "",
    telefone: r.telefone ?? "",
    segmentoComercial: r.segmento_comercial ?? "",
    segmentoLogistico: r.segmento_logistico ?? "",
    observacoes: r.observacoes ?? "",
    visitaAgendada: r.visita_agendada ? String(r.visita_agendada).slice(0, 10) : null,
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function clientNoteFromRow(r: Record<string, any>): ClientNote {
  return {
    id: r.id,
    clientId: r.client_id,
    texto: r.texto ?? "",
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function clientProspectNoteFromRow(r: Record<string, any>): ClientProspectNote {
  return {
    id: r.id,
    clientId: r.client_id,
    texto: r.texto ?? "",
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function internalProspectNoteFromRow(r: Record<string, any>): InternalProspectNote {
  return {
    id: r.id,
    prospectId: r.prospect_id,
    texto: r.texto ?? "",
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

function cacambasTipo(valor: unknown): CacambasTipo {
  const v = (valor ?? {}) as Record<string, any>;
  const segmentos = Array.isArray(v.segmentos)
    ? v.segmentos.map((s: any) => ({ nome: String(s?.nome ?? ""), qtd: Number(s?.qtd ?? 0) }))
    : [];
  return {
    total: Number(v.total ?? 0),
    clientes: Number(v.clientes ?? 0),
    estoques: Number(v.estoques ?? 0),
    manutencao: Number(v.manutencao ?? 0),
    caminhoes: Number(v.caminhoes ?? 0),
    segmentos,
  };
}

function cacambasFromRow(r: Record<string, any>): CacambasMes {
  return {
    mes: String(r.mes ?? "").slice(0, 10),
    rollon: cacambasTipo(r.rollon),
    poli: cacambasTipo(r.poli),
  };
}

function filaFromRow(r: Record<string, any>): FilaCliente {
  return {
    id: String(r.id),
    mes: String(r.mes ?? "").slice(0, 10),
    tipo: r.tipo === "poli" ? "poli" : "rollon",
    cliente: String(r.cliente ?? ""),
    cidade: String(r.cidade ?? ""),
    volume: Number(r.volume ?? 0),
    posicao: Number(r.posicao ?? 0),
  };
}

function faturamentoFromRow(r: Record<string, any>): FaturamentoCliente {
  return {
    id: String(r.id),
    mes: String(r.mes ?? "").slice(0, 10),
    cliente: String(r.cliente ?? ""),
    valor: Number(r.valor ?? 0),
    posicao: Number(r.posicao ?? 0),
  };
}

function metaMesFromRow(r: Record<string, any>): MetaMes {
  return {
    mes: String(r.mes ?? "").slice(0, 10),
    rollon: Number(r.meta_dia_rollon ?? 0),
    poli: Number(r.meta_dia_poli ?? 0),
    pap: Number(r.meta_dia_pap ?? 0),
    terceiro: Number(r.meta_dia_terceiro ?? 0),
  };
}

function emptyState(): AppState {
  return {
    version: 1,
    sessionRole: "vendedor",
    clients: [],
    settings: { ...defaultSettings },
    routes: [],
    routeVisits: [],
    visits: [],
    alerts: [],
    activities: [],
    volumes: [],
    payments: [],
    metas: [],
    cacambas: [],
    fila: [],
    faturamento: [],
    cadence: [],
    segmentHistory: [],
    segmentoExcecoes: [],
    internalProspects: [],
    internalProspectNotes: [],
    clientProspectNotes: [],
    clientNotes: [],
  };
}

function loadLocalCache(): AppState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppState;
      if (parsed && Array.isArray(parsed.clients))
        return {
          ...parsed,
          alerts: parsed.alerts ?? [],
          activities: parsed.activities ?? [],
          volumes: parsed.volumes ?? [],
          metas: parsed.metas ?? [],
          cacambas: parsed.cacambas ?? [],
          fila: parsed.fila ?? [],
          faturamento: parsed.faturamento ?? [],
          payments: parsed.payments ?? [],
          cadence: parsed.cadence ?? [],
          segmentHistory: parsed.segmentHistory ?? [],
          internalProspects: parsed.internalProspects ?? [],
          internalProspectNotes: parsed.internalProspectNotes ?? [],
          clientProspectNotes: parsed.clientProspectNotes ?? [],
          clientNotes: parsed.clientNotes ?? [],
        };
    }
  } catch {
    // ignora cache inválido
  }
  return null;
}

function persistLocal(state: AppState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    console.warn("localStorage cheio — cache local não atualizado");
  }
}

/** envia as linhas em lotes (o banco limita o tamanho de cada requisição) */
async function enviarEmLotes<T>(
  linhas: T[],
  enviar: (parte: T[]) => PromiseLike<{ error: { message: string } | null }>,
): Promise<string | null> {
  for (let i = 0; i < linhas.length; i += 300) {
    const { error } = await enviar(linhas.slice(i, i + 300));
    if (error) return error.message;
  }
  return null;
}

/* ---------- mapeamento de linhas do banco ---------- */

function clientFromRow(r: Record<string, any>): Client {
  return {
    id: r.id,
    name: r.name,
    segment: r.segment ?? "",
    segmentoComercial: r.segmento_comercial ?? null,
    address: r.address ?? "",
    city: r.city ?? "",
    state: r.state ?? "SP",
    active: r.active ?? true,
    total2025: Number(r.total_2025 ?? 0),
    total2026: Number(r.total_2026 ?? 0),
    avgMonthly: Number(r.avg_monthly ?? 0),
    tier: (r.tier ?? "D") as Tier,
    freqMonth: Number(r.freq_month ?? 0.5),
    lastCollectAt: r.last_collect_at ?? null,
    lastVisitAt: r.last_visit_at ?? null,
    isProspecao: r.is_prospecao ?? false,
    excluirNovos: r.excluir_novos ?? false,
    visitaAgendada: r.visita_agendada ? String(r.visita_agendada).slice(0, 10) : null,
    contato: r.contato ?? null,
    responsavel: r.responsavel ?? null,
    prospeccaoStatus: r.prospeccao_status ?? null,
    prospeccaoJustificativa: r.prospeccao_justificativa ?? null,
    lat: r.lat,
    geoAproximado: r.geo_aproximado ?? false,
    lng: r.lng,
    geocodeStatus: r.geocode_status ?? "pendente",
    obs: r.obs ?? undefined,
    cnpj: r.cnpj ?? null,
    bairro: r.bairro ?? null,
    email: r.email ?? null,
    telefone: r.telefone ?? null,
    representante: r.representante ?? null,
    baseAtendimento: r.base_atendimento ?? null,
    inscricaoEstadual: r.inscricao_estadual ?? null,
    contratoNumero: r.contrato_numero ?? null,
    equipamento: r.equipamento ?? null,
    equipamentosQtd: r.equipamentos_qtd != null ? Number(r.equipamentos_qtd) : null,
    cacambasQtd:
      ["poli", "rollon"].includes(String(r.segment ?? "").trim().toLowerCase()) &&
      !(Number(r.cacambas_qtd) > 0)
        ? 1
        : r.cacambas_qtd != null
          ? Number(r.cacambas_qtd)
          : 0,
    trocasMinimas: r.trocas_minimas != null ? Number(r.trocas_minimas) : null,
    valorTroca: r.valor_troca ?? null,
    diaPagamento: r.dia_pagamento != null ? Number(r.dia_pagamento) : null,
    formaPagamento: r.forma_pagamento ?? null,
    localColeta: r.local_coleta ?? null,
  };
}

/** nome que vai para o cadastro a partir do nome usado na planilha de coletas */
function nomeDoCadastro(nomePlanilha: string): string {
  const limpo = String(nomePlanilha ?? "")
    .replace(/\s*-\s*(PLN|PNL)\s*$/i, "")
    .replace(/[\s\-/]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return limpo || String(nomePlanilha ?? "").trim();
}

/**
 * Nome que aparece na planilha sem cliente vinculado entra na carteira na hora,
 * sem segmento: assim o volume já aparece na lista de clientes e nos números de
 * acompanhamento. O coordenador só informa o segmento depois, e os relatórios
 * passam a distribuir esse cliente no grupo correto.
 */
async function criarClientesDaPlanilha(nomes: string[]): Promise<Client[]> {
  const unicos = [...new Set(nomes.map(nomeDoCadastro).filter(Boolean))];
  if (unicos.length === 0) return [];
  const novos: Client[] = unicos.map((nome, i) => ({
    id: `cli-${Date.now()}-${i}${Math.random().toString(36).slice(2, 5)}`,
    name: nome,
    segment: "",
    segmentoComercial: null,
    address: "",
    city: "",
    state: "SP",
    active: true,
    total2025: 0,
    total2026: 0,
    avgMonthly: 0,
    tier: "D",
    // fora da rota até o coordenador informar segmento e cadência
    freqMonth: 0,
    isProspecao: false,
    lat: null,
    lng: null,
    geocodeStatus: "pendente",
    lastCollectAt: null,
    lastVisitAt: null,
  }));
  const { error } = await supabase.from("clients").insert(novos.map((c) => clientToRow(c)));
  if (error) {
    console.warn("cadastrar clientes que vieram da planilha:", error.message);
    return [];
  }
  return novos;
}

function clientToRow(c: Client): Record<string, any> {
  return {
    id: c.id,
    name: c.name,
    segment: c.segment,
    segmento_comercial: c.segmentoComercial ?? null,
    address: c.address,
    city: c.city,
    state: c.state,
    active: c.active,
    total_2025: c.total2025,
    total_2026: c.total2026,
    avg_monthly: c.avgMonthly,
    tier: c.tier,
    freq_month: c.freqMonth,
    last_collect_at: c.lastCollectAt ?? null,
    last_visit_at: c.lastVisitAt ?? null,
    is_prospecao: c.isProspecao ?? false,
    excluir_novos: c.excluirNovos ?? false,
    visita_agendada: c.visitaAgendada ?? null,
    contato: c.contato ?? null,
    responsavel: c.responsavel ?? null,
    prospeccao_status: c.prospeccaoStatus ?? null,
    prospeccao_justificativa: c.prospeccaoJustificativa ?? null,
    lat: c.lat,
    geo_aproximado: c.geoAproximado ?? false,
    lng: c.lng,
    geocode_status: c.geocodeStatus,
    obs: c.obs ?? null,
    cnpj: c.cnpj ?? null,
    bairro: c.bairro ?? null,
    email: c.email ?? null,
    telefone: c.telefone ?? null,
    representante: c.representante ?? null,
    base_atendimento: c.baseAtendimento ?? null,
    inscricao_estadual: c.inscricaoEstadual ?? null,
    contrato_numero: c.contratoNumero ?? null,
    equipamento: c.equipamento ?? null,
    equipamentos_qtd: c.equipamentosQtd ?? null,
    cacambas_qtd: c.cacambasQtd ?? 0,
    trocas_minimas: c.trocasMinimas ?? null,
    valor_troca: c.valorTroca ?? null,
    dia_pagamento: c.diaPagamento ?? null,
    forma_pagamento: c.formaPagamento ?? null,
    local_coleta: c.localColeta ?? null,
    updated_at: new Date().toISOString(),
  };
}

/** converte SÓ os campos alterados de um cliente para as colunas do banco (para UPDATE parcial) */
function clientPatchToRow(patch: Partial<Client>): Record<string, any> {
  const row: Record<string, any> = {};
  const map: Record<string, string> = {
    name: "name",
    segment: "segment",
    segmentoComercial: "segmento_comercial",
    address: "address",
    city: "city",
    state: "state",
    active: "active",
    total2025: "total_2025",
    total2026: "total_2026",
    avgMonthly: "avg_monthly",
    tier: "tier",
    freqMonth: "freq_month",
    lastCollectAt: "last_collect_at",
    lastVisitAt: "last_visit_at",
    isProspecao: "is_prospecao",
    excluirNovos: "excluir_novos",
    visitaAgendada: "visita_agendada",
    contato: "contato",
    responsavel: "responsavel",
    prospeccaoStatus: "prospeccao_status",
    prospeccaoJustificativa: "prospeccao_justificativa",
    lat: "lat",
    lng: "lng",
    geoAproximado: "geo_aproximado",
    geocodeStatus: "geocode_status",
    obs: "obs",
    cnpj: "cnpj",
    inscricaoEstadual: "inscricao_estadual",
    contratoNumero: "contrato_numero",
    equipamento: "equipamento",
    equipamentosQtd: "equipamentos_qtd",
    cacambasQtd: "cacambas_qtd",
    trocasMinimas: "trocas_minimas",
    valorTroca: "valor_troca",
    diaPagamento: "dia_pagamento",
    formaPagamento: "forma_pagamento",
    localColeta: "local_coleta",
  };
  for (const [key, column] of Object.entries(map)) {
    if (key in patch) row[column] = (patch as Record<string, unknown>)[key] ?? null;
  }
  row.updated_at = new Date().toISOString();
  return row;
}

function settingsFromRow(r: Record<string, any>): Settings {
  return {
    homeLat: Number(r.home_lat ?? defaultSettings.homeLat),
    homeLng: Number(r.home_lng ?? defaultSettings.homeLng),
    workStart: r.work_start ?? "07:00",
    workEnd: r.work_end ?? "17:00",
    visitTimeMin: Number(r.visit_time_min ?? 30),
    travelSpeedKmh: Number(r.travel_speed_kmh ?? 75),
    workingDays: Array.isArray(r.working_days)
      ? (r.working_days as number[]).filter((d) => d !== 6) // sábado fora da rota
      : [1, 2, 3, 4, 5],
    tierAThreshold: Number(r.tier_a_threshold ?? 100),
    tierBThreshold: Number(r.tier_b_threshold ?? 20),
    visitRadiusM: Number(r.visit_radius_m ?? 300),
    planilhaVersao: r.planilha_versao ?? null,
    unidadeNome: (r.unidade_nome ?? "").trim() || "Multiplus Paulínia",
    metaDiaRollon: r.meta_dia_rollon != null ? Number(r.meta_dia_rollon) : 260,
    metaDiaPoli: r.meta_dia_poli != null ? Number(r.meta_dia_poli) : 60,
    metaDiaTerceiro: r.meta_dia_terceiro != null ? Number(r.meta_dia_terceiro) : 8.5,
    metaDiaPap: r.meta_dia_pap != null ? Number(r.meta_dia_pap) : 10,
    metaMes: r.meta_mes != null ? Number(r.meta_mes) : 6000,
    empresaRazao: r.empresa_razao ?? null,
    empresaCnpj: r.empresa_cnpj ?? null,
    empresaIe: r.empresa_ie ?? null,
    empresaEndereco: r.empresa_endereco ?? null,
    empresaCidade: r.empresa_cidade ?? null,
    empresaUf: r.empresa_uf ?? null,
    empresaCep: r.empresa_cep ?? null,
    contratoForo: r.contrato_foro ?? null,
    contratoPrazoMeses: r.contrato_prazo_meses != null ? Number(r.contrato_prazo_meses) : null,
    contratoValorViagem: r.contrato_valor_viagem != null ? Number(r.contrato_valor_viagem) : null,
    contratoValorEquipamento:
      r.contrato_valor_equipamento != null ? Number(r.contrato_valor_equipamento) : null,
    contratoTestemunhaNome: r.contrato_testemunha_nome ?? null,
    contratoTestemunhaCpf: r.contrato_testemunha_cpf ?? null,
  };
}

function settingsToRow(s: Settings): Record<string, any> {
  return {
    id: 1,
    home_lat: s.homeLat,
    home_lng: s.homeLng,
    work_start: s.workStart,
    work_end: s.workEnd,
    visit_time_min: s.visitTimeMin,
    travel_speed_kmh: s.travelSpeedKmh,
    working_days: s.workingDays,
    tier_a_threshold: s.tierAThreshold,
    tier_b_threshold: s.tierBThreshold,
    visit_radius_m: s.visitRadiusM,
    planilha_versao: s.planilhaVersao ?? null,
    unidade_nome: s.unidadeNome ?? null,
    meta_dia_rollon: s.metaDiaRollon ?? null,
    meta_dia_poli: s.metaDiaPoli ?? null,
    meta_dia_terceiro: s.metaDiaTerceiro ?? null,
    meta_dia_pap: s.metaDiaPap ?? null,
    meta_mes: s.metaMes ?? null,
    empresa_razao: s.empresaRazao ?? null,
    empresa_cnpj: s.empresaCnpj ?? null,
    empresa_ie: s.empresaIe ?? null,
    empresa_endereco: s.empresaEndereco ?? null,
    empresa_cidade: s.empresaCidade ?? null,
    empresa_uf: s.empresaUf ?? null,
    empresa_cep: s.empresaCep ?? null,
    contrato_foro: s.contratoForo ?? null,
    contrato_prazo_meses: s.contratoPrazoMeses ?? null,
    contrato_valor_viagem: s.contratoValorViagem ?? null,
    contrato_valor_equipamento: s.contratoValorEquipamento ?? null,
    contrato_testemunha_nome: s.contratoTestemunhaNome ?? null,
    contrato_testemunha_cpf: s.contratoTestemunhaCpf ?? null,
    updated_at: new Date().toISOString(),
  };
}

function routeFromRow(r: Record<string, any>): WeeklyRoute {
  return {
    id: r.id,
    weekStart: String(r.week_start).slice(0, 10),
    status: (r.status ?? "rascunho") as WeeklyRoute["status"],
    generatedAt: r.generated_at ?? r.created_at ?? new Date().toISOString(),
    notes: r.notes ?? undefined,
  };
}

function routeToRow(route: WeeklyRoute): Record<string, any> {
  return {
    id: route.id,
    week_start: route.weekStart,
    status: route.status,
    generated_at: route.generatedAt,
    notes: route.notes ?? null,
  };
}

function rvFromRow(r: Record<string, any>): RouteVisit {
  return {
    id: r.id,
    routeId: r.route_id,
    clientId: r.client_id,
    day: r.day ?? 1,
    position: r.position ?? 0,
    estTravelMin: Number(r.est_travel_min ?? 0),
    estVisitMin: Number(r.est_visit_min ?? 30),
    status: (r.status ?? "pendente") as RouteVisit["status"],
  };
}

function rvToRow(rv: RouteVisit): Record<string, any> {
  return {
    id: rv.id,
    route_id: rv.routeId,
    client_id: rv.clientId,
    day: rv.day,
    position: rv.position,
    est_travel_min: rv.estTravelMin,
    est_visit_min: rv.estVisitMin,
    status: rv.status,
  };
}

function visitFromRow(r: Record<string, any>): Visit {
  return {
    id: r.id,
    routeVisitId: r.route_visit_id ?? null,
    clientId: r.client_id,
    visitedAt: r.visited_at ?? r.created_at ?? new Date().toISOString(),
    status: (r.status ?? "realizada") as Visit["status"],
    resultComments: r.result_comments ?? "",
    nextActions: r.next_actions ?? "",
    gpsLat: r.gps_lat,
    gpsLng: r.gps_lng,
    gpsAccuracyM: r.gps_accuracy_m,
    distanceFromClientM: r.distance_from_client_m != null ? Number(r.distance_from_client_m) : null,
    withinRadius: r.within_radius ?? true,
    photoData: r.photo_url ?? undefined,
    photoUrl: r.photo_url ?? null,
    photos: Array.isArray(r.photos) ? (r.photos as string[]) : r.photo_url ? [r.photo_url] : [],
    alerta: r.alerta ?? false,
    alertaMotivo: r.alerta_motivo ?? "",
    tipoContato: r.tipo_contato === "telefone" ? "telefone" : null,
    createdBy: r.created_by ?? undefined,
  };
}

function visitToRow(v: Visit): Record<string, any> {
  return {
    id: v.id,
    route_visit_id: v.routeVisitId,
    client_id: v.clientId,
    visited_at: v.visitedAt,
    status: v.status,
    result_comments: v.resultComments,
    next_actions: v.nextActions,
    gps_lat: v.gpsLat,
    gps_lng: v.gpsLng,
    gps_accuracy_m: v.gpsAccuracyM,
    distance_from_client_m: v.distanceFromClientM,
    within_radius: v.withinRadius,
    photo_url: (v.photos && v.photos.length > 0 ? v.photos[0] : v.photoUrl) ?? null,
    photos: v.photos ?? null,
    alerta: v.alerta ?? false,
    alerta_motivo: v.alertaMotivo ?? null,
    tipo_contato: v.tipoContato ?? null,
  };
}

/** registra a data da última visita realizada no cliente (só avança, nunca retrocede) */
function applyLastVisitDate(c: Client, localDate: string | null): Client {
  if (!localDate) return c;
  if (c.lastVisitAt && c.lastVisitAt >= localDate) return c;
  return { ...c, lastVisitAt: localDate };
}

/* ---------- contexto ---------- */

interface AuthUser {
  id: string;
  email: string;
  fullName: string;
}

interface DataContextValue {
  state: AppState;
  user: AuthUser | null;
  role: Role | null;
  authLoading: boolean;
  cloudReady: boolean;
  signIn: (email: string, pw: string) => Promise<string | null>;
  signUp: (email: string, pw: string, name: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  resetData: () => void;
  exportData: () => string;
  importData: (json: string) => string | null;
  geocodeAll: (onProgress: (done: number, total: number, current: string) => void) => Promise<{ ok: number; failed: number }>;
  updateClient: (id: string, patch: Partial<Client>) => Promise<boolean>;
  createClient: (c: Client) => void;
  deleteClient: (id: string) => void;
  loadClientColetas: (
    clientId: string,
  ) => Promise<
    Array<{ date: string; note: string; volume: number | null; toneladas: number | null; trocas: number }>
  >;
  /** peso (t) informado em cada condição de pagamento, por mês */
  loadPaymentWeights: (
    clientId: string,
  ) => Promise<Array<{ paymentId: string; month: string; toneladas: number }>>;
  /** grava (ou remove, com null) o peso do mês usado no cálculo do pagamento */
  savePaymentWeight: (args: {
    paymentId: string;
    clientId: string;
    month: string;
    toneladas: number | null;
  }) => Promise<string | null>;
  /** quantidades coletadas de cada cliente em um mês (m³, toneladas e cargas) */
  carregarQuantidadesDoMes: (mes: string) => Promise<
    Array<{ clientId: string; volumeM3: number; toneladas: number; cargas: number }>
  >;
  /** cada carga (coleta) do mês, por cliente e por dia — detalhamento do pagamento */
  carregarColetasDetalheDoMes: (mes: string) => Promise<
    Array<{
      clientId: string;
      date: string;
      volumeM3: number;
      toneladas: number;
      cargas: number;
      note: string;
    }>
  >;
  /** peso informado nas condições de pagamento em um mês */
  carregarPesosDoMes: (
    mes: string,
  ) => Promise<Array<{ paymentId: string; clientId: string; toneladas: number }>>;
  /** atividades comerciais (gestão de atividades) */
  carregarAtividades: () => Promise<Atividade[]>;
  criarAtividade: (dados: Omit<Atividade, "id" | "createdAt" | "updatedAt">) => Promise<string | null>;
  atualizarAtividade: (
    id: string,
    patch: Partial<Omit<Atividade, "id" | "createdAt" | "updatedAt">>,
  ) => Promise<string | null>;
  /** atualização comercial escrita pelo vendedor (reinicia a contagem de dias) */
  atualizarComercial: (id: string, texto: string) => Promise<string | null>;
  /** vendedor marca a atividade como realizada (vai para aprovação do gestor) */
  marcarAtividadeRealizada: (id: string) => Promise<string | null>;
  /** gestor/coordenador aprova e finaliza a atividade */
  aprovarAtividade: (id: string) => Promise<string | null>;
  /** gestor/coordenador devolve a atividade ao vendedor com o motivo escrito */
  recusarAtividade: (id: string, motivo: string) => Promise<string | null>;
  /** comentários do gestor lançados na atividade */
  carregarComentariosAtividade: (atividadeId: string) => Promise<AtividadeComentario[]>;
  adicionarComentarioAtividade: (
    atividadeId: string,
    texto: string,
    tipo?: "comentario" | "recusa",
  ) => Promise<string | null>;
  excluirAtividade: (id: string) => Promise<string | null>;
  /** relê a planilha de coletas publicada no app (volumes, cadência e histórico) */
  recarregarPlanilha: () => Promise<void>;
  /** envia uma planilha de atualização semanal e reaplica os números */
  enviarAtualizacaoPlanilha: (lancamentos: LancamentoPlanilha[]) => Promise<string | null>;
  /** o usuário logado pode enviar a planilha de atualização dos números */
  podeAtualizarPlanilha: boolean;
  /** liberações temporárias concedidas pelo coordenador (o vendedor vê só a dele) */
  permissoes: PermissaoUsuario[];
  /** o usuário logado pode editar/cadastrar clientes (papel ou liberação temporária) */
  podeEditarClientes: boolean;
  /** o usuário logado pode gerar/editar/publicar a rota da semana */
  podeGerirRota: boolean;
  setPermissao: (
    userId: string,
    patch: { editarClientes?: boolean; gerirRota?: boolean; atualizarPlanilha?: boolean },
  ) => Promise<string | null>;
  listProfiles: () => Promise<Array<{ id: string; fullName: string; role: Role }>>;
  setUserRole: (id: string, role: Role) => Promise<string | null>;
  recomputeTiers: () => void;
  updateSettings: (patch: Partial<Settings>) => void;
  /** grava as metas diárias de um mês (só daquele mês). Devolve o erro, quando houver. */
  salvarMetaMes: (meta: MetaMes) => Promise<string | null>;
  /** grava a distribuição de caçambas do mês (preenchida à mão) */
  salvarCacambas: (registro: CacambasMes) => Promise<string | null>;
  /** substitui o faturamento do mês */
  salvarFaturamento: (
    mes: string,
    linhas: { cliente: string; valor: number }[],
  ) => Promise<string | null>;
  /** substitui a fila de espera de caçambas do mês */
  salvarFila: (
    mes: string,
    tipo: "rollon" | "poli",
    linhas: { cliente: string; cidade: string; volume: number }[],
  ) => Promise<string | null>;
  generateRoute: (weekStart: string) => RoutePlanResult;
  createEmptyWeekRoute: (weekStart: string) => RoutePlanResult;
  updateWeekRoute: (weekStart: string) => RoutePlanResult | null;
  saveRoutePlan: (route: WeeklyRoute, routeVisits: RouteVisit[]) => void;
  updateRouteVisit: (id: string, patch: Partial<RouteVisit>) => void;
  moveRouteVisit: (id: string, day: number, position: number) => void;
  removeRouteVisit: (id: string) => void;
  addRouteVisit: (route: WeeklyRoute, clientId: string, day: number) => void;
  deleteRoute: (routeId: string) => void;
  publishRoute: (routeId: string) => void;
  addVisit: (visit: Visit, opts?: { uploadPhoto?: boolean }) => void;
  registerProspectVisit: (args: ProspectVisitInput) => void;
  setProspeccaoStatus: (clientId: string, status: "fechado" | "proposta_recusada", justificativa?: string) => void;
  updateVisit: (id: string, patch: Partial<Visit>) => void;
  deleteVisit: (id: string) => void;
  markRouteVisitStatus: (routeVisitId: string, status: RouteVisit["status"], reason?: string) => void;
  addAlert: (clientId: string, motivo: string, photoData?: string) => void;
  deleteAlert: (id: string) => void;
  addActivity: (
    weekStart: string,
    day: number,
    titulo: string,
    obs: string,
    durationMin: number,
  ) => void;
  deleteActivity: (id: string) => void;
  saveClientPayment: (payment: ClientPayment) => Promise<string | null>;
  deleteClientPayment: (id: string) => Promise<string | null>;
  addInternalProspect: (
    dados: Omit<InternalProspect, "id" | "createdAt" | "createdBy" | "createdByName">,
  ) => void;
  deleteInternalProspect: (id: string) => void;
  addInternalProspectNote: (prospectId: string, texto: string) => void;
  deleteInternalProspectNote: (id: string) => void;
  scheduleInternalVisit: (id: string, data: string | null) => void;
  addClientProspectNote: (clientId: string, texto: string) => void;
  deleteClientProspectNote: (id: string) => void;
  /** registra uma observação na ficha do cliente (fica no histórico) */
  addClientNote: (clientId: string, texto: string) => void;
  deleteClientNote: (id: string) => void;
  storageUsageKb: number;
  lastSyncAt: string | null;
}

const DataContext = createContext<DataContextValue | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData deve ser usado dentro de DataProvider");
  return ctx;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [cloudReady, setCloudReady] = useState(false);
  const [state, setState] = useState<AppState>(emptyState);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  // liberações temporárias (tabela user_permissoes): o coordenador vê todas, o vendedor só a dele
  const [permissoes, setPermissoes] = useState<PermissaoUsuario[]>([]);
  const roleRef = useRef<Role | null>(null);
  const uidRef = useRef<string | null>(null);
  const handledUidRef = useRef<string | null>(null);
  const clientsRef = useRef<Client[]>([]);
  const settingsRef = useRef<Settings>(defaultSettings);
  const permissoesRef = useRef<PermissaoUsuario[]>([]);
  const signOutRequestedRef = useRef(false);
  const notifiedRef = useRef<string | null>(null);

  roleRef.current = role;
  uidRef.current = user?.id ?? null;
  clientsRef.current = state.clients;
  settingsRef.current = state.settings;
  permissoesRef.current = permissoes;

  const setAppState = useCallback((next: AppState | ((s: AppState) => AppState)) => {
    setState((prev) => {
      const merged = typeof next === "function" ? next(prev) : next;
      persistLocal(merged);
      return merged;
    });
  }, []);

  /** carrega o papel do usuário recém-criado/logado (trigger pode levar instantes) */
  const loadProfileRole = useCallback(async (uid: string): Promise<Role | null> => {
    for (let i = 0; i < 8; i++) {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", uid)
          .maybeSingle();
        if (!error && data) return (data.role as Role) ?? "vendedor";
        if (error) await new Promise((r) => setTimeout(r, 400));
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    return "vendedor";
  }, []);

  /**
   * Importa a planilha de coletas (PAULINIA.xlsx) para a nuvem: volume mensal por
   * cliente, cadência de trocas, histórico de coletas e a data da última troca.
   */
  const importarPlanilha = useCallback(
    async (
      clients: Client[],
      opts?: { versaoSalva?: string | null; semDados?: boolean; forcar?: boolean },
    ) => {
      if (!uidRef.current) return;
      if (roleRef.current !== "coordenador" && !checarAtualizarPlanilha()) return;
      const dadosLidos = await carregarPlanilha(clients);
      if (!dadosLidos) {
        toast.error("Não foi possível ler a planilha de coletas do app.");
        return;
      }
      let dados = dadosLidos;
      // a planilha já está na versão importada? então não há nada a fazer
      const precisa =
        !!opts?.forcar ||
        !!opts?.semDados ||
        (!!dados.versao && dados.versao !== (opts?.versaoSalva ?? null));
      if (!precisa) return;

      // nome que não tem cadastro entra na carteira sem segmento, para o volume já
      // contar nos acompanhamentos; depois o coordenador informa o segmento correto
      let clientesBase = clients;
      if (dados.semCadastro.length > 0 && roleRef.current === "coordenador") {
        const novos = await criarClientesDaPlanilha(dados.semCadastro);
        if (novos.length > 0) {
          clientesBase = [...clients, ...novos];
          const recalculado = await carregarPlanilha(clientesBase);
          if (recalculado) dados = recalculado;
          toast.info("Clientes novos incluídos na carteira", {
            description: `Sem segmento por enquanto: ${novos.map((c) => c.name).join(", ")}.`,
          });
        }
      }

      const erroVolumes = await enviarEmLotes(
        dados.volumes.map((v) => ({
          id: v.id,
          client_id: v.clientId,
          label: v.label,
          month: v.month,
          volume_m3: v.volumeM3,
          toneladas: v.toneladas ?? null,
        })),
        (parte) => supabase.from("client_monthly_volumes").upsert(parte, { onConflict: "id" }),
      );

      // cadência: cliente já vinculado é recalculado no banco a partir das coletas
      // (trigger). Aqui gravamos os nomes ainda sem cadastro e os que vão ser
      // vinculados agora, sem criar uma segunda linha para o mesmo cliente
      const { data: cadenciaGravada } = await supabase
        .from("client_cadence")
        .select("client_id")
        .not("client_id", "is", null);
      const clientesComCadencia = new Set(
        (cadenciaGravada ?? []).map((r) => String((r as Record<string, unknown>).client_id ?? "")),
      );

      const erroCadencia = erroVolumes
        ? null
        : await enviarEmLotes(
            dados.cadence
              .filter((c) => !c.clientId || !clientesComCadencia.has(c.clientId))
              .map((c) => ({
                client_id: c.clientId,
                nome_planilha: c.nomePlanilha ?? "",
                media_dias: c.mediaDias,
                coletas: c.coletas,
                ultima_coleta: c.ultimaColeta,
                datas: c.datas,
              })),
            (parte) => supabase.from("client_cadence").upsert(parte, { onConflict: "nome_planilha" }),
          );

      const erroColetas =
        erroVolumes || erroCadencia
          ? null
          : await enviarEmLotes(
              dados.coletas.map((c) => ({
                client_id: c.clientId,
                collect_date: c.collectDate,
                volume_m3: c.volume,
                toneladas: c.toneladas ?? null,
                trocas: c.trocas,
              })),
              (parte) =>
                supabase.from("coletas").upsert(parte, { onConflict: "client_id,collect_date" }),
            );

      const erro = erroVolumes ?? erroCadencia ?? erroColetas;
      if (erro) {
        console.error("importar planilha de coletas:", erro);
        toast.error("Não foi possível carregar a planilha de coletas", { description: erro });
        return;
      }

      // nome da planilha que agora tem cliente vinculado: tira a linha avulsa ("sem cadastro")
      const vinculados = [
        ...new Set(
          dados.cadence
            .filter((c) => c.clientId && c.nomePlanilha)
            .map((c) => c.nomePlanilha as string),
        ),
      ];
      if (vinculados.length > 0) {
        const { error: lErr } = await supabase
          .from("client_monthly_volumes")
          .delete()
          .is("client_id", null)
          .in("label", vinculados);
        if (lErr) console.warn("limpar linhas sem cadastro:", lErr.message);
      }

      // cadências de nomes que saíram da planilha (ex.: nome único trocado pelos endereços)
      const nomesAtuais = new Set(dados.cadence.map((c) => c.nomePlanilha ?? ""));
      const { data: cadastrosOrfaos, error: coErr } = await supabase
        .from("client_cadence")
        .select("id, nome_planilha")
        .is("client_id", null);
      if (coErr) console.warn("verificar cadências sem cadastro:", coErr.message);
      const idsOrfaos = (cadastrosOrfaos ?? [])
        .filter((r) => {
          const row = r as Record<string, unknown>;
          return !nomesAtuais.has(String(row.nome_planilha ?? ""));
        })
        .map((r) => String((r as Record<string, unknown>).id));
      if (idsOrfaos.length > 0) {
        const { error: delErr } = await supabase.from("client_cadence").delete().in("id", idsOrfaos);
        if (delErr) console.warn("limpar cadências antigas:", delErr.message);
      }

      // a data da última coleta aparece na lista de clientes ("Últ. troca")
      const comData = clientesBase.map((c) => {
        const data = dados.ultimaColeta[c.id];
        if (!data) return c;
        return c.lastCollectAt && c.lastCollectAt >= data ? c : { ...c, lastCollectAt: data };
      });
      const alterados = comData.filter((c, i) => c.lastCollectAt !== clientesBase[i].lastCollectAt);
      if (alterados.length > 0) {
        await enviarEmLotes(alterados, (parte) =>
          supabase.from("clients").upsert(parte.map((c) => clientToRow(c))),
        );
      }

      // cadência já recalculada no banco a partir das coletas (inclui a planilha
      // semanal e qualquer coleta lançada fora dela)
      const { data: cadenciaBanco } = await supabase
        .from("client_cadence")
        .select("*")
        .order("media_dias");
      const cadenciaAtualizada = cadenciaBanco
        ? cadenciaBanco.map((r) => cadenceFromRow(r as unknown as Record<string, unknown>))
        : dados.cadence;

      setAppState((prev) => ({
        ...prev,
        clients: comData,
        volumes: dados.volumes,
        cadence: cadenciaAtualizada,
        settings: { ...prev.settings, planilhaVersao: dados.versao ?? prev.settings.planilhaVersao },
      }));
      // registra a versão aplicada, para as próximas cargas não repetirem a importação
      if (dados.versao && roleRef.current === "coordenador") {
        const novoSettings: Settings = { ...settingsRef.current, planilhaVersao: dados.versao };
        settingsRef.current = novoSettings;
        const { error: sErr } = await supabase.from("settings").upsert(settingsToRow(novoSettings));
        if (sErr) console.warn("registrar versão da planilha:", sErr.message);
      }
      toast.success("Planilha de coletas carregada", {
        description: `${dados.totalColetas} coletas de ${dados.cadence.length} clientes${
          dados.periodo ? ` (${formatDateBR(dados.periodo[0])} a ${formatDateBR(dados.periodo[1])})` : ""
        }`,
      });
    },
    [setAppState],
  );

  /** reaproveita a importação da planilha a partir da tela de dados (coordenador) */
  const recarregarPlanilha = useCallback(
    () => importarPlanilha(clientsRef.current, { forcar: true }),
    [importarPlanilha],
  );

  /**
   * Recebe a planilha de atualização semanal (já lida e agrupada por cliente/dia),
   * grava os lançamentos na nuvem e reaplica os números (comparativo, cadência,
   * última troca e histórico).
   */
  const enviarAtualizacaoPlanilha = useCallback(
    async (lancamentos: LancamentoPlanilha[]) => {
      if (!uidRef.current) return "Faça login para enviar a planilha.";
      if (!checarAtualizarPlanilha()) return "Sem liberação para enviar a planilha de atualização.";
      if (lancamentos.length === 0) return "Nenhum lançamento válido encontrado no arquivo.";

      const erro = await enviarEmLotes(
        lancamentos.map((l) => ({
          nome_planilha: l.nome,
          collect_date: l.data,
          volume_m3: l.volume,
          trocas: l.trocas,
          enviado_por: uidRef.current,
          enviado_em: new Date().toISOString(),
        })),
        (parte) =>
          supabase
            .from("planilha_lancamentos")
            .upsert(parte, { onConflict: "nome_planilha,collect_date" }),
      );
      if (erro) {
        console.error("enviar planilha de atualização:", erro);
        toast.error("Não foi possível gravar a planilha", { description: erro });
        return erro;
      }

      await importarPlanilha(clientsRef.current, { forcar: true });
      return null;
    },
    [importarPlanilha],
  );

  const refreshAll = useCallback(async (uid: string, roleName: Role) => {
    const [
      clientsRes,
      settingsRes,
      routesRes,
      rvsRes,
      visitsRes,
      alertsRes,
      activitiesRes,
      volumesRes,
      paymentsRes,
      metasRes,
      cacambasRes,
      filaRes,
      faturamentoRes,
      cadenceRes,
      internalProspectsRes,
      internalProspectNotesRes,
      clientProspectNotesRes,
      clientNotesRes,
      segmentHistoryRes,
      segmentoExcecoesRes,
      permissoesRes,
    ] = await Promise.all([
      supabase.from("clients").select("*").order("name"),
      supabase.from("settings").select("*").eq("id", 1).maybeSingle(),
      supabase.from("weekly_routes").select("*").order("week_start", { ascending: false }),
      supabase.from("route_visits").select("*"),
      supabase.from("visits").select("*").order("visited_at", { ascending: false }).limit(500),
      supabase.from("client_alerts").select("*").order("created_at", { ascending: false }),
      supabase.from("route_activities").select("*").order("created_at"),
      supabase.from("client_monthly_volumes").select("*").order("month"),
      supabase.from("client_payments").select("*").order("created_at"),
      supabase.from("metas_mes").select("*").order("mes"),
      supabase.from("apresentacao_cacambas").select("*").order("mes"),
      supabase.from("apresentacao_fila").select("*").order("posicao"),
      supabase.from("apresentacao_faturamento").select("*").order("posicao"),
      supabase.from("client_cadence").select("*").order("media_dias"),
      supabase.from("internal_prospects").select("*").order("created_at", { ascending: false }),
      supabase.from("internal_prospect_notes").select("*").order("created_at"),
      supabase.from("client_prospect_notes").select("*").order("created_at"),
      supabase.from("client_notes").select("*").order("created_at", { ascending: false }),
      supabase.from("client_segment_history").select("client_id, segment, from_date, volume_antes"),
      supabase
        .from("coletas")
        .select("client_id, collect_date, volume_m3, toneladas, segmento")
        .not("segmento", "is", null),
      supabase.from("user_permissoes").select("*"),
    ]);

    const clients = (clientsRes.data ?? []).map((r) => clientFromRow(r as unknown as Record<string, any>));
    const settings = settingsRes.data
      ? settingsFromRow(settingsRes.data as unknown as Record<string, any>)
      : { ...defaultSettings };
    // remove o sábado dos dias de rota também no banco (apenas uma vez, quando ainda estiver salvo)
    if (roleName === "coordenador") {
      const rawDays = (settingsRes.data as Record<string, any> | null)?.working_days;
      if (Array.isArray(rawDays) && rawDays.includes(6)) {
        await supabase.from("settings").update({ working_days: settings.workingDays }).eq("id", 1);
      }
    }
    const routes = (routesRes.data ?? []).map((r) => routeFromRow(r as unknown as Record<string, any>));
    const routeVisits = (rvsRes.data ?? []).map((r) => rvFromRow(r as unknown as Record<string, any>));
    const visits = (visitsRes.data ?? []).map((r) => visitFromRow(r as unknown as Record<string, any>));
    const alerts = (alertsRes.data ?? []).map((r) => alertFromRow(r as unknown as Record<string, any>));
    const activities = (activitiesRes.data ?? []).map((r) =>
      activityFromRow(r as unknown as Record<string, any>),
    );
    const volumes = (volumesRes.data ?? []).map((r) =>
      volumeFromRow(r as unknown as Record<string, any>),
    );
    const payments = (paymentsRes.data ?? []).map((r) =>
      paymentFromRow(r as unknown as Record<string, any>),
    );
    if (metasRes.error) console.warn("metas por mês:", metasRes.error.message);
    const metas = (metasRes.data ?? []).map((r) => metaMesFromRow(r as unknown as Record<string, any>));
    if (cacambasRes.error) console.warn("caçambas da apresentação:", cacambasRes.error.message);
    const cacambas = (cacambasRes.data ?? []).map((r) => cacambasFromRow(r as unknown as Record<string, any>));
    if (filaRes.error) console.warn("fila de espera:", filaRes.error.message);
    const fila = (filaRes.data ?? []).map((r) => filaFromRow(r as unknown as Record<string, any>));
    if (faturamentoRes.error) console.warn("faturamento:", faturamentoRes.error.message);
    const faturamento = (faturamentoRes.data ?? []).map((r) =>
      faturamentoFromRow(r as unknown as Record<string, any>),
    );
    const cadence = (cadenceRes.data ?? []).map((r) =>
      cadenceFromRow(r as unknown as Record<string, any>),
    );
    const internalProspects = (internalProspectsRes.data ?? []).map((r) =>
      internalProspectFromRow(r as unknown as Record<string, any>),
    );
    const internalProspectNotes = (internalProspectNotesRes.data ?? []).map((r) =>
      internalProspectNoteFromRow(r as unknown as Record<string, any>),
    );
    const clientProspectNotes = (clientProspectNotesRes.data ?? []).map((r) =>
      clientProspectNoteFromRow(r as unknown as Record<string, any>),
    );
    const clientNotes = (clientNotesRes.data ?? []).map((r) =>
      clientNoteFromRow(r as unknown as Record<string, any>),
    );
    if (segmentHistoryRes.error) console.warn("histórico de segmento:", segmentHistoryRes.error.message);
    const segmentHistory: SegmentoHistorico[] = (segmentHistoryRes.data ?? []).map((r) => {
      const row = r as unknown as Record<string, any>;
      return {
        clientId: String(row.client_id ?? ""),
        segment: String(row.segment ?? ""),
        from: String(row.from_date ?? "").slice(0, 10),
        volumeAntes: row.volume_antes != null ? Number(row.volume_antes) : null,
      };
    });
    setPermissoes(
      (permissoesRes.data ?? []).map((r) => permissaoFromRow(r as unknown as Record<string, any>)),
    );

    if (segmentoExcecoesRes.error) {
      console.warn("exceções de segmento:", segmentoExcecoesRes.error.message);
    }
    const segmentoExcecoes: SegmentoExcecao[] = (segmentoExcecoesRes.data ?? [])
      .map((r) => {
        const row = r as unknown as Record<string, any>;
        return {
          clientId: String(row.client_id ?? ""),
          month: `${String(row.collect_date ?? "").slice(0, 7)}-01`,
          segment: String(row.segmento ?? ""),
          volumeM3: Number(row.volume_m3 ?? 0),
          toneladas: Number(row.toneladas ?? 0),
        };
      })
      .filter((e) => e.clientId && e.segment && e.month.slice(0, 7) !== "-01");

    setAppState((prev) => ({
      ...prev,
      sessionRole: roleName,
      clients: clients.length > 0 ? clients : prev.clients,
      settings,
      routes,
      routeVisits,
      visits: visits.length > 0 ? visits : prev.visits,
      alerts,
      activities,
      volumes,
      payments,
      metas,
      cacambas,
      fila,
      faturamento,
      cadence,
      segmentHistory,
      segmentoExcecoes,
      internalProspects,
      internalProspectNotes,
      clientProspectNotes,
      clientNotes,
    }));
    setCloudReady(true);
    setLastSyncAt(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));

    // mantém a planilha de coletas atualizada (comparativo, cadência, última troca e histórico)
    if (roleName === "coordenador") {
      void importarPlanilha(clients, {
        versaoSalva: settings.planilhaVersao ?? null,
        semDados: volumes.length === 0 && cadence.length === 0,
      });
    }

    // primeira execução do coordenador: sobe a carteira + configurações se o banco estiver vazio
    if (clients.length === 0 && roleName === "coordenador") {
      const seed = seedClients();
      const seedPayments = seedPaymentsPLN();
      const { error } = await supabase
        .from("clients")
        .upsert(seed.map((c) => clientToRow(c)));
      if (!error) {
        if (seedPayments.length > 0) {
          await supabase.from("client_payments").upsert(
            seedPayments.map((p) => ({
              id: p.id,
              client_id: p.clientId,
              label: p.label,
              valor_a_pagar: p.valor || null,
              a_pagar_maquina: p.maquina,
              tipo_servico: p.servico,
              modalidade: p.modalidade,
            })),
          );
        }
        await supabase.from("settings").upsert(settingsToRow(settings));
        setAppState((p) => ({
          ...p,
          clients: seed,
          payments: seedPayments,
          sessionRole: "coordenador",
        }));
      }
    }
  }, [setAppState, importarPlanilha]);

  // restaura o cache local (última base sincronizada neste navegador)
  useEffect(() => {
    const cached = loadLocalCache();
    if (cached && cached.clients.length > 0) setAppState(cached);
  }, [setAppState]);

  const onSignedIn = useCallback(
    async (uid: string, email: string, name: string) => {
      let roleName: Role | null = null;
      try {
        roleName = await loadProfileRole(uid);
      } catch {
        roleName = "vendedor";
      } finally {
        setRole(roleName ?? "vendedor");
        setUser({ id: uid, email, fullName: name });
        setAuthLoading(false);
        void refreshAll(uid, roleName ?? "vendedor");
      }
    },
    [loadProfileRole, refreshAll],
  );

  // sessão: registra listener antes de restaurar.
  // A renovação do token pode falhar por rede e disparar SIGNED_OUT; antes de
  // deslogar tentamos recuperar a sessão algumas vezes (senão o app "pula"
  // para a tela de login sem motivo).
  useEffect(() => {
    let disposed = false;
    let retries = 0;
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const applySession = (session: {
      user?: { id: string; email?: string | null; user_metadata?: { full_name?: string } } | null;
    } | null) => {
      if (session?.user) {
        if (handledUidRef.current === session.user.id) return;
        handledUidRef.current = session.user.id;
        const meta = session.user.user_metadata as { full_name?: string };
        void onSignedIn(
          session.user.id,
          session.user.email ?? "",
          meta?.full_name ?? session.user.email?.split("@")[0] ?? "",
        );
      }
    };

    const clearSession = () => {
      handledUidRef.current = null;
      signOutRequestedRef.current = false;
      setUser(null);
      setRole(null);
      setAuthLoading(false);
      setCloudReady(false);
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        retries = 0;
        applySession(session);
        return;
      }
      // sem sessão: se não foi um "sair" explícito, tenta recuperar (token
      // expirou e a renovação falhou por rede momentânea)
      if (event === "SIGNED_OUT" && !signOutRequestedRef.current && !disposed && retries < 3) {
        retries += 1;
        void (async () => {
          await delay(1200 * retries);
          if (disposed) return;
          try {
            const { data } = await supabase.auth.getSession();
            if (data.session?.user) {
              retries = 0;
              applySession(data.session);
              return;
            }
          } catch {
            // segue abaixo: sem sessão recuperável
          }
          if (retries >= 3) clearSession();
        })();
        return;
      }
      clearSession();
    });

    void supabase.auth.getSession().then(({ data }) => applySession(data.session)).catch(() => {
      if (!disposed) setAuthLoading(false);
    });
    return () => {
      disposed = true;
      sub.subscription.unsubscribe();
    };
  }, [onSignedIn]);

  const signIn = useCallback(
    async (email: string, pw: string): Promise<string | null> => {
      // a conexão pode oscilar: uma tentativa extra antes de avisar o usuário
      for (let tentativa = 1; tentativa <= 2; tentativa++) {
        try {
          const { error } = await supabase.auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password: pw,
          });
          if (!error) return null;
          if (!falhaDeRede(error.message) || tentativa === 2) {
            return falhaDeRede(error.message) ? MENSAGEM_SEM_CONEXAO : error.message;
          }
        } catch (err) {
          if (tentativa === 2) {
            console.error("entrar:", err);
            return MENSAGEM_SEM_CONEXAO;
          }
        }
        await new Promise((r) => setTimeout(r, 900));
      }
      return MENSAGEM_SEM_CONEXAO;
    },
    [],
  );

  const signUp = useCallback(
    async (email: string, pw: string, name: string): Promise<string | null> => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password: pw,
        options: {
          data: { full_name: name },
          emailRedirectTo: `${window.location.origin}/`,
        },
      });
      if (error) return falhaDeRede(error.message) ? MENSAGEM_SEM_CONEXAO : error.message;
      if (data.session?.user) {
        // sessão já veio (auto-confirm): garante que o perfil foi criado
        await new Promise((r) => setTimeout(r, 800));
        await loadProfileRole(data.session.user.id);
      }
      return null;
    },
    [loadProfileRole],
  );

  const signOut = useCallback(async () => {
    signOutRequestedRef.current = true;
    try {
      await supabase.auth.signOut();
    } finally {
      setTimeout(() => {
        signOutRequestedRef.current = false;
      }, 1500);
    }
  }, []);

  /* ---------- alertas em tempo real (novas visitas) ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("visits-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "visits" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row || !row.id) return;
          const isMine = row.created_by === uidRef.current;
          setAppState((prev) => {
            if (prev.visits.some((v) => v.id === row.id)) return prev;
          const visit = visitFromRow(row);
          const nextRv = prev.routeVisits.map((rv) =>
            rv.id === visit.routeVisitId && rv.status === "pendente"
              ? {
                  ...rv,
                  status: visit.status === "nao_realizada" ? ("nao_realizada" as const) : ("concluida" as const),
                }
              : rv,
          );
          const visitLocalDate = toLocalDateKey(row.visited_at ?? visit.visitedAt);
          const clients =
            visit.status === "realizada"
              ? prev.clients.map((c) => (c.id === visit.clientId ? applyLastVisitDate(c, visitLocalDate) : c))
              : prev.clients;
          const client = prev.clients.find((c) => c.id === visit.clientId);
            if (!isMine && notifiedRef.current !== visit.id) {
              notifiedRef.current = visit.id;
              setTimeout(() => {
                const label =
                  visit.status === "realizada"
                    ? "Visita realizada"
                    : visit.status === "nao_encontrado"
                      ? "Cliente não encontrado"
                      : visit.status === "nao_realizada"
                        ? "Visita não realizada"
                        : "Atendimento recusado";
                const comAlerta = visit.alerta ? " · ALERTA" : "";
                toast(`${label}${comAlerta}: ${client?.name ?? "cliente"}`, {
                  description: client
                    ? `${client.city} · ${new Date(visit.visitedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}${visit.alerta && visit.alertaMotivo ? ` · ${visit.alertaMotivo}` : ""}`
                    : undefined,
                });
                if ("Notification" in window && Notification.permission === "granted") {
                  try {
                    new Notification("Multiplus Paulínia — nova visita", {
                      body: `${label}: ${client?.name ?? ""} — ${client?.city ?? ""} (${new Date(visit.visitedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})`,
                      tag: `nova-visita-${visit.id}`,
                      renotify: true,
                      vibrate: [200, 100, 200],
                    });
                  } catch {
                    // navegador sem suporte a notificação
                  }
                }
              }, 0);
            }
            return { ...prev, visits: [visit, ...prev.visits], routeVisits: nextRv, clients };
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "visits" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const updated = visitFromRow(row);
          setAppState((prev) => ({
            ...prev,
            visits: prev.visits.some((v) => v.id === updated.id)
              ? prev.visits.map((v) => (v.id === updated.id ? updated : v))
              : [updated, ...prev.visits],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "visits" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({ ...prev, visits: prev.visits.filter((v) => v.id !== old.id) }));
        },
      )
      .subscribe();

    if ("Notification" in window && Notification.permission === "default" && roleRef.current === "coordenador") {
      setTimeout(() => {
        try {
          if (typeof Notification.requestPermission === "function") {
            void Notification.requestPermission();
          }
        } catch {
          // navegador que não suporta pedir permissão (ex.: iOS em alguns casos)
        }
      }, 1500);
    }
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- rotas e visitas de rota em tempo real (mudanças do coordenador) ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("routes-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "weekly_routes" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const r = routeFromRow(row);
          setAppState((prev) =>
            prev.routes.some((x) => x.id === r.id)
              ? prev
              : { ...prev, routes: [...prev.routes, r] },
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "weekly_routes" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const r = routeFromRow(row);
          setAppState((prev) => ({
            ...prev,
            routes: prev.routes.some((x) => x.id === r.id)
              ? prev.routes.map((x) => (x.id === r.id ? r : x))
              : [...prev.routes, r],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "weekly_routes" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({ ...prev, routes: prev.routes.filter((x) => x.id !== old.id) }));
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "route_visits" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const rv = rvFromRow(row);
          setAppState((prev) =>
            prev.routeVisits.some((x) => x.id === rv.id)
              ? prev
              : { ...prev, routeVisits: [...prev.routeVisits, rv] },
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "route_visits" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const rv = rvFromRow(row);
          setAppState((prev) => ({
            ...prev,
            routeVisits: prev.routeVisits.some((x) => x.id === rv.id)
              ? prev.routeVisits.map((x) => (x.id === rv.id ? rv : x))
              : [...prev.routeVisits, rv],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "route_visits" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({
            ...prev,
            routeVisits: prev.routeVisits.filter((x) => x.id !== old.id),
          }));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- clientes em tempo real (geocodificação/edições do coordenador) ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("clients-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "clients" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          setAppState((prev) =>
            prev.clients.some((c) => c.id === row.id)
              ? prev
              : { ...prev, clients: [...prev.clients, clientFromRow(row)] },
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "clients" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          const updated = clientFromRow(row);
          setAppState((prev) => ({
            ...prev,
            clients: prev.clients.some((c) => c.id === updated.id)
              ? prev.clients.map((c) => (c.id === updated.id ? updated : c))
              : [...prev.clients, updated],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "clients" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({
            ...prev,
            clients: prev.clients.filter((c) => c.id !== old.id),
          }));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- liberações temporárias em tempo real (concedidas/revogadas pelo coordenador) ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("permissoes-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_permissoes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.user_id) return;
          const userId = String(row.user_id);
          if (payload.eventType === "DELETE") {
            setPermissoes((lista) => lista.filter((p) => p.userId !== userId));
            return;
          }
          const p = permissaoFromRow(row);
          setPermissoes((lista) =>
            lista.some((x) => x.userId === userId)
              ? lista.map((x) => (x.userId === userId ? p : x))
              : [...lista, p],
          );
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user]);

  /* ---------- alertas manuais em tempo real ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("alerts-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "client_alerts" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          setAppState((prev) =>
            prev.alerts.some((a) => a.id === row.id)
              ? prev
              : { ...prev, alerts: [alertFromRow(row), ...prev.alerts] },
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "client_alerts" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({ ...prev, alerts: prev.alerts.filter((a) => a.id !== old.id) }));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- atividades extras do dia em tempo real ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("activities-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "route_activities" },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (!row?.id) return;
          setAppState((prev) =>
            prev.activities.some((a) => a.id === row.id)
              ? prev
              : { ...prev, activities: [...prev.activities, activityFromRow(row)] },
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "route_activities" },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          setAppState((prev) => ({
            ...prev,
            activities: prev.activities.filter((a) => a.id !== old.id),
          }));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- dados importados em tempo real (volumes mensais e pagamentos) ---------- */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel("imports-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "client_monthly_volumes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({ ...prev, volumes: prev.volumes.filter((v) => v.id !== row.id) }));
            return;
          }
          const volume = volumeFromRow(row);
          setAppState((prev) => ({
            ...prev,
            volumes: prev.volumes.some((v) => v.id === volume.id)
              ? prev.volumes.map((v) => (v.id === volume.id ? volume : v))
              : [...prev.volumes, volume],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "client_payments" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({
              ...prev,
              payments: prev.payments.filter((p) => p.id !== row.id),
            }));
            return;
          }
          const payment = paymentFromRow(row);
          setAppState((prev) => ({
            ...prev,
            payments: prev.payments.some((p) => p.id === payment.id)
              ? prev.payments.map((p) => (p.id === payment.id ? payment : p))
              : [...prev.payments, payment],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "client_cadence" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.client_id) return;
          const cadence = cadenceFromRow(row);
          setAppState((prev) => ({
            ...prev,
            cadence: prev.cadence.some((c) => c.clientId === cadence.clientId)
              ? prev.cadence.map((c) => (c.clientId === cadence.clientId ? cadence : c))
              : [...prev.cadence, cadence],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "internal_prospects" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({
              ...prev,
              internalProspects: prev.internalProspects.filter((p) => p.id !== row.id),
            }));
            return;
          }
          const item = internalProspectFromRow(row);
          setAppState((prev) => ({
            ...prev,
            internalProspects: prev.internalProspects.some((p) => p.id === item.id)
              ? prev.internalProspects.map((p) => (p.id === item.id ? item : p))
              : [item, ...prev.internalProspects],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "internal_prospect_notes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({
              ...prev,
              internalProspectNotes: prev.internalProspectNotes.filter((n) => n.id !== row.id),
            }));
            return;
          }
          const note = internalProspectNoteFromRow(row);
          setAppState((prev) => ({
            ...prev,
            internalProspectNotes: prev.internalProspectNotes.some((n) => n.id === note.id)
              ? prev.internalProspectNotes.map((n) => (n.id === note.id ? note : n))
              : [...prev.internalProspectNotes, note],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "client_notes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({
              ...prev,
              clientNotes: prev.clientNotes.filter((n) => n.id !== row.id),
            }));
            return;
          }
          const nota = clientNoteFromRow(row);
          setAppState((prev) => ({
            ...prev,
            clientNotes: prev.clientNotes.some((n) => n.id === nota.id)
              ? prev.clientNotes.map((n) => (n.id === nota.id ? nota : n))
              : [nota, ...prev.clientNotes],
          }));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "client_prospect_notes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as Record<string, any>;
          if (!row?.id) return;
          if (payload.eventType === "DELETE") {
            setAppState((prev) => ({
              ...prev,
              clientProspectNotes: prev.clientProspectNotes.filter((n) => n.id !== row.id),
            }));
            return;
          }
          const note = clientProspectNoteFromRow(row);
          setAppState((prev) => ({
            ...prev,
            clientProspectNotes: prev.clientProspectNotes.some((n) => n.id === note.id)
              ? prev.clientProspectNotes.map((n) => (n.id === note.id ? note : n))
              : [...prev.clientProspectNotes, note],
          }));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, setAppState]);

  /* ---------- operações de dados (local + nuvem) ---------- */

  /** quem pode mexer na carteira: coordenador, vendedor ou liberação temporária */
  const checarEditarClientes = () =>
    roleRef.current === "coordenador" ||
    roleRef.current === "vendedor" ||
    permissoesRef.current.some((p) => p.userId === uidRef.current && p.editarClientes);

  /** quem pode gerar/editar/publicar a rota da semana: coordenador ou liberação temporária */
  const checarGerirRota = () =>
    roleRef.current === "coordenador" ||
    permissoesRef.current.some((p) => p.userId === uidRef.current && p.gerirRota);

  /** quem pode enviar a planilha de atualização dos números */
  const checarAtualizarPlanilha = () =>
    roleRef.current === "coordenador" ||
    permissoesRef.current.some((p) => p.userId === uidRef.current && p.atualizarPlanilha);

  const canWriteClientData = () => roleRef.current === "coordenador" && !!uidRef.current;

  const persistClientsBatch = useCallback((clients: Client[]) => {
    if (!checarEditarClientes() || clients.length === 0) return;
    void supabase.from("clients").upsert(clients.map((c) => clientToRow(c)));
  }, []);

  const updateClient = useCallback(
    async (id: string, patch: Partial<Client>): Promise<boolean> => {
      const antes = state.clients.find((c) => c.id === id) ?? null;
      if (!uidRef.current) {
        toast.error("Faça login para salvar alterações.");
        return false;
      }
      // grava no banco antes de mexer na tela: quando o banco recusa (sem liberação),
      // a alteração não fica apenas na tela e o aviso aparece na hora
      const { data, error } = await supabase
        .from("clients")
        .update(clientPatchToRow(patch))
        .eq("id", id)
        .select("id");

      if (error || !data || data.length === 0) {
        console.error("salvar alteração do cliente:", error?.message ?? "nenhuma linha atualizada");
        toast.error("A alteração do cliente não foi salva", {
          description: error
            ? error.message
            : "O banco não liberou a gravação. Peça ao coordenador a liberação para editar clientes.",
        });
        return false;
      }

      // troca de segmento: o novo passa a valer a partir de hoje; os volumes lançados
      // antes continuam no segmento antigo (histórico de vigência dos relatórios).
      // Cliente que ainda não tinha segmento é classificação inicial: o segmento
      // escolhido vale para todo o histórico dele, inclusive os volumes já lançados.
      if (patch.segment !== undefined && antes && patch.segment !== antes.segment) {
        const hoje = toLocalDateKey(new Date().toISOString());
        const historicoDoCliente = state.segmentHistory.filter((h) => h.clientId === id);
        const classificacaoInicial =
          !(antes.segment ?? "").trim() &&
          !historicoDoCliente.some((h) => (h.segment ?? "").trim() !== "");

        if (classificacaoInicial) {
          let erroHistorico: string | null = null;
          const { error: hErr } = await supabase
            .from("client_segment_history")
            .upsert(
              {
                client_id: id,
                segment: patch.segment,
                from_date: "1900-01-01",
                volume_antes: null,
              },
              { onConflict: "client_id,from_date" },
            );
          if (hErr) erroHistorico = hErr.message;
          if (!erroHistorico) {
            const { error: dErr } = await supabase
              .from("client_segment_history")
              .delete()
              .eq("client_id", id)
              .neq("from_date", "1900-01-01");
            if (dErr) erroHistorico = dErr.message;
          }
          if (erroHistorico) {
            console.error("histórico de segmento:", erroHistorico);
            toast.error("Segmento salvo, mas o histórico de vigência não foi registrado", {
              description: `${erroHistorico} — os relatórios podem continuar mostrando o segmento anterior.`,
            });
          } else {
            setAppState((prev) => ({
              ...prev,
              segmentHistory: [
                ...prev.segmentHistory.filter((h) => h.clientId !== id),
                { clientId: id, segment: patch.segment as string, from: "1900-01-01" },
              ],
            }));
          }
        } else {
          const tinhaHistorico = historicoDoCliente.length > 0;
          const anteriores: SegmentoHistorico[] = tinhaHistorico
            ? []
            : [{ clientId: id, segment: antes.segment ?? "", from: "1900-01-01" }];
          // volume do mês da troca já lançado antes da data: continua no segmento anterior
          const mesDaTroca = `${hoje.slice(0, 7)}-01`;
          const { data: coletasDoMes, error: vErr } = await supabase
            .from("coletas")
            .select("volume_m3")
            .eq("client_id", id)
            .gte("collect_date", mesDaTroca)
            .lt("collect_date", hoje);
          const volumeAntes = vErr
            ? null
            : Math.round(
                (coletasDoMes ?? []).reduce(
                  (acc, r) => acc + Number((r as Record<string, unknown>).volume_m3 ?? 0),
                  0,
                ) * 100,
              ) / 100;
          let erroHistorico: string | null = null;
          if (anteriores.length > 0) {
            const { error: hErr } = await supabase
              .from("client_segment_history")
              .upsert(
                { client_id: id, segment: antes.segment ?? "", from_date: anteriores[0].from },
                { onConflict: "client_id,from_date" },
              );
            if (hErr) erroHistorico = hErr.message;
          }
          if (!erroHistorico) {
            const { error: hErr } = await supabase
              .from("client_segment_history")
              .upsert(
                {
                  client_id: id,
                  segment: patch.segment,
                  from_date: hoje,
                  volume_antes: volumeAntes,
                },
                { onConflict: "client_id,from_date" },
              );
            if (hErr) erroHistorico = hErr.message;
          }
          if (erroHistorico) {
            console.error("histórico de segmento:", erroHistorico);
            toast.error("Segmento salvo, mas o histórico de vigência não foi registrado", {
              description: `${erroHistorico} — os relatórios podem continuar mostrando o segmento anterior.`,
            });
          } else {
            setAppState((prev) => ({
              ...prev,
              segmentHistory: [
                ...prev.segmentHistory.filter(
                  (h) =>
                    !(
                      h.clientId === id &&
                      (h.from === hoje || anteriores.some((a) => a.from === h.from))
                    ),
                ),
                ...anteriores,
                { clientId: id, segment: patch.segment as string, from: hoje, volumeAntes },
              ],
            }));
          }
        }
      }

      setAppState((prev) => ({
        ...prev,
        clients: prev.clients.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));

      // registra a data da troca/coleta informada no histórico do cliente
      if (patch.lastCollectAt) {
        const { error: cErr } = await supabase
          .from("coletas")
          .upsert(
            { client_id: id, collect_date: patch.lastCollectAt },
            { onConflict: "client_id,collect_date" },
          );
        if (cErr) console.warn("histórico de coleta:", cErr.message);
      }

      // endereço/cidade mudaram? localiza no mapa para a distância da base ficar correta
      const enderecoMudou =
        (patch.address != null && patch.address.trim() !== (antes?.address ?? "").trim()) ||
        (patch.city != null && patch.city.trim() !== (antes?.city ?? "").trim());
      // se o usuário posicionou o pino no mapa, respeita a posição dele
      const posicaoManual =
        patch.lat != null &&
        patch.lng != null &&
        (patch.lat !== (antes?.lat ?? null) || patch.lng !== (antes?.lng ?? null));
      if (enderecoMudou && !posicaoManual) {
        void (async () => {
          const endereco = [
            patch.address ?? antes?.address ?? "",
            patch.city ?? antes?.city ?? "",
            antes?.state ?? "SP",
            "Brasil",
          ]
            .map((p) => p.trim())
            .filter(Boolean)
            .join(", ");
          const aviso = toast.loading("Localizando o novo endereço no mapa…");
          const pos = await geocodificarEndereco(endereco);
          if (!pos) {
            toast.warning("Endereço salvo, mas não consegui localizá-lo no mapa.", {
              id: aviso,
              description: "Confira o endereço ou marque a posição no mapa do cadastro.",
            });
            return;
          }
          const { error: gErr } = await supabase
            .from("clients")
            .update({
              lat: pos.lat,
              lng: pos.lng,
              geocode_status: "ok",
              geo_aproximado: false,
              updated_at: new Date().toISOString(),
            })
            .eq("id", id);
          if (gErr) {
            console.warn("geocodificar cliente:", gErr.message);
            toast.error("Não foi possível salvar a coordenada do novo endereço", {
              id: aviso,
              description: gErr.message,
            });
            return;
          }
          setAppState((prev) => ({
            ...prev,
            clients: prev.clients.map((c) =>
              c.id === id
                ? { ...c, lat: pos.lat, lng: pos.lng, geocodeStatus: "ok", geoAproximado: false }
                : c,
            ),
          }));
          toast.success("Endereço localizado no mapa — distância da base atualizada.", { id: aviso });
        })();
      }

      return true;
    },
    [setAppState, state.clients, state.segmentHistory],
  );

  /** histórico de trocas/coletas de um cliente (data, volume em m³ e nº de trocas) */
  const loadClientColetas = useCallback(async (clientId: string) => {
    const { data, error } = await supabase
      .from("coletas")
      .select("collect_date, note, volume_m3, toneladas, trocas")
      .eq("client_id", clientId)
      .order("collect_date", { ascending: false });
    if (error) {
      console.warn("histórico de coletas:", error.message);
      return [];
    }
    return (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        date: String(row.collect_date ?? ""),
        note: (row.note as string) ?? "",
        volume: row.volume_m3 != null ? Number(row.volume_m3) : null,
        toneladas: row.toneladas != null ? Number(row.toneladas) : null,
        trocas: Number(row.trocas ?? 1) || 1,
      };
    });
  }, []);

  /** pesos informados nas condições de pagamento (por condição e mês) */
  const loadPaymentWeights = useCallback(async (clientId: string) => {
    const { data, error } = await supabase
      .from("client_payment_weights")
      .select("payment_id, month, toneladas")
      .eq("client_id", clientId);
    if (error) {
      console.warn("pesos das condições de pagamento:", error.message);
      return [];
    }
    return (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        paymentId: String(row.payment_id ?? ""),
        month: String(row.month ?? "").slice(0, 10),
        toneladas: Number(row.toneladas ?? 0),
      };
    });
  }, []);

  /** grava o peso do mês de uma condição de pagamento (null remove o peso informado) */
  const savePaymentWeight = useCallback(
    async (args: { paymentId: string; clientId: string; month: string; toneladas: number | null }) => {
      if (!uidRef.current) return "Faça login para informar o peso.";
      if (args.toneladas == null) {
        const { error } = await supabase
          .from("client_payment_weights")
          .delete()
          .eq("payment_id", args.paymentId)
          .eq("month", args.month);
        return error ? error.message : null;
      }
      const { error } = await supabase.from("client_payment_weights").upsert(
        {
          payment_id: args.paymentId,
          client_id: args.clientId,
          month: args.month,
          toneladas: args.toneladas,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "payment_id,month" },
      );
      return error ? error.message : null;
    },
    [],
  );

  /** quantidades de cada cliente no mês (m³, toneladas e nº de cargas), somadas pelas coletas */
  const carregarQuantidadesDoMes = useCallback(async (mes: string) => {
    const inicio = `${mes.slice(0, 7)}-01`;
    const base = new Date(`${inicio}T00:00:00Z`);
    const seguinte = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1))
      .toISOString()
      .slice(0, 10);
    const { data, error } = await supabase
      .from("coletas")
      .select("client_id, volume_m3, toneladas, trocas")
      .gte("collect_date", inicio)
      .lt("collect_date", seguinte);
    if (error) {
      console.warn("quantidades do mês:", error.message);
      return [];
    }
    const porCliente = new Map<
      string,
      { clientId: string; volumeM3: number; toneladas: number; cargas: number }
    >();
    for (const r of data ?? []) {
      const row = r as Record<string, unknown>;
      const clientId = String(row.client_id ?? "");
      if (!clientId) continue;
      const atual = porCliente.get(clientId) ?? {
        clientId,
        volumeM3: 0,
        toneladas: 0,
        cargas: 0,
      };
      atual.volumeM3 += Number(row.volume_m3 ?? 0) || 0;
      atual.toneladas += Number(row.toneladas ?? 0) || 0;
      atual.cargas += Math.max(1, Number(row.trocas ?? 1) || 1);
      porCliente.set(clientId, atual);
    }
    return [...porCliente.values()].map((q) => ({
      ...q,
      volumeM3: Math.round(q.volumeM3 * 100) / 100,
      toneladas: Math.round(q.toneladas * 100) / 100,
    }));
  }, []);

  /** cada coleta do mês (dia, m³ e nº de cargas), para detalhar antecipação e trocou/pagou */
  const carregarColetasDetalheDoMes = useCallback(async (mes: string) => {
    const inicio = `${mes.slice(0, 7)}-01`;
    const base = new Date(`${inicio}T00:00:00Z`);
    const seguinte = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1))
      .toISOString()
      .slice(0, 10);
    const { data, error } = await supabase
      .from("coletas")
      .select("client_id, collect_date, volume_m3, toneladas, trocas, note")
      .gte("collect_date", inicio)
      .lt("collect_date", seguinte)
      .order("collect_date", { ascending: true });
    if (error) {
      console.warn("detalhe das coletas do mês:", error.message);
      return [];
    }
    return (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        clientId: String(row.client_id ?? ""),
        date: String(row.collect_date ?? "").slice(0, 10),
        volumeM3: Number(row.volume_m3 ?? 0) || 0,
        toneladas: Number(row.toneladas ?? 0) || 0,
        cargas: Math.max(1, Number(row.trocas ?? 1) || 1),
        note: String(row.note ?? ""),
      };
    });
  }, []);

  /** pesos informados nas condições de pagamento do mês */
  const carregarPesosDoMes = useCallback(async (mes: string) => {
    const { data, error } = await supabase
      .from("client_payment_weights")
      .select("payment_id, client_id, toneladas")
      .eq("month", `${mes.slice(0, 7)}-01`);
    if (error) {
      console.warn("pesos do mês:", error.message);
      return [];
    }
    return (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        paymentId: String(row.payment_id ?? ""),
        clientId: String(row.client_id ?? ""),
        toneladas: Number(row.toneladas ?? 0),
      };
    });
  }, []);

  /* ---------- gestão de atividades comerciais ---------- */
  const carregarAtividades = useCallback(async () => {
    const { data, error } = await supabase
      .from("atividades")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      console.warn("atividades:", error.message);
      return [];
    }
    return (data ?? []).map((r) => atividadeFromRow(r as unknown as Record<string, any>));
  }, []);

  const criarAtividade = useCallback(
    async (dados: Omit<Atividade, "id" | "createdAt" | "updatedAt">) => {
      if (!uidRef.current) return "Faça login para lançar a atividade.";
      const { error } = await supabase.from("atividades").insert({
        cliente_id: dados.clientId,
        cliente_nome: dados.clienteNome,
        responsavel: dados.responsavel,
        segmento_comercial: dados.segmentoComercial,
        cidade: dados.cidade,
        abertura: dados.abertura,
        prazo_final: dados.prazoFinal,
        acao: dados.acao,
        atualizacao_comercial: dados.atualizacaoComercial,
        atualizacao_em: dados.atualizacaoEm ?? null,
        atualizacao_autor: dados.atualizacaoAutor ?? null,
        status: dados.status,
        criado_por: uidRef.current,
      });
      return error ? error.message : null;
    },
    [],
  );

  const atualizarAtividade = useCallback(
    async (id: string, patch: Partial<Omit<Atividade, "id" | "createdAt" | "updatedAt">>) => {
      const linha: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.clientId !== undefined) linha.cliente_id = patch.clientId;
      if (patch.clienteNome !== undefined) linha.cliente_nome = patch.clienteNome;
      if (patch.responsavel !== undefined) linha.responsavel = patch.responsavel;
      if (patch.segmentoComercial !== undefined) linha.segmento_comercial = patch.segmentoComercial;
      if (patch.cidade !== undefined) linha.cidade = patch.cidade;
      if (patch.abertura !== undefined) linha.abertura = patch.abertura;
      if (patch.prazoFinal !== undefined) linha.prazo_final = patch.prazoFinal;
      if (patch.acao !== undefined) linha.acao = patch.acao;
      if (patch.atualizacaoComercial !== undefined)
        linha.atualizacao_comercial = patch.atualizacaoComercial;
      if (patch.atualizacaoEm !== undefined) linha.atualizacao_em = patch.atualizacaoEm;
      if (patch.atualizacaoAutor !== undefined) linha.atualizacao_autor = patch.atualizacaoAutor;
      if (patch.status !== undefined) linha.status = patch.status;
      const { error } = await supabase.from("atividades").update(linha).eq("id", id);
      return error ? error.message : null;
    },
    [],
  );

  const atualizarComercial = useCallback(async (id: string, texto: string) => {
    if (!uidRef.current) return "Faça login para atualizar a atividade.";
    const agora = new Date().toISOString();
    const { error } = await supabase
      .from("atividades")
      .update({
        atualizacao_comercial: texto,
        atualizacao_em: agora,
        atualizacao_autor: user?.fullName ?? null,
        // a atualização do vendedor responde à devolução do gestor
        recusado_em: null,
        motivo_recusa: null,
        recusado_por: null,
        updated_at: agora,
      })
      .eq("id", id);
    return error ? error.message : null;
  }, [user?.fullName]);

  const marcarAtividadeRealizada = useCallback(async (id: string) => {
    if (!uidRef.current) return "Faça login para concluir a atividade.";
    const { error } = await supabase
      .from("atividades")
      .update({
        status: "aguardando_aprovacao",
        recusado_em: null,
        motivo_recusa: null,
        recusado_por: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    return error ? error.message : null;
  }, []);

  const aprovarAtividade = useCallback(async (id: string) => {
    if (!uidRef.current) return "Faça login para aprovar a atividade.";
    const agora = new Date().toISOString();
    const { error } = await supabase
      .from("atividades")
      .update({
        status: "finalizada",
        finalizado_em: agora,
        aprovado_por: uidRef.current,
        recusado_em: null,
        motivo_recusa: null,
        recusado_por: null,
        updated_at: agora,
      })
      .eq("id", id);
    return error ? error.message : null;
  }, []);

  /** devolve a atividade ao vendedor, guardando o motivo no histórico */
  const recusarAtividade = useCallback(
    async (id: string, motivo: string) => {
      if (!uidRef.current) return "Faça login para devolver a atividade.";
      const agora = new Date().toISOString();
      const texto = motivo.trim();
      const { error } = await supabase
        .from("atividades")
        .update({
          status: "aberta",
          recusado_em: agora,
          motivo_recusa: texto || null,
          recusado_por: uidRef.current,
          updated_at: agora,
        })
        .eq("id", id);
      if (error) return error.message;
      if (texto) {
        const { error: cErr } = await supabase.from("atividade_comentarios").insert({
          atividade_id: id,
          autor_id: uidRef.current,
          autor_nome: user?.fullName ?? "",
          tipo: "recusa",
          texto,
        });
        if (cErr) return cErr.message;
      }
      return null;
    },
    [user?.fullName],
  );

  const comentarioFromRow = (r: Record<string, any>): AtividadeComentario => ({
    id: String(r.id ?? ""),
    atividadeId: String(r.atividade_id ?? ""),
    autorId: r.autor_id ?? null,
    autorNome: String(r.autor_nome ?? ""),
    tipo: r.tipo === "recusa" ? "recusa" : "comentario",
    texto: String(r.texto ?? ""),
    createdAt: String(r.created_at ?? ""),
  });

  const carregarComentariosAtividade = useCallback(async (atividadeId: string) => {
    const { data, error } = await supabase
      .from("atividade_comentarios")
      .select("*")
      .eq("atividade_id", atividadeId)
      .order("created_at");
    if (error) {
      console.warn("comentários da atividade:", error.message);
      return [];
    }
    return (data ?? []).map((r) => comentarioFromRow(r as unknown as Record<string, any>));
  }, []);

  const adicionarComentarioAtividade = useCallback(
    async (atividadeId: string, texto: string, tipo: "comentario" | "recusa" = "comentario") => {
      if (!uidRef.current) return "Faça login para comentar.";
      const limpo = texto.trim();
      if (!limpo) return "Escreva o comentário.";
      const { error } = await supabase.from("atividade_comentarios").insert({
        atividade_id: atividadeId,
        autor_id: uidRef.current,
        autor_nome: user?.fullName ?? "",
        tipo,
        texto: limpo,
      });
      return error ? error.message : null;
    },
    [user?.fullName],
  );

  const excluirAtividade = useCallback(async (id: string) => {
    const { error } = await supabase.from("atividades").delete().eq("id", id);
    return error ? error.message : null;
  }, []);

  /** cria um cliente novo (ex.: prospecção) no estado e na nuvem quando for coordenador */
  const createClient = useCallback(
    (c: Client) => {
      setAppState((prev) => ({ ...prev, clients: [...prev.clients, c] }));
      if (!uidRef.current) {
        toast.error("Faça login para cadastrar clientes.");
        return;
      }
      if (checarEditarClientes()) {
        void supabase
          .from("clients")
          .upsert(clientToRow(c))
          .then(({ error }) => {
            if (error) {
              console.error("cadastrar cliente:", error.message);
              toast.error("Não foi possível salvar o cliente", { description: error.message });
            }
          });
        // vigência inicial do segmento: vale para qualquer volume lançado daqui pra frente
        void supabase
          .from("client_segment_history")
          .upsert(
            { client_id: c.id, segment: c.segment ?? "", from_date: "1900-01-01" },
            { onConflict: "client_id,from_date" },
          )
          .then(({ error }) => {
            if (error) console.warn("histórico de segmento:", error.message);
          });
        // se já informou a data da última troca, registra no histórico de coletas
        if (c.lastCollectAt) {
          void supabase
            .from("coletas")
            .upsert(
              { client_id: c.id, collect_date: c.lastCollectAt },
              { onConflict: "client_id,collect_date" },
            );
        }
      }
    },
    [setAppState],
  );

  /**
   * Exclui um cliente DEFINITIVAMENTE: remove os registros de visitas, itens de
   * rota e o cliente, guardando um histórico da exclusão (nome, datas).
   */
  const deleteClient = useCallback(
    (id: string) => {
      const target = state.clients.find((c) => c.id === id);
      setAppState((prev) => ({
        ...prev,
        clients: prev.clients.filter((c) => c.id !== id),
        routeVisits: prev.routeVisits.filter((rv) => rv.clientId !== id),
        visits: prev.visits.filter((v) => v.clientId !== id),
      }));
      if (!uidRef.current || !canWriteClientData()) {
        toast.error("Sem permissão para excluir clientes. Entre como coordenador.");
        return;
      }
      void (async () => {
        if (target) {
          const { error: logErr } = await supabase.from("clientes_excluidos").insert({
            id: target.id,
            name: target.name,
            deleted_at: new Date().toISOString(),
            last_collect_at: target.lastCollectAt ?? null,
            last_visit_at: target.lastVisitAt ?? null,
          });
          if (logErr) console.warn("registrar exclusão:", logErr.message);
        }
        const r1 = await supabase.from("route_visits").delete().eq("client_id", id);
        const r2 = await supabase.from("visits").delete().eq("client_id", id);
        const r3 = await supabase.from("clients").delete().eq("id", id);
        const err = r1.error ?? r2.error ?? r3.error;
        if (err) {
          console.error("excluir cliente:", err.message);
          toast.error("Não foi possível excluir o cliente completamente", { description: err.message });
        } else {
          toast.success(`Cliente "${target?.name ?? ""}" excluído definitivamente.`);
        }
      })();
    },
    [setAppState, state.clients],
  );

  const recomputeTiers = useCallback(() => {
    setAppState((prev) => {
      // prioridade (A–D) segue a cadência de visitas informada
      const clients = prev.clients.map((c) => ({
        ...c,
        tier: tierOfFreq(c.freqMonth),
      }));
      persistClientsBatch(clients);
      return { ...prev, clients };
    });
  }, [setAppState, persistClientsBatch]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setAppState((prev) => {
      const settings = { ...prev.settings, ...patch };
      if (canWriteClientData()) {
        void supabase.from("settings").upsert(settingsToRow(settings));
      }
      return { ...prev, settings };
    });
  }, [setAppState]);

  /** metas diárias do mês escolhido (não mexem nas dos outros meses) */
  const salvarMetaMes = useCallback(
    async (meta: MetaMes): Promise<string | null> => {
      const mes = `${meta.mes.slice(0, 7)}-01`;
      const registro: MetaMes = { ...meta, mes };

      // atualiza a tela na hora (o valor digitado não "volta")
      setAppState((prev) => ({
        ...prev,
        metas: prev.metas.some((m) => m.mes === mes)
          ? prev.metas.map((m) => (m.mes === mes ? registro : m))
          : [...prev.metas, registro].sort((a, b) => (a.mes < b.mes ? -1 : 1)),
      }));

      if (!canWriteClientData()) {
        return "Só o coordenador pode alterar as metas.";
      }

      const { error } = await supabase.from("metas_mes").upsert(
        {
          mes,
          meta_dia_rollon: registro.rollon,
          meta_dia_poli: registro.poli,
          meta_dia_pap: registro.pap,
          meta_dia_terceiro: registro.terceiro,
          atualizado_em: new Date().toISOString(),
        },
        { onConflict: "mes" },
      );
      if (error) {
        console.error("salvar metas do mês:", error.message);
        // não deixa a tela mostrando um valor que não foi gravado
        const { data } = await supabase.from("metas_mes").select("*").order("mes");
        if (data) {
          const doBanco = data.map((r) => metaMesFromRow(r as unknown as Record<string, any>));
          setAppState((prev) => ({ ...prev, metas: doBanco }));
        }
        return error.message;
      }

      // confere no banco o que ficou gravado (evita ficar só na tela)
      const { data, error: erroLeitura } = await supabase
        .from("metas_mes")
        .select("*")
        .eq("mes", mes)
        .maybeSingle();
      if (erroLeitura) console.warn("conferir metas do mês:", erroLeitura.message);
      if (data) {
        const gravado = metaMesFromRow(data as unknown as Record<string, any>);
        setAppState((prev) => ({
          ...prev,
          metas: prev.metas.map((m) => (m.mes === mes ? gravado : m)),
        }));
      }
      return null;
    },
    [setAppState],
  );

  const salvarCacambas = useCallback(
    async (registro: CacambasMes): Promise<string | null> => {
      const mes = `${registro.mes.slice(0, 7)}-01`;
      const salvo: CacambasMes = { ...registro, mes };

      setAppState((prev) => ({
        ...prev,
        cacambas: prev.cacambas.some((c) => c.mes === mes)
          ? prev.cacambas.map((c) => (c.mes === mes ? salvo : c))
          : [...prev.cacambas, salvo].sort((a, b) => (a.mes < b.mes ? -1 : 1)),
      }));

      if (!uidRef.current) return "Entre novamente para salvar as caçambas.";

      const { error } = await supabase.from("apresentacao_cacambas").upsert(
        {
          mes,
          rollon: salvo.rollon,
          poli: salvo.poli,
          atualizado_em: new Date().toISOString(),
        },
        { onConflict: "mes" },
      );
      if (error) {
        console.error("salvar caçambas:", error.message);
        return error.message;
      }

      // confere no banco o que ficou gravado (a tela nunca "volta" sozinha)
      const { data } = await supabase.from("apresentacao_cacambas").select("*").eq("mes", mes).maybeSingle();
      if (data) {
        const gravado = cacambasFromRow(data as unknown as Record<string, any>);
        setAppState((prev) => ({
          ...prev,
          cacambas: prev.cacambas.map((c) => (c.mes === mes ? gravado : c)),
        }));
      }
      return null;
    },
    [setAppState],
  );

  const salvarFila = useCallback(
    async (
      mesBase: string,
      tipo: "rollon" | "poli",
      linhas: { cliente: string; cidade: string; volume: number }[],
    ): Promise<string | null> => {
      const mes = `${mesBase.slice(0, 7)}-01`;
      if (!uidRef.current) return "Entre novamente para salvar a fila de espera.";

      // guarda os ids atuais: só apagamos depois que a nova lista entrar
      const { data: atuais, error: erroLeitura } = await supabase
        .from("apresentacao_fila")
        .select("id")
        .eq("mes", mes)
        .eq("tipo", tipo);
      if (erroLeitura) {
        console.error("ler fila:", erroLeitura.message);
        return erroLeitura.message;
      }
      const idsAntigos = (atuais ?? []).map((r) => String((r as Record<string, unknown>).id));

      if (linhas.length > 0) {
        const { error } = await supabase.from("apresentacao_fila").insert(
          linhas.map((l, i) => ({
            mes,
            tipo,
            cliente: l.cliente,
            cidade: l.cidade,
            volume: l.volume,
            posicao: i,
          })),
        );
        if (error) {
          console.error("salvar fila:", error.message);
          return error.message;
        }
      }

      // remove as linhas antigas (as novas já estão gravadas)
      if (idsAntigos.length > 0) {
        const { error: erroDelete } = await supabase
          .from("apresentacao_fila")
          .delete()
          .in("id", idsAntigos);
        if (erroDelete) console.warn("limpar fila antiga:", erroDelete.message);
      }

      const { data } = await supabase
        .from("apresentacao_fila")
        .select("*")
        .eq("mes", mes)
        .eq("tipo", tipo)
        .order("posicao");
      const doBanco = (data ?? []).map((r) => filaFromRow(r as unknown as Record<string, any>));
      setAppState((prev) => ({
        ...prev,
        fila: [...prev.fila.filter((f) => !(f.mes === mes && f.tipo === tipo)), ...doBanco],
      }));
      return null;
    },
    [setAppState],
  );

  const salvarFaturamento = useCallback(
    async (mesBase: string, linhas: { cliente: string; valor: number }[]): Promise<string | null> => {
      const mes = `${mesBase.slice(0, 7)}-01`;
      if (!uidRef.current) return "Entre novamente para salvar o faturamento.";

      const { data: atuais, error: erroLeitura } = await supabase
        .from("apresentacao_faturamento")
        .select("id")
        .eq("mes", mes);
      if (erroLeitura) return erroLeitura.message;
      const idsAntigos = (atuais ?? []).map((r) => String((r as Record<string, unknown>).id));

      if (linhas.length > 0) {
        const { error } = await supabase.from("apresentacao_faturamento").insert(
          linhas.map((l, i) => ({ mes, cliente: l.cliente, valor: l.valor, posicao: i })),
        );
        if (error) {
          console.error("salvar faturamento:", error.message);
          return error.message;
        }
      }

      if (idsAntigos.length > 0) {
        const { error: erroDelete } = await supabase
          .from("apresentacao_faturamento")
          .delete()
          .in("id", idsAntigos);
        if (erroDelete) console.warn("limpar faturamento antigo:", erroDelete.message);
      }

      const { data } = await supabase
        .from("apresentacao_faturamento")
        .select("*")
        .eq("mes", mes)
        .order("posicao");
      const doBanco = (data ?? []).map((r) => faturamentoFromRow(r as unknown as Record<string, any>));
      setAppState((prev) => ({
        ...prev,
        faturamento: [...prev.faturamento.filter((f) => f.mes !== mes), ...doBanco],
      }));
      return null;
    },
    [setAppState],
  );

  const generateRoute = useCallback(
    (weekStart: string) => generateWeekRoute(state.clients, state.settings, weekStart, state.routes),
    [state.clients, state.settings, state.routes],
  );

  /** cria uma rota da semana vazia (sem clientes) para o coordenador montar manualmente */
  const createEmptyWeekRoute = useCallback(
    (weekStart: string): RoutePlanResult => {
      const routeId = `route-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const route: WeeklyRoute = {
        id: routeId,
        weekStart,
        status: "rascunho",
        generatedAt: new Date().toISOString(),
      };
      const oldDrafts = state.routes.filter((r) => r.weekStart === weekStart && r.status === "rascunho");
      setAppState((prev) => {
        const oldIds = new Set(
          prev.routes.filter((r) => r.weekStart === weekStart && r.status === "rascunho").map((r) => r.id),
        );
        const others = prev.routes.filter(
          (r) => r.weekStart !== weekStart || r.status !== "rascunho",
        );
        return {
          ...prev,
          routes: [route, ...others],
          routeVisits: prev.routeVisits.filter((rv) => !oldIds.has(rv.routeId)),
        };
      });
      if (checarGerirRota()) {
        void (async () => {
          for (const o of oldDrafts) {
            await supabase.from("route_visits").delete().eq("route_id", o.id);
            await supabase.from("weekly_routes").delete().eq("id", o.id);
          }
          const { error } = await supabase.from("weekly_routes").upsert(routeToRow(route));
          if (error) {
            console.error("criar rota vazia:", error.message);
            toast.error("Não foi possível criar a rota da semana", { description: error.message });
          }
        })();
      }
      return { route, routeVisits: [], warnings: [], daySummaries: [] };
    },
    [state.routes, setAppState],
  );

  /**
   * Atualiza a rota existente da semana sem apagar os clientes já gerados:
   * preserva status, dia e ordem atuais e só inclui os clientes ativos novos.
   */
  const updateWeekRoute = useCallback(
    (weekStart: string): RoutePlanResult | null => {
      const existing = [...state.routes]
        .filter((r) => r.weekStart === weekStart)
        .sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : -1))[0];
      if (!existing) return null;
      const existingVisits = state.routeVisits.filter((rv) => rv.routeId === existing.id);
      const result = mergeWeekRoute(existing, existingVisits, state.clients, state.settings);
      if (!checarGerirRota()) {
        toast.error("Sem permissão para atualizar a rota. Peça a liberação ao coordenador.");
        return result;
      }
      const nowIso = new Date().toISOString();
      setAppState((prev) => ({
        ...prev,
        routes: prev.routes.map((r) => (r.id === existing.id ? { ...r, generatedAt: nowIso } : r)),
        routeVisits: [
          ...prev.routeVisits.filter((rv) => rv.routeId !== existing.id),
          ...result.routeVisits,
        ],
      }));
      void (async () => {
        const { error: rErr } = await supabase
          .from("weekly_routes")
          .upsert(routeToRow({ ...existing, generatedAt: nowIso }));
        if (rErr) {
          console.error("atualizar rota:", rErr.message);
          toast.error("Não foi possível atualizar a rota", { description: rErr.message });
          return;
        }
        const { error: dErr } = await supabase.from("route_visits").delete().eq("route_id", existing.id);
        if (dErr) {
          console.error("limpar visitas ao atualizar:", dErr.message);
          toast.error("Não foi possível atualizar as visitas da rota", { description: dErr.message });
          return;
        }
        if (result.routeVisits.length > 0) {
          const { error: iErr } = await supabase
            .from("route_visits")
            .insert(result.routeVisits.map((rv) => rvToRow(rv)));
          if (iErr) {
            console.error("salvar visitas ao atualizar:", iErr.message);
            toast.error("Não foi possível salvar as visitas da rota", { description: iErr.message });
          }
        }
      })();
      return result;
    },
    [state.routes, state.routeVisits, state.clients, state.settings, setAppState],
  );

  const saveRoutePlan = useCallback((route: WeeklyRoute, routeVisits: RouteVisit[]) => {
    setAppState((prev) => {
      const others = prev.routes.filter((r) => r.weekStart !== route.weekStart || r.status !== "rascunho");
      const routes = [route, ...others];
      const routeVisitsAll = [...prev.routeVisits.filter((rv) => rv.routeId !== route.id), ...routeVisits];
      return { ...prev, routes, routeVisits: routeVisitsAll };
    });
    if (!checarGerirRota()) {
      toast.error("Sem permissão para salvar a rota. Peça a liberação ao coordenador.");
      return;
    }
    void (async () => {
      const { error: rErr } = await supabase.from("weekly_routes").upsert(routeToRow(route));
      if (rErr) {
        console.error("salvar rota:", rErr.message);
        toast.error("Não foi possível salvar a rota", { description: rErr.message });
        return;
      }
      const { error: dErr } = await supabase.from("route_visits").delete().eq("route_id", route.id);
      if (dErr) {
        console.error("limpar visitas:", dErr.message);
        toast.error("Não foi possível atualizar as visitas da rota", { description: dErr.message });
        return;
      }
      if (routeVisits.length > 0) {
        const { error: iErr } = await supabase.from("route_visits").insert(routeVisits.map((rv) => rvToRow(rv)));
        if (iErr) {
          console.error("salvar visitas:", iErr.message);
          toast.error("Não foi possível salvar as visitas da rota", { description: iErr.message });
        }
      }
    })();
  }, [setAppState]);

  const upsertRv = useCallback((rv: RouteVisit) => {
    // qualquer usuário logado pode gravar o status da visita de rota
    // (coordenador edita; vendedor marca concluída/não realizada).
    // Usamos UPDATE (a linha já existe) porque upsert = INSERT ON CONFLICT,
    // e o INSERT do vendedor só é permitido para clientes prospecção.
    if (!uidRef.current) return;
    const row = rvToRow(rv);
    delete row.id;
    void supabase
      .from("route_visits")
      .update(row)
      .eq("id", rv.id)
      .then(({ error }) => {
        if (error) {
          console.warn("atualizar visita da rota:", error.message);
        }
      });
  }, []);

  const updateRouteVisit = useCallback(
    (id: string, patch: Partial<RouteVisit>) => {
      setAppState((prev) => {
        const routeVisits = prev.routeVisits.map((rv) => (rv.id === id ? { ...rv, ...patch } : rv));
        const changed = routeVisits.find((rv) => rv.id === id);
        if (changed) upsertRv(changed);
        return { ...prev, routeVisits };
      });
    },
    [setAppState, upsertRv],
  );

  const moveRouteVisit = useCallback(
    (id: string, day: number, position: number) => {
      setAppState((prev) => {
        const rv = prev.routeVisits.find((r) => r.id === id);
        if (!rv) return prev;
        const sameDay = prev.routeVisits
          .filter((r) => r.routeId === rv.routeId && r.day === day)
          .sort((a, b) => a.position - b.position)
          .filter((r) => r.id !== id);
        sameDay.splice(Math.min(position, sameDay.length), 0, rv);
        const updated = sameDay.map((r, i) => ({ ...r, day, position: i }));
        const map = new Map(updated.map((r) => [r.id, r]));
        const routeVisits = prev.routeVisits.map((r) => map.get(r.id) ?? r);
        if (checarGerirRota()) {
          void supabase.from("route_visits").upsert(updated.map((r) => rvToRow(r)));
        }
        return { ...prev, routeVisits };
      });
    },
    [setAppState],
  );

  const removeRouteVisit = useCallback(
    (id: string) => {
      setAppState((prev) => ({
        ...prev,
        routeVisits: prev.routeVisits.filter((r) => r.id !== id),
        // mantém o histórico da visita, apenas desvinculando do item removido
        visits: prev.visits.map((v) => (v.routeVisitId === id ? { ...v, routeVisitId: null } : v)),
      }));
      if (!checarGerirRota()) return;
      void supabase
        .from("route_visits")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("remover cliente da rota:", error.message);
            toast.error("Não foi possível remover o cliente da rota", { description: error.message });
          }
        });
    },
    [setAppState],
  );

  const addRouteVisit = useCallback(
    (route: WeeklyRoute, clientId: string, day: number) => {
      const routeId = route.id;
      setAppState((prev) => {
        // não permite incluir o mesmo cliente mais de uma vez NO MESMO dia
        const jaExiste = prev.routeVisits.some(
          (r) => r.routeId === routeId && r.clientId === clientId && r.day === day,
        );
        if (jaExiste) {
          toast.error("Este cliente já está incluído neste dia da rota.");
          return prev;
        }
        const maxPos = prev.routeVisits
          .filter((r) => r.routeId === routeId && r.day === day)
          .reduce((m, r) => Math.max(m, r.position), -1);
        const nv: RouteVisit = {
          id: `rv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          routeId,
          clientId,
          day,
          position: maxPos + 1,
          estTravelMin: 0,
          estVisitMin: prev.settings.visitTimeMin,
          status: "pendente",
        };
        if (!uidRef.current) {
          toast.error("Faça login para adicionar visitas à rota.");
          return { ...prev, routeVisits: [...prev.routeVisits, nv] };
        }
        void (async () => {
          // a rota é garantida na nuvem antes da visita (evita chave estrangeira);
          // o vendedor já tem a rota publicada, então só insere o item
          if (checarGerirRota()) {
            const { error: rErr } = await supabase.from("weekly_routes").upsert(routeToRow(route));
            if (rErr) {
              console.error("garantir rota:", rErr.message);
              toast.error("Não foi possível salvar a rota antes da visita", { description: rErr.message });
              return;
            }
          }
          const { error: vErr } = await supabase.from("route_visits").upsert(rvToRow(nv));
          if (vErr) {
            console.error("salvar visita:", vErr.message);
            toast.error("Não foi possível salvar a visita do cliente", { description: vErr.message });
          }
        })();
        return { ...prev, routeVisits: [...prev.routeVisits, nv] };
      });
    },
    [setAppState],
  );

  const deleteRoute = useCallback((routeId: string) => {
    setAppState((prev) => ({
      ...prev,
      routes: prev.routes.filter((r) => r.id !== routeId),
      routeVisits: prev.routeVisits.filter((r) => r.routeId !== routeId),
    }));
    if (!checarGerirRota()) return;
    void (async () => {
      const { error: dErr } = await supabase.from("route_visits").delete().eq("route_id", routeId);
      const { error: rErr } = await supabase.from("weekly_routes").delete().eq("id", routeId);
      if (dErr || rErr) {
        console.error("excluir rota:", dErr?.message ?? rErr?.message);
        toast.error("Não foi possível excluir a rota", {
          description: (dErr ?? rErr)?.message,
        });
      }
    })();
  }, [setAppState]);

  const publishRoute = useCallback(
    (routeId: string) => {
      if (!checarGerirRota()) {
        toast.error("Sem permissão para publicar. Peça a liberação ao coordenador.");
        return;
      }
      const target = state.routes.find((r) => r.id === routeId);
      const weekStart = target?.weekStart;
      void (async () => {
        // confirma que as visitas realmente estão salvas no banco antes de publicar
        const { count, error: cErr } = await supabase
          .from("route_visits")
          .select("id", { count: "exact", head: true })
          .eq("route_id", routeId);
        if (cErr) {
          console.error("verificar visitas:", cErr.message);
          toast.error("Não foi possível verificar a rota", { description: cErr.message });
          return;
        }
        if (!count) {
          toast.error("Nenhuma visita salva para publicar.", {
            description:
              "Adicione os clientes na rota e aguarde a confirmação de cada um (se algum aviso de erro aparecer, me avise).",
          });
          return;
        }
        // publicar "assume" a semana: outras rotas publicadas da mesma semana voltam a rascunho,
        // para coordenador e vendedor sempre verem a mesma rota
        const otherPublished = weekStart
          ? state.routes.filter(
              (r) => r.weekStart === weekStart && r.id !== routeId && r.status === "publicada",
            )
          : [];
        if (otherPublished.length > 0) {
          const { error: demErr } = await supabase
            .from("weekly_routes")
            .update({ status: "rascunho" })
            .in("id", otherPublished.map((r) => r.id));
          if (demErr) {
            console.error("rebaixar rota anterior:", demErr.message);
            toast.error("Não foi possível substituir a rota publicada anterior", { description: demErr.message });
            return;
          }
        }
        const { error } = await supabase
          .from("weekly_routes")
          .update({ status: "publicada" })
          .eq("id", routeId);
        if (error) {
          console.error("publicar rota:", error.message);
          toast.error("Não foi possível publicar a rota", { description: error.message });
          return;
        }
        setAppState((prev) => {
          const demoteIds = new Set(otherPublished.map((r) => r.id));
          return {
            ...prev,
            routes: prev.routes.map((r) =>
              r.id === routeId
                ? { ...r, status: "publicada" as const }
                : demoteIds.has(r.id)
                  ? { ...r, status: "rascunho" as const }
                  : r,
            ),
          };
        });
        toast.success(`Rota publicada para o vendedor com ${count} visita(s).`);
      })();
    },
    [setAppState, state.routes],
  );

  /** sobe uma foto (base64) para o bucket e devolve a URL pública */
  const uploadPhoto = useCallback(async (path: string, dataUrl: string): Promise<string | null> => {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const { error } = await supabase.storage.from("visitas").upload(path, blob, {
        contentType: "image/jpeg",
        upsert: true,
      });
      if (error) return null;
      const { data } = supabase.storage.from("visitas").getPublicUrl(path);
      return data.publicUrl;
    } catch {
      return null;
    }
  }, []);

  const uploadVisitPhoto = useCallback(
    (visit: Visit, dataUrl: string) => uploadPhoto(`${visit.clientId}/${visit.id}.jpg`, dataUrl),
    [uploadPhoto],
  );

  const uploadVisitPhotos = useCallback(
    async (visit: Visit, dataUrls: string[]): Promise<string[]> => {
      const urls: string[] = [];
      for (let i = 0; i < dataUrls.length; i++) {
        const url = await uploadVisitPhoto({ ...visit, id: `${visit.id}-${i}` }, dataUrls[i]);
        if (url) urls.push(url);
      }
      return urls;
    },
    [uploadVisitPhoto],
  );

  /**
   * Anexa na visita as fotos que já subiram para o storage, com novas tentativas.
   * Confirma que a linha foi realmente alterada — sem isso uma falha de rede passaria batido.
   */
  const attachVisitPhotos = useCallback(async (visitId: string, urls: string[]) => {
    const esperas = [0, 1500, 4000];
    for (const espera of esperas) {
      if (espera) await new Promise((r) => setTimeout(r, espera));
      const { data, error } = await supabase
        .from("visits")
        .update({ photo_url: urls[0] ?? null, photos: urls })
        .eq("id", visitId)
        .select("id");
      if (!error && data && data.length > 0) return true;
      if (error) console.warn("anexar fotos à visita:", error.message);
    }
    return false;
  }, []);

  /** guarda as fotos que não anexaram para tentar de novo quando a conexão voltar */
  const enqueuePendingPhotos = useCallback((visitId: string, urls: string[]) => {
    const pendentes = loadPendingPhotos().filter((p) => p.visitId !== visitId);
    pendentes.push({ visitId, urls });
    savePendingPhotos(pendentes);
  }, []);

  /** tenta anexar de novo as fotos pendentes (ao entrar no app e ao voltar a conexão) */
  const flushPendingPhotos = useCallback(async () => {
    const pendentes = loadPendingPhotos();
    if (pendentes.length === 0) return;
    const anexadas: PendingPhoto[] = [];
    const restantes: PendingPhoto[] = [];
    for (const item of pendentes) {
      const ok = await attachVisitPhotos(item.visitId, item.urls);
      (ok ? anexadas : restantes).push(item);
    }
    savePendingPhotos(restantes);
    if (anexadas.length === 0) return;
    setAppState((prev) => ({
      ...prev,
      visits: prev.visits.map((v) => {
        const anexada = anexadas.find((a) => a.visitId === v.id);
        return anexada
          ? {
              ...v,
              photos: anexada.urls,
              photoUrl: anexada.urls[0] ?? null,
              photoData: anexada.urls[0],
            }
          : v;
      }),
    }));
    toast.success(`${anexadas.length} visita(s) ficaram com as fotos anexadas agora.`);
  }, [attachVisitPhotos, setAppState]);

  /** tenta salvar de novo as anotações de prospecção que ficaram pendentes */
  const flushPendingNotes = useCallback(async () => {
    const pendentes = loadPendingNotes();
    if (pendentes.length === 0) return;
    const restantes: PendingNote[] = [];
    let salvas = 0;
    for (const item of pendentes) {
      const { error } = await supabase.from(item.tabela).insert(item.row);
      if (error) restantes.push(item);
      else salvas += 1;
    }
    savePendingNotes(restantes);
    if (salvas > 0) toast.success(`${salvas} informação(ões) de prospecção foram salvas agora.`);
  }, []);

  /* ---------- fotos e anotações pendentes: tenta ao entrar no app e quando a conexão volta ---------- */
  useEffect(() => {
    if (!user) return;
    void flushPendingPhotos();
    void flushPendingNotes();
    const aoVoltarConexao = () => {
      void flushPendingPhotos();
      void flushPendingNotes();
    };
    window.addEventListener("online", aoVoltarConexao);
    return () => window.removeEventListener("online", aoVoltarConexao);
  }, [user, flushPendingPhotos, flushPendingNotes]);

  const addVisit = useCallback(
    (visit: Visit, opts?: { uploadPhoto?: boolean }) => {
      const localDate = toLocalDateKey(visit.visitedAt);
      setAppState((prev) => {
        const clients =
          visit.status === "realizada"
            ? prev.clients.map((c) => (c.id === visit.clientId ? applyLastVisitDate(c, localDate) : c))
            : prev.clients;
        return { ...prev, visits: [visit, ...prev.visits], clients };
      });
      if (!uidRef.current) return;
      void (async () => {
        // 1) grava a VISITA primeiro (sem as fotos) — assim uma falha no upload
        //    de foto nunca impede o registro da visita
        const semFotos: Visit = {
          ...visit,
          photos: null,
          photoUrl: null,
          photoData: undefined,
          photoDataList: undefined,
        };
        const { error } = await supabase.from("visits").insert(visitToRow(semFotos));
        if (error) {
          console.error("falha ao salvar visita:", error.message);
          toast.error("Não foi possível salvar a visita", {
            description: `${error.message} — tente registrar novamente.`,
          });
          return;
        }

        // visita registrada: limpa um eventual agendamento deste cliente
        const clienteAtual = state.clients.find((c) => c.id === visit.clientId);
        if (clienteAtual?.visitaAgendada) {
          await supabase.from("clients").update({ visita_agendada: null }).eq("id", visit.clientId);
          setAppState((prev) => ({
            ...prev,
            clients: prev.clients.map((c) =>
              c.id === visit.clientId ? { ...c, visitaAgendada: null } : c,
            ),
          }));
        }

        // 2) agora sobe as fotos e completa o registro (se falhar, a visita já está salva)
        const list = visit.photoDataList?.length
          ? visit.photoDataList
          : visit.photoData
            ? [visit.photoData]
            : [];
        const uploaded = opts?.uploadPhoto
          ? await uploadVisitPhotos(visit, list.filter((d) => d.startsWith("data:")))
          : [];
        if (uploaded.length) {
          const synced: Visit = {
            ...visit,
            photos: uploaded,
            photoUrl: uploaded[0] ?? null,
            photoData: uploaded[0],
            photoDataList: undefined,
          };
          const anexado = await attachVisitPhotos(visit.id, uploaded);
          if (anexado) {
            setAppState((prev) => ({
              ...prev,
              visits: prev.visits.map((v) => (v.id === visit.id ? synced : v)),
            }));
          } else {
            enqueuePendingPhotos(visit.id, uploaded);
            toast.warning("As fotos foram enviadas, mas não anexaram à visita.", {
              description: "Vamos tentar de novo automaticamente quando a conexão voltar.",
            });
          }
        }
      })();
    },
    [setAppState, state.clients, uploadVisitPhotos, attachVisitPhotos, enqueuePendingPhotos],
  );

  /**
   * Vendedor registra uma "visita prospecção": cria o cliente novo (marcado como
   * prospecção), inclui na rota do dia e salva a visita — tudo chega em tempo
   * real ao coordenador (cliente, item da rota e visita).
   */
  const registerProspectVisit = useCallback(
    (args: ProspectVisitInput) => {
      const clientId = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const rvId = `rv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const novo: Client = {
        id: clientId,
        name: args.nome.trim() || "Prospecção",
        segment: args.segmento?.trim() ?? "",
        segmentoComercial: args.segmentoComercial?.trim() || null,
        address: args.endereco?.trim() ?? "",
        city: args.cidade?.trim() ?? "",
        state: "SP",
        active: true,
        total2025: 0,
        total2026: 0,
        avgMonthly: 0,
        tier: "D",
        freqMonth: 1,
        isProspecao: true,
        visitaAgendada: args.visitaAgendada || null,
        contato: args.contato?.trim() || null,
        responsavel: args.responsavel?.trim() || null,
        prospeccaoStatus: "em_negociacao",
        obs: args.obs?.trim() || undefined,
        lastCollectAt: null,
        lastVisitAt: null,
        lat: args.clientLat ?? null,
        lng: args.clientLng ?? null,
        geocodeStatus: args.clientLat != null && args.clientLng != null ? "ok" : "pendente",
      };
      const withRoute = !!args.routeId;
      const pos = withRoute
        ? state.routeVisits.filter((rv) => rv.routeId === args.routeId && rv.day === args.day).length
        : 0;
      const rv: RouteVisit = {
        id: rvId,
        routeId: args.routeId ?? "",
        clientId,
        day: args.day,
        position: pos,
        estTravelMin: 0,
        estVisitMin: state.settings.visitTimeMin,
        status: "concluida",
      };
      const visit: Visit = {
        id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        routeVisitId: withRoute ? rvId : null,
        clientId,
        visitedAt: nowIso,
        status: args.status,
        resultComments: args.comments.trim(),
        nextActions: args.nextActions.trim(),
        gpsLat: args.gpsLat ?? null,
        gpsLng: args.gpsLng ?? null,
        gpsAccuracyM: args.gpsAccuracyM ?? null,
        distanceFromClientM: null,
        withinRadius: true,
        photoData: args.photoData,
        photoDataList: args.photoDataList,
      };
      setAppState((prev) => ({
        ...prev,
        clients: [...prev.clients, novo],
        routeVisits: withRoute ? [...prev.routeVisits, rv] : prev.routeVisits,
        visits: [visit, ...prev.visits],
      }));
      if (!uidRef.current) return;
      void (async () => {
        const { error: cErr } = await supabase.from("clients").insert(clientToRow(novo));
        if (cErr) {
          console.error("criar prospecção:", cErr.message);
          toast.error("Não foi possível salvar a prospecção", { description: cErr.message });
          return;
        }
        if (withRoute) {
          const { error: rErr } = await supabase.from("route_visits").insert(rvToRow(rv));
          if (rErr) {
            console.error("incluir prospecção na rota:", rErr.message);
            toast.error("Não foi possível incluir a prospecção na rota", { description: rErr.message });
          }
        }
        // 1) visita primeiro (sem fotos), para não perder o registro
        const { error: vErr } = await supabase
          .from("visits")
          .insert(visitToRow({ ...visit, photos: null, photoUrl: null, photoData: undefined }));
        if (vErr) {
          console.error("salvar visita prospecção:", vErr.message);
          toast.error("Não foi possível salvar a visita", { description: vErr.message });
          return;
        }
        // 2) depois as fotos
        const lista = args.photoDataList?.length
          ? args.photoDataList
          : args.photoData
            ? [args.photoData]
            : [];
        const uploaded = await uploadVisitPhotos(visit, lista.filter((d) => d.startsWith("data:")));
        if (uploaded.length) {
          const synced: Visit = {
            ...visit,
            photos: uploaded,
            photoUrl: uploaded[0] ?? null,
            photoData: uploaded[0],
            photoDataList: undefined,
          };
          const anexado = await attachVisitPhotos(visit.id, uploaded);
          if (anexado) {
            setAppState((prev) => ({
              ...prev,
              visits: prev.visits.map((v) => (v.id === visit.id ? synced : v)),
            }));
          } else {
            enqueuePendingPhotos(visit.id, uploaded);
            toast.warning("As fotos foram enviadas, mas não anexaram à visita.", {
              description: "Vamos tentar de novo automaticamente quando a conexão voltar.",
            });
          }
        }
      })();
    },
    [setAppState, state.routeVisits, state.settings, uploadVisitPhotos, attachVisitPhotos, enqueuePendingPhotos],
  );

  /** finaliza a prospecção (fechado ou proposta recusada) — trava depois de decidido */
  const setProspeccaoStatus = useCallback(
    (clientId: string, status: "fechado" | "proposta_recusada", justificativa?: string) => {
      const target = state.clients.find((c) => c.id === clientId);
      const current = target?.prospeccaoStatus ?? "em_negociacao";
      if (current === "fechado" || current === "proposta_recusada") {
        toast.error("Esta prospecção já foi finalizada e não pode mais ser alterada.");
        return;
      }
      if (status === "proposta_recusada" && !justificativa?.trim()) {
        toast.error("Escreva a justificativa para marcar a proposta como recusada.");
        return;
      }
      const texto =
        status === "proposta_recusada" ? justificativa!.trim() : target?.prospeccaoJustificativa ?? null;
      // fechado = virou cliente: sai da prospecção e entra na lista de clientes ativos
      const virouCliente = status === "fechado";
      setAppState((prev) => ({
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === clientId
            ? {
                ...c,
                prospeccaoStatus: status,
                prospeccaoJustificativa: texto,
                isProspecao: virouCliente ? false : c.isProspecao,
                active: virouCliente ? true : c.active,
              }
            : c,
        ),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("clients")
        .update({
          prospeccao_status: status,
          prospeccao_justificativa: texto,
          ...(virouCliente ? { is_prospecao: false, active: true } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", clientId)
        .then(({ error }) => {
          if (error) {
            console.error("atualizar prospecção:", error.message);
            toast.error("Não foi possível atualizar a prospecção", { description: error.message });
          } else {
            toast.success(
              virouCliente
                ? "Prospecção fechada — o cliente entrou na lista de clientes ativos."
                : "Proposta recusada registrada.",
            );
          }
        });
    },
    [setAppState, state.clients],
  );

  const updateVisit = useCallback(
    (id: string, patch: Partial<Visit>) => {
      setAppState((prev) => {
        const visits = prev.visits.map((v) => (v.id === id ? { ...v, ...patch } : v));
        const changed = visits.find((v) => v.id === id);
        if (changed && uidRef.current) {
          void supabase
            .from("visits")
            .update({
              status: changed.status,
              result_comments: changed.resultComments,
              next_actions: changed.nextActions,
              visited_at: changed.visitedAt,
              within_radius: changed.withinRadius,
              gps_lat: changed.gpsLat,
              gps_lng: changed.gpsLng,
              gps_accuracy_m: changed.gpsAccuracyM,
              distance_from_client_m: changed.distanceFromClientM,
            })
            .eq("id", id);
        }
        return { ...prev, visits };
      });
    },
    [setAppState],
  );

  const deleteVisit = useCallback((id: string) => {
    setAppState((prev) => {
      const target = prev.visits.find((v) => v.id === id);
      const rv = target?.routeVisitId ? prev.routeVisits.find((r) => r.id === target.routeVisitId) : undefined;
      if (uidRef.current && target) {
        void (async () => {
          const { error } = await supabase.from("visits").delete().eq("id", id);
          if (error) {
            console.error("excluir visita:", error.message);
            toast.error("Não foi possível excluir a visita", { description: error.message });
            return;
          }
          // se a visita era de um item da rota concluído, volta o item para pendente
          if (rv && rv.status !== "pendente") {
            await supabase.from("route_visits").update({ status: "pendente" }).eq("id", rv.id);
            setAppState((p) => ({
              ...p,
              routeVisits: p.routeVisits.map((x) =>
                x.id === rv.id ? { ...x, status: "pendente" as const } : x,
              ),
            }));
          }
        })();
      }
      return { ...prev, visits: prev.visits.filter((v) => v.id !== id) };
    });
  }, [setAppState]);

  const markRouteVisitStatus = useCallback(
    (routeVisitId: string, status: RouteVisit["status"], reason?: string) => {
      setAppState((prev) => {
        const routeVisits = prev.routeVisits.map((rv) =>
          rv.id === routeVisitId ? { ...rv, status } : rv,
        );
        const changed = routeVisits.find((rv) => rv.id === routeVisitId);
        if (!changed) return { ...prev, routeVisits };

        // registra também uma "visita não realizada" (com justificativa) para o coordenador ver em Visitas
        const notDone = prev.visits.find(
          (v) => v.routeVisitId === routeVisitId && v.status === "nao_realizada",
        );
        if (status === "nao_realizada" && !notDone) {
          const nv: Visit = {
            id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            routeVisitId,
            clientId: changed.clientId,
            visitedAt: new Date().toISOString(),
            status: "nao_realizada",
            resultComments: reason ?? "",
            nextActions: "",
            gpsLat: null,
            gpsLng: null,
            gpsAccuracyM: null,
            distanceFromClientM: null,
            withinRadius: true,
          };
          // primeiro o registro de visita; depois o status da rota (o gatilho no banco
          // cria o registro caso o app não consiga — nunca duplica)
          if (uidRef.current) {
            void supabase
              .from("visits")
              .insert(visitToRow(nv))
              .then(({ error }) => {
                if (error) console.warn("registrar visita não realizada:", error.message);
              });
            upsertRv(changed);
          }
          return { ...prev, routeVisits, visits: [nv, ...prev.visits] };
        }
        if (status !== "nao_realizada" && notDone) {
          // ao reabrir ou concluir de verdade, remove o registro de "não realizada"
          if (uidRef.current) {
            void supabase.from("visits").delete().eq("id", notDone.id);
            upsertRv(changed);
          }
          return { ...prev, routeVisits, visits: prev.visits.filter((v) => v.id !== notDone.id) };
        }
        if (uidRef.current) upsertRv(changed);
        return { ...prev, routeVisits };
      });
    },
    [setAppState, upsertRv],
  );

  /** lista os usuários do app (nome e papel) */
  const listProfiles = useCallback(async () => {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, role")
      .order("created_at");
    if (error) {
      console.warn("listar usuários:", error.message);
      return [];
    }
    return (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        fullName: (row.full_name as string) ?? "",
        role: (row.role as Role) ?? "vendedor",
      };
    });
  }, []);

  /** define o papel de um usuário (só o coordenador consegue) */
  const setUserRole = useCallback(async (id: string, newRole: Role) => {
    const { error } = await supabase.from("profiles").update({ role: newRole }).eq("id", id);
    return error ? error.message : null;
  }, []);

  /**
   * Concede ou revoga uma liberação temporária de um usuário (só o coordenador).
   * Serve para dar acesso pontual a um vendedor e bloquear depois.
   */
  const setPermissao = useCallback(
    async (userId: string, patch: { editarClientes?: boolean; gerirRota?: boolean; atualizarPlanilha?: boolean }) => {
      const atual = permissoesRef.current.find((p) => p.userId === userId);
      const registro: PermissaoUsuario = {
        userId,
        editarClientes: patch.editarClientes ?? atual?.editarClientes ?? false,
        gerirRota: patch.gerirRota ?? atual?.gerirRota ?? false,
        atualizarPlanilha: patch.atualizarPlanilha ?? atual?.atualizarPlanilha ?? false,
        atualizadoEm: new Date().toISOString(),
      };
      const { error } = await supabase.from("user_permissoes").upsert(
        {
          user_id: userId,
          editar_clientes: registro.editarClientes,
          gerir_rota: registro.gerirRota,
          atualizar_planilha: registro.atualizarPlanilha,
          atualizado_em: registro.atualizadoEm,
          atualizado_por: uidRef.current,
        },
        { onConflict: "user_id" },
      );
      if (error) return error.message;
      setPermissoes((lista) =>
        lista.some((p) => p.userId === userId)
          ? lista.map((p) => (p.userId === userId ? registro : p))
          : [...lista, registro],
      );
      return null;
    },
    [],
  );

  /* ---------- alertas manuais (coordenador e vendedor) ---------- */

  /** registra um alerta para qualquer cliente, mesmo sem ter feito a visita */
  const addAlert = useCallback(
    (clientId: string, motivo: string, photoData?: string) => {
      const texto = motivo.trim();
      if (!texto) {
        toast.error("Escreva o motivo do alerta.");
        return;
      }
      const id = `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const novo: ClientAlert = {
        id,
        clientId,
        motivo: texto,
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        photoUrl: photoData ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({ ...prev, alerts: [novo, ...prev.alerts] }));
      if (!uidRef.current) return;
      void (async () => {
        // a foto é opcional: sobe antes (se houver) e o alerta é gravado de qualquer forma
        const url =
          photoData && photoData.startsWith("data:")
            ? await uploadPhoto(`${clientId}/alerta-${id}.jpg`, photoData)
            : null;
        const { error } = await supabase.from("client_alerts").insert({
          id,
          client_id: clientId,
          motivo: texto,
          created_by: uidRef.current,
          created_by_name: novo.createdByName,
          photo_url: url,
        });
        if (error) {
          console.error("registrar alerta:", error.message);
          toast.error("Não foi possível salvar o alerta", { description: error.message });
          return;
        }
        if (url) {
          setAppState((prev) => ({
            ...prev,
            alerts: prev.alerts.map((a) => (a.id === id ? { ...a, photoUrl: url } : a)),
          }));
        }
        if (photoData && !url) {
          toast.warning("Alerta registrado, mas a foto não foi enviada.", {
            description: "Anexe a foto novamente se for necessário.",
          });
          return;
        }
        toast.success("Alerta registrado.");
      })();
    },
    [setAppState, uploadPhoto, user],
  );

  /** remove um alerta (quem criou ou o coordenador) */
  const deleteAlert = useCallback(
    (id: string) => {
      setAppState((prev) => ({ ...prev, alerts: prev.alerts.filter((a) => a.id !== id) }));
      if (!uidRef.current) return;
      void supabase
        .from("client_alerts")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir alerta:", error.message);
            toast.error("Não foi possível excluir o alerta", { description: error.message });
            return;
          }
          toast.success("Alerta removido.");
        });
    },
    [setAppState],
  );

  /* ---------- atividades extras do dia (viagem, manutenção, reunião…) ---------- */

  /** registra uma atividade do dia que não é visita a cliente */
  const addActivity = useCallback(
    (weekStart: string, day: number, titulo: string, obs: string, durationMin: number) => {
      const texto = titulo.trim();
      if (!texto) {
        toast.error("Escreva o que foi feito nessa atividade.");
        return;
      }
      const novo: RouteActivity = {
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        weekStart,
        day,
        titulo: texto,
        obs: obs.trim() || null,
        durationMin: Math.max(0, Math.round(durationMin) || 0),
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({ ...prev, activities: [...prev.activities, novo] }));
      if (!uidRef.current) return;
      void supabase
        .from("route_activities")
        .insert({
          id: novo.id,
          week_start: weekStart,
          day,
          titulo: texto,
          obs: novo.obs,
          duration_min: novo.durationMin,
          created_by: uidRef.current,
          created_by_name: novo.createdByName,
        })
        .then(({ error }) => {
          if (error) {
            console.error("registrar atividade:", error.message);
            toast.error("Não foi possível salvar a atividade", { description: error.message });
            return;
          }
          toast.success("Atividade registrada.");
        });
    },
    [setAppState, user],
  );

  /** remove uma atividade (quem criou ou o coordenador) */
  const deleteActivity = useCallback(
    (id: string) => {
      setAppState((prev) => ({ ...prev, activities: prev.activities.filter((a) => a.id !== id) }));
      if (!uidRef.current) return;
      void supabase
        .from("route_activities")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir atividade:", error.message);
            toast.error("Não foi possível excluir a atividade", { description: error.message });
            return;
          }
          toast.success("Atividade removida.");
        });
    },
    [setAppState],
  );

  /* ---------- condições de pagamento do cliente ---------- */

  /** cria ou atualiza uma condição de pagamento (coordenador ou quem edita clientes) */
  const saveClientPayment = useCallback(
    async (payment: ClientPayment) => {
      if (!uidRef.current) return "Faça login para salvar o pagamento.";
      // grava primeiro no banco: se o banco recusar, a tela não fica com a alteração
      const { error } = await supabase.from("client_payments").upsert({
        id: payment.id,
        client_id: payment.clientId,
        label: payment.label,
        valor_a_pagar: payment.valor || null,
        a_pagar_maquina: payment.maquina,
        tipo_servico: payment.servico,
        modalidade: payment.modalidade,
        base_calculo: payment.base ?? null,
        valor_unitario: payment.valorUnitario ?? null,
        direcao: payment.direcao ?? "pagar",
        condicao: payment.condicao ?? null,
        quantidade_antecipada: payment.quantidadeAntecipada ?? null,
        boleto_emissao: payment.boletoEmissao ?? null,
      });
      if (error) {
        console.error("salvar pagamento:", error.message);
        toast.error("Não foi possível salvar a condição de pagamento", { description: error.message });
        return error.message;
      }
      setAppState((prev) => ({
        ...prev,
        payments: prev.payments.some((p) => p.id === payment.id)
          ? prev.payments.map((p) => (p.id === payment.id ? payment : p))
          : [...prev.payments, payment],
      }));
      toast.success("Condição de pagamento atualizada.");
      return null;
    },
    [setAppState],
  );

  /** remove uma condição de pagamento (coordenador ou quem edita clientes) */
  const deleteClientPayment = useCallback(
    async (id: string): Promise<string | null> => {
      if (!uidRef.current) return "Faça login para excluir a condição de pagamento.";
      const { error } = await supabase.from("client_payments").delete().eq("id", id);
      if (error) {
        console.error("excluir pagamento:", error.message);
        toast.error("Não foi possível excluir a condição de pagamento", {
          description: error.message,
        });
        return error.message;
      }
      setAppState((prev) => ({ ...prev, payments: prev.payments.filter((p) => p.id !== id) }));
      return null;
    },
    [setAppState],
  );

  /* ---------- prospecção interna (ficha preenchida pela equipe) ---------- */

  /** registra uma prospecção interna */
  const addInternalProspect = useCallback(
    (dados: Omit<InternalProspect, "id" | "createdAt" | "createdBy" | "createdByName">) => {
      if (!dados.nome.trim()) {
        toast.error("Informe o nome do cliente.");
        return;
      }
      const novo: InternalProspect = {
        ...dados,
        id: `ip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({ ...prev, internalProspects: [novo, ...prev.internalProspects] }));
      if (!uidRef.current) return;
      void supabase
        .from("internal_prospects")
        .insert({
          id: novo.id,
          nome: novo.nome,
          cidade: novo.cidade || null,
          endereco: novo.endereco || null,
          contato: novo.contato || null,
          telefone: novo.telefone || null,
          segmento_comercial: novo.segmentoComercial || null,
          segmento_logistico: novo.segmentoLogistico || null,
          observacoes: novo.observacoes || null,
          visita_agendada: novo.visitaAgendada || null,
          created_by: uidRef.current,
          created_by_name: novo.createdByName,
        })
        .then(({ error }) => {
          if (error) {
            console.error("registrar prospecção interna:", error.message);
            toast.error("Não foi possível salvar a prospecção interna", { description: error.message });
            return;
          }
          toast.success("Prospecção interna registrada.");
        });
    },
    [setAppState, user],
  );

  /** remove uma prospecção interna (quem criou ou o coordenador) */
  const deleteInternalProspect = useCallback(
    (id: string) => {
      setAppState((prev) => ({
        ...prev,
        internalProspects: prev.internalProspects.filter((p) => p.id !== id),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("internal_prospects")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir prospecção interna:", error.message);
            toast.error("Não foi possível excluir a prospecção interna", { description: error.message });
            return;
          }
          toast.success("Prospecção interna removida.");
        });
    },
    [setAppState],
  );

  /** acrescenta uma anotação ao histórico de conversa da prospecção interna */
  const addInternalProspectNote = useCallback(
    (prospectId: string, texto: string) => {
      const conteudo = texto.trim();
      if (!conteudo) {
        toast.error("Escreva a informação que quer acrescentar.");
        return;
      }
      const nota: InternalProspectNote = {
        id: `ipn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        prospectId,
        texto: conteudo,
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({
        ...prev,
        internalProspectNotes: [...prev.internalProspectNotes, nota],
      }));
      if (!uidRef.current) return;
      const row = {
        id: nota.id,
        prospect_id: prospectId,
        texto: conteudo,
        created_by: uidRef.current,
        created_by_name: nota.createdByName,
      };
      void supabase
        .from("internal_prospect_notes")
        .insert(row)
        .then(({ error }) => {
          if (error) {
            console.error("acrescentar informação:", error.message);
            enqueuePendingNote({ tabela: "internal_prospect_notes", row });
            toast.warning("Informação guardada no aparelho", {
              description:
                "Não conseguimos salvar agora — vamos tentar de novo automaticamente quando a conexão voltar.",
            });
            return;
          }
          toast.success("Informação acrescentada ao histórico.");
        });
    },
    [setAppState, user],
  );

  /** remove uma anotação do histórico (quem escreveu ou o coordenador) */
  const deleteInternalProspectNote = useCallback(
    (id: string) => {
      setAppState((prev) => ({
        ...prev,
        internalProspectNotes: prev.internalProspectNotes.filter((n) => n.id !== id),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("internal_prospect_notes")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir anotação:", error.message);
            toast.error("Não foi possível excluir a anotação", { description: error.message });
          }
        });
    },
    [setAppState],
  );

  /** agenda (ou desmarca) a visita a uma prospecção interna */
  const scheduleInternalVisit = useCallback(
    (id: string, data: string | null) => {
      setAppState((prev) => ({
        ...prev,
        internalProspects: prev.internalProspects.map((p) =>
          p.id === id ? { ...p, visitaAgendada: data } : p,
        ),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("internal_prospects")
        .update({ visita_agendada: data })
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("agendar visita:", error.message);
            toast.error("Não foi possível salvar o agendamento", { description: error.message });
            return;
          }
          toast.success(data ? "Visita agendada." : "Agendamento removido.");
        });
    },
    [setAppState],
  );

  /** acrescenta uma informação no histórico de conversa de uma prospecção do cliente */
  const addClientProspectNote = useCallback(
    (clientId: string, texto: string) => {
      const conteudo = texto.trim();
      if (!conteudo) {
        toast.error("Escreva a informação que quer acrescentar.");
        return;
      }
      const nota: ClientProspectNote = {
        id: `cpn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
        texto: conteudo,
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({
        ...prev,
        clientProspectNotes: [...prev.clientProspectNotes, nota],
      }));
      if (!uidRef.current) return;
      const row = {
        id: nota.id,
        client_id: clientId,
        texto: conteudo,
        created_by: uidRef.current,
        created_by_name: nota.createdByName,
      };
      void supabase
        .from("client_prospect_notes")
        .insert(row)
        .then(({ error }) => {
          if (error) {
            console.error("acrescentar informação:", error.message);
            enqueuePendingNote({ tabela: "client_prospect_notes", row });
            toast.warning("Informação guardada no aparelho", {
              description:
                "Não conseguimos salvar agora — vamos tentar de novo automaticamente quando a conexão voltar.",
            });
            return;
          }
          toast.success("Informação acrescentada ao histórico.");
        });
    },
    [setAppState, user],
  );

  /** remove uma informação do histórico (quem escreveu ou o coordenador) */
  const deleteClientProspectNote = useCallback(
    (id: string) => {
      setAppState((prev) => ({
        ...prev,
        clientProspectNotes: prev.clientProspectNotes.filter((n) => n.id !== id),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("client_prospect_notes")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir informação:", error.message);
            toast.error("Não foi possível excluir a informação", { description: error.message });
          }
        });
    },
    [setAppState],
  );

  /** observação na ficha do cliente: fica no histórico, com data e autor */
  const addClientNote = useCallback(
    (clientId: string, texto: string) => {
      const conteudo = texto.trim();
      if (!conteudo) {
        toast.error("Escreva a observação que quer registrar.");
        return;
      }
      const nota: ClientNote = {
        id: `cn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
        texto: conteudo,
        createdBy: uidRef.current,
        createdByName: user?.fullName ?? null,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({ ...prev, clientNotes: [nota, ...prev.clientNotes] }));
      if (!uidRef.current) return;
      void supabase
        .from("client_notes")
        .insert({
          id: nota.id,
          client_id: clientId,
          texto: conteudo,
          created_by: uidRef.current,
          created_by_name: nota.createdByName,
        })
        .then(({ error }) => {
          if (error) {
            console.error("registrar observação:", error.message);
            setAppState((prev) => ({
              ...prev,
              clientNotes: prev.clientNotes.filter((n) => n.id !== nota.id),
            }));
            toast.error("Não foi possível salvar a observação", { description: error.message });
            return;
          }
          toast.success("Observação registrada no histórico.");
        });
    },
    [setAppState, user],
  );

  /** remove uma observação do histórico (quem escreveu ou o coordenador) */
  const deleteClientNote = useCallback(
    (id: string) => {
      setAppState((prev) => ({
        ...prev,
        clientNotes: prev.clientNotes.filter((n) => n.id !== id),
      }));
      if (!uidRef.current) return;
      void supabase
        .from("client_notes")
        .delete()
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.error("excluir observação:", error.message);
            toast.error("Não foi possível excluir a observação", { description: error.message });
          }
        });
    },
    [setAppState],
  );

  /* ---------- backup / utilitários ---------- */

  const resetData = useCallback(() => {
    const base = emptyState();
    const clients = seedClients();
    const payments = seedPaymentsPLN();
    const next: AppState = {
      ...base,
      clients,
      payments,
      sessionRole: roleRef.current ?? "vendedor",
    };
    persistLocal(next);
    setState(next);
    if (canWriteClientData()) {
      void supabase.from("clients").upsert(clients.map((c) => clientToRow(c)));
      void supabase.from("client_payments").upsert(
        payments.map((p) => ({
          id: p.id,
          client_id: p.clientId,
          label: p.label,
          valor_a_pagar: p.valor || null,
          a_pagar_maquina: p.maquina,
          tipo_servico: p.servico,
          modalidade: p.modalidade,
          base_calculo: p.base ?? null,
          valor_unitario: p.valorUnitario ?? null,
          direcao: p.direcao ?? "pagar",
          condicao: p.condicao ?? null,
          quantidade_antecipada: p.quantidadeAntecipada ?? null,
          boleto_emissao: p.boletoEmissao ?? null,
        })),
      );
      void supabase.from("settings").upsert(settingsToRow(next.settings));
    }
  }, []);

  const exportData = useCallback(() => JSON.stringify(state), [state]);

  const importData = useCallback((json: string): string | null => {
    try {
      const parsed = JSON.parse(json) as AppState;
      if (!parsed || !Array.isArray(parsed.clients)) return "Arquivo inválido: estrutura não reconhecida.";
      setAppState({
        ...emptyState(),
        ...parsed,
        alerts: parsed.alerts ?? [],
        activities: parsed.activities ?? [],
        volumes: parsed.volumes ?? [],
        payments: parsed.payments ?? [],
        cadence: parsed.cadence ?? [],
        segmentHistory: parsed.segmentHistory ?? [],
        internalProspects: parsed.internalProspects ?? [],
        internalProspectNotes: parsed.internalProspectNotes ?? [],
        clientProspectNotes: parsed.clientProspectNotes ?? [],
        clientNotes: parsed.clientNotes ?? [],
        settings: { ...defaultSettings, ...parsed.settings },
      });
      if (canWriteClientData()) {
        persistClientsBatch(parsed.clients);
        void supabase.from("settings").upsert(settingsToRow({ ...defaultSettings, ...parsed.settings }));
      }
      return null;
    } catch {
      return "Arquivo inválido: não é um JSON válido.";
    }
  }, [setAppState, persistClientsBatch]);

  const geocodeAll = useCallback(
    async (onProgress: (done: number, total: number, current: string) => void) => {
      if (roleRef.current !== "coordenador" || !uidRef.current) {
        toast.error("Geocodificação disponível apenas para o coordenador.");
        return { ok: 0, failed: state.clients.length };
      }
      const pending = state.clients.filter((c) => c.lat == null || c.geocodeStatus !== "ok");
      let ok = 0;
      let failed = 0;
      for (let i = 0; i < pending.length; i++) {
        const c = pending[i];
        onProgress(i + 1, pending.length, c.name);
        const query = `${c.address}, ${c.city}, ${c.state}, Brasil`;
        let lat: number | null = null;
        let lng: number | null = null;
        let status: Client["geocodeStatus"] = "falha";
        const pos = await geocodificarEndereco(query);
        if (pos) {
          lat = pos.lat;
          lng = pos.lng;
          status = "ok";
          ok++;
        } else {
          failed++;
        }
        setAppState((prev) => ({
          ...prev,
          clients: prev.clients.map((x) =>
            x.id === c.id ? { ...x, geocodeStatus: status, lat, lng } : x,
          ),
        }));
        const { error } = await supabase
          .from("clients")
          .update({ lat, lng, geocode_status: status, updated_at: new Date().toISOString() })
          .eq("id", c.id);
        if (error) {
          console.warn("geocodificar/persistir cliente:", error.message);
          failed++;
        }
        if (i < pending.length - 1) {
          await new Promise((r) => setTimeout(r, 1100));
        }
      }
      return { ok, failed };
    },
    [state.clients, setAppState],
  );

  const storageUsageKb = (() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? Math.round(raw.length / 1024) : 0;
    } catch {
      return 0;
    }
  })();

  const value: DataContextValue = {
    state,
    user,
    role,
    authLoading,
    cloudReady,
    permissoes,
    podeEditarClientes:
      role === "coordenador" ||
      role === "vendedor" ||
      !!permissoes.find((p) => p.userId === user?.id)?.editarClientes,
    podeGerirRota:
      role === "coordenador" || !!permissoes.find((p) => p.userId === user?.id)?.gerirRota,
    setPermissao,
    signIn,
    signUp,
    signOut,
    resetData,
    exportData,
    importData,
    geocodeAll,
    updateClient,
    createClient,
    deleteClient,
    loadClientColetas,
    loadPaymentWeights,
    savePaymentWeight,
    carregarQuantidadesDoMes,
    carregarColetasDetalheDoMes,
    carregarPesosDoMes,
    carregarAtividades,
    criarAtividade,
    atualizarAtividade,
    atualizarComercial,
    marcarAtividadeRealizada,
    aprovarAtividade,
    recusarAtividade,
    carregarComentariosAtividade,
    adicionarComentarioAtividade,
    excluirAtividade,
    recarregarPlanilha,
    enviarAtualizacaoPlanilha,
    podeAtualizarPlanilha:
      role === "coordenador" || !!permissoes.find((p) => p.userId === user?.id)?.atualizarPlanilha,
    listProfiles,
    setUserRole,
    recomputeTiers,
    updateSettings,
    salvarMetaMes,
    salvarCacambas,
    salvarFila,
    salvarFaturamento,
    generateRoute,
    createEmptyWeekRoute,
    updateWeekRoute,
    saveRoutePlan,
    updateRouteVisit,
    moveRouteVisit,
    removeRouteVisit,
    addRouteVisit,
    deleteRoute,
    publishRoute,
    addVisit,
    registerProspectVisit,
    setProspeccaoStatus,
    updateVisit,
    deleteVisit,
    markRouteVisitStatus,
    addAlert,
    deleteAlert,
    addActivity,
    deleteActivity,
    saveClientPayment,
    deleteClientPayment,
    addInternalProspect,
    deleteInternalProspect,
    addInternalProspectNote,
    deleteInternalProspectNote,
    scheduleInternalVisit,
    addClientProspectNote,
    deleteClientProspectNote,
    addClientNote,
    deleteClientNote,
    storageUsageKb,
    lastSyncAt,
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
