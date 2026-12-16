import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Target } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useData } from "@/lib/DataContext";
import { diasUteisNoPeriodo, feriadosNoMes } from "@/lib/calendario";
import { metasDoMes } from "@/lib/metas";
import { formatDateBR, formatM3, formatNumero, mesLabel, toLocalDateKey } from "@/lib/geo";
import { indexarSegmentoHistorico, segmentoNaData } from "@/lib/segmentoHistorico";

/** grupos do acompanhamento: os tipos de cada segmento entram juntos */
const GRUPOS = [
  { chave: "rollon", label: "Rollon", prefixo: "Rollon", meta: "metaDiaRollon" as const },
  { chave: "poli", label: "Poli", prefixo: "Poli", meta: "metaDiaPoli" as const },
  { chave: "pap", label: "P. a Porta", prefixo: "Porta a Porta", meta: null },
  { chave: "terceiro", label: "Terceiro", prefixo: "Terceiro", meta: "metaDiaTerceiro" as const },
] as const;

type ChaveGrupo = (typeof GRUPOS)[number]["chave"];
type ValoresDia = Record<ChaveGrupo, number>;

/** cada coleta lançada no dia, com o cliente e o volume de entrada */
interface ColetaDoDia {
  clientId: string;
  nome: string;
  segmento: string;
  grupo: ChaveGrupo | null;
  volume: number;
  toneladas: number;
  trocas: number;
}

const DIA_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function grupoDoSegmento(segmento: string): ChaveGrupo | null {
  const seg = (segmento || "").trim();
  if (seg.startsWith("Rollon")) return "rollon";
  if (seg.startsWith("Poli")) return "poli";
  if (seg.startsWith("Porta a Porta")) return "pap";
  if (seg.startsWith("Terceiro")) return "terceiro";
  // outros segmentos não entram no acompanhamento
  return null;
}

const vazio = (): ValoresDia => ({ rollon: 0, poli: 0, pap: 0, terceiro: 0 });

/** cor da célula conforme o atingimento (verde ≥100%, âmbar ≥90%, vermelho abaixo) */
function classeCelula(valor: number, meta: number): string {
  if (meta <= 0) return "bg-muted/40 text-muted-foreground";
  const atingido = (valor / meta) * 100;
  if (atingido >= 100) return "bg-emerald-600 text-white";
  if (atingido >= 90) return "bg-amber-500 text-amber-950";
  return "bg-rose-600 text-white";
}

/** acompanhamento diário das metas por segmento logístico */
export default function MetaDiaria() {
  const { state, role, salvarMetaMes } = useData();
  const { settings, clients, volumes, metas: metasCadastradas } = state;
  const hoje = toLocalDateKey(new Date().toISOString());
  const [mes, setMes] = useState(hoje.slice(0, 7));
  const [porDia, setPorDia] = useState<Record<string, ValoresDia>>({});
  const [carregando, setCarregando] = useState(false);
  const [salvoEm, setSalvoEm] = useState<string | null>(null);
  /** toneladas por dia do mês (vem da planilha, quando informada) */
  const [toneladasDia, setToneladasDia] = useState<Record<string, number>>({});
  /** coletas de cada dia, abertas ao clicar no dia do calendário */
  const [detalhePorDia, setDetalhePorDia] = useState<Record<string, ColetaDoDia[]>>({});
  const [diaAberto, setDiaAberto] = useState<string | null>(null);
  const podeEditar = role === "coordenador";

  const inicio = `${mes}-01`;
  const [ano, numeroMes] = mes.split("-").map(Number);
  const ultimoDia = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
  const fim = `${mes}-${String(ultimoDia).padStart(2, "0")}`;
  const emAndamento = mes === hoje.slice(0, 7);

  // metas do mês escolhido: cada mês tem as suas, editar aqui não muda os outros
  const metas = metasDoMes(metasCadastradas, mes, settings);
  const metaDiaTotal = metas.total;
  const salvarMetaDoMes = (patch: Partial<{ rollon: number; poli: number; pap: number; terceiro: number }>) => {
    void salvarMetaMes({
      mes: inicio,
      rollon: metas.rollon,
      poli: metas.poli,
      pap: metas.pap,
      terceiro: metas.terceiro,
      ...patch,
    }).then((erro) => {
      if (erro) {
        toast.error("Não foi possível salvar as metas do mês", { description: erro });
        return;
      }
      setSalvoEm(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    });
  };
  /** meta diária de cada grupo (Porta a Porta só entra de outubro em diante) */
  const metaDoGrupo: Record<ChaveGrupo, number> = {
    rollon: metas.rollon,
    poli: metas.poli,
    pap: metas.pap,
    terceiro: metas.terceiro,
  };

  const segmentoPorCliente = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const c of clients) mapa.set(c.id, c.segment || "");
    return mapa;
  }, [clients]);

  const nomePorCliente = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const c of clients) mapa.set(c.id, c.name);
    return mapa;
  }, [clients]);

  // o segmento usado é o vigente na data da coleta (troca de segmento não mexe no passado)
  const indiceSegmentos = useMemo(
    () => indexarSegmentoHistorico(state.segmentHistory ?? []),
    [state.segmentHistory],
  );

  const carregar = useCallback(async () => {
    setCarregando(true);
    const { data, error } = await supabase
      .from("coletas")
      .select("client_id, collect_date, volume_m3, toneladas, trocas, segmento")
      .gte("collect_date", inicio)
      .lte("collect_date", fim);
    if (error) {
      console.error("acompanhamento diário:", error.message);
      setPorDia({});
      setDetalhePorDia({});
      setCarregando(false);
      return;
    }
    const acumulado: Record<string, ValoresDia> = {};
    const toneladas: Record<string, number> = {};
    const detalhe: Record<string, ColetaDoDia[]> = {};
    for (const linha of data ?? []) {
      const row = linha as Record<string, unknown>;
      const dia = String(row.collect_date ?? "").slice(0, 10);
      if (!dia) continue;
      const clientId = String(row.client_id ?? "");
      const volume = Number(row.volume_m3 ?? 0) || 0;
      const peso = Number(row.toneladas ?? 0) || 0;
      toneladas[dia] = (toneladas[dia] ?? 0) + peso;
      // coleta feita em outro segmento (exceção) conta no segmento informado
      const segmentoNaColeta = row.segmento
        ? String(row.segmento)
        : segmentoNaData(indiceSegmentos, clientId, dia, segmentoPorCliente.get(clientId) ?? "");
      const grupo = grupoDoSegmento(segmentoNaColeta);
      // dias com lançamento zerado não entram no detalhe (não houve volume de entrada)
      if (volume > 0) {
        const lista = detalhe[dia] ?? [];
        lista.push({
          clientId,
          nome: nomePorCliente.get(clientId) ?? "sem cadastro",
          segmento: segmentoNaColeta,
          grupo,
          volume,
          toneladas: peso,
          trocas: Math.max(1, Number(row.trocas ?? 1) || 1),
        });
        detalhe[dia] = lista;
      }
      if (!grupo) continue;
      const valores = acumulado[dia] ?? vazio();
      valores[grupo] += volume;
      acumulado[dia] = valores;
    }
    for (const lista of Object.values(detalhe)) {
      lista.sort((a, b) => b.volume - a.volume || a.nome.localeCompare(b.nome, "pt-BR"));
    }

    setPorDia(acumulado);
    setToneladasDia(toneladas);
    setDetalhePorDia(detalhe);
    setCarregando(false);
  }, [inicio, fim, segmentoPorCliente, nomePorCliente, indiceSegmentos]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const feriados = useMemo(() => new Set(feriadosNoMes(inicio)), [inicio]);

  /** dias do mês com marcação de dia útil (seg a sex, sem feriados) */
  const dias = useMemo(() => {
    const lista: Array<{
      dia: number;
      data: string;
      /** semana do calendário (segunda a sábado); domingo não entra em semana */
      semana: number | null;
      util: boolean;
      passado: boolean;
    }> = [];
    let semana = 0;
    for (let dia = 1; dia <= ultimoDia; dia++) {
      const data = `${mes}-${String(dia).padStart(2, "0")}`;
      const diaSemana = new Date(`${data}T00:00:00Z`).getUTCDay();
      // domingo não faz parte da semana de trabalho (a semana vai de segunda a sábado)
      if (diaSemana !== 0) {
        // começa semana 1 no primeiro dia do mês e uma nova semana em cada segunda-feira
        if (dia === 1 || diaSemana === 1) semana += 1;
      }
      lista.push({
        dia,
        data,
        semana: diaSemana === 0 ? null : semana,
        util: diaSemana >= 1 && diaSemana <= 5 && !feriados.has(data),
        passado: data <= hoje,
      });
    }
    return lista;
  }, [mes, ultimoDia, feriados, hoje]);

  /** clientes com volume no mês que não entram em nenhum segmento (cadastro a corrigir) */
  const semSegmento = useMemo(() => {
    const doMes = volumes.filter((v) => v.month === inicio && v.volumeM3 > 0);
    const porCliente = new Map<string, number>();
    const foraDoCadastro = new Map<string, number>();
    for (const v of doMes) {
      if (!v.clientId) {
        const nome = v.label ?? "sem cadastro";
        foraDoCadastro.set(nome, (foraDoCadastro.get(nome) ?? 0) + v.volumeM3);
      } else {
        porCliente.set(v.clientId, (porCliente.get(v.clientId) ?? 0) + v.volumeM3);
      }
    }
    const clientesSemGrupo = clients
      .filter((c) => porCliente.has(c.id) && !grupoDoSegmento(c.segment ?? ""))
      .map((c) => ({ nome: c.name, volume: porCliente.get(c.id) ?? 0 }));

    return [
      ...clientesSemGrupo,
      ...[...foraDoCadastro.entries()].map(([nome, volume]) => ({ nome, volume })),
    ].sort((a, b) => b.volume - a.volume);
  }, [volumes, clients, inicio]);

  const toneladasMes = Object.values(toneladasDia).reduce((acc, v) => acc + v, 0);

  const totalDoDia = (valores: ValoresDia | undefined) =>
    valores ? GRUPOS.reduce((acc, g) => acc + valores[g.chave], 0) : 0;

  const totalMes = useMemo(
    () => Object.values(porDia).reduce((acc, v) => acc + totalDoDia(v), 0),
    [porDia],
  );

  const porSegmento = useMemo(() => {
    const soma = vazio();
    for (const v of Object.values(porDia)) {
      for (const g of GRUPOS) soma[g.chave] += v[g.chave];
    }
    return soma;
  }, [porDia]);

  /** dias úteis já decorridos (para a média diária do mês em andamento) */
  const diasUteisMes = useMemo(
    () => diasUteisNoPeriodo(inicio, emAndamento ? hoje : fim),
    [inicio, fim, emAndamento, hoje],
  );

  /** dias úteis do mês inteiro (base da meta do mês) */
  const diasUteisTotais = useMemo(() => diasUteisNoPeriodo(inicio, fim), [inicio, fim]);

  /** meta do mês = metas diárias de cada segmento × dias úteis do mês */
  const metaMes = Math.round(metaDiaTotal * diasUteisTotais * 10) / 10;

  const pct = (valor: number, meta: number) => (meta > 0 ? Math.round((valor / meta) * 1000) / 10 : 0);

  const tom = (valor: number, meta: number): string => {
    const p = pct(valor, meta);
    if (p >= 100) return "text-primary";
    if (p >= 90) return "text-amber-600 dark:text-amber-400";
    return "text-destructive";
  };

  /** dias de cada semana, com o período para mostrar no cartão */
  const semanasDetalhadas = useMemo(() => {
    const mapa = new Map<number, { dias: typeof dias; valores: ValoresDia; diasUteis: number; total: number }>();
    for (const d of dias) {
      if (d.semana == null) continue;
      const item = mapa.get(d.semana) ?? { dias: [], valores: vazio(), diasUteis: 0, total: 0 };
      const valores = porDia[d.data] ?? vazio();
      for (const g of GRUPOS) item.valores[g.chave] += valores[g.chave];
      item.total += totalDoDia(valores);
      if (d.util && (!emAndamento || d.passado)) item.diasUteis += 1;
      item.dias.push(d);
      mapa.set(d.semana, item);
    }
    return [...mapa.entries()].sort((a, b) => a[0] - b[0]);
  }, [dias, porDia, emAndamento]);

  const mesAnterior = () => {
    const d = new Date(Date.UTC(ano, numeroMes - 2, 1));
    setMes(d.toISOString().slice(0, 7));
  };
  const mesSeguinte = () => {
    const d = new Date(Date.UTC(ano, numeroMes, 1));
    setMes(d.toISOString().slice(0, 7));
  };

  /** clientes e volumes do dia aberto no calendário */
  const coletasDoDia = diaAberto ? detalhePorDia[diaAberto] ?? [] : [];
  const totalDoDiaAberto = coletasDoDia.reduce((acc, c) => acc + c.volume, 0);
  const totalNosGrupos = coletasDoDia
    .filter((c) => c.grupo)
    .reduce((acc, c) => acc + c.volume, 0);
  const toneladasDoDiaAberto = coletasDoDia.reduce((acc, c) => acc + c.toneladas, 0);
  const cargasDoDiaAberto = coletasDoDia.reduce((acc, c) => acc + c.trocas, 0);
  const rotuloGrupo = (grupo: ChaveGrupo | null, segmento: string) =>
    grupo ? GRUPOS.find((g) => g.chave === grupo)?.label ?? segmento : segmento || "sem segmento";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Acompanhamento Meta</h1>
          <p className="text-sm text-muted-foreground">
            Volume coletado por dia e por semana, comparado com a meta de cada segmento
            {emAndamento && " (mês em andamento)"} · o total do mês fecha com o comparativo mensal ·
            clique no dia para ver os clientes e o volume de entrada
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" onClick={mesAnterior} title="Mês anterior">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-28 text-center text-sm font-semibold">{mesLabel(inicio)}</span>
          <Button variant="outline" size="icon" onClick={mesSeguinte} title="Próximo mês">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {carregando && <Loader2 className="ml-1 h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Total do mês</CardDescription>
            <CardTitle className="text-3xl">
              {formatM3(totalMes)} <span className="text-base font-normal text-muted-foreground">m³</span>
            </CardTitle>
            <p className={`text-xs font-medium ${tom(totalMes, metaMes)}`}>
              {pct(totalMes, metaMes)}% da meta de {formatM3(metaMes)} m³
            </p>
            <p className="text-xs text-muted-foreground">
              {diasUteisMes} {diasUteisMes === 1 ? "dia útil realizado" : "dias úteis realizados"} de{" "}
              {diasUteisTotais}
              {toneladasMes > 0 && (
                <span className="block">{formatM3(Math.round(toneladasMes * 10) / 10)} t de material</span>
              )}
            </p>
            {semSegmento.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {semSegmento.length} cliente{semSegmento.length === 1 ? "" : "s"} sem segmento:{" "}
                {formatM3(Math.round(semSegmento.reduce((acc, c) => acc + c.volume, 0) * 10) / 10)} m³
                fora dos grupos
              </p>
            )}
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 font-medium">
              <Target className="h-3.5 w-3.5 text-primary" /> Meta do mês
            </CardDescription>
            <CardTitle className="text-3xl">
              {formatM3(metaMes)} <span className="text-base font-normal text-muted-foreground">m³</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {formatM3(metaDiaTotal)} m³/dia × {diasUteisTotais} dias úteis
            </p>
            <p className="text-xs text-muted-foreground">
              faltam {formatM3(Math.max(0, metaMes - totalMes))} m³
            </p>
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Média por dia útil</CardDescription>
            <CardTitle className="text-3xl">
              {formatM3(diasUteisMes ? totalMes / diasUteisMes : 0)}{" "}
              <span className="text-base font-normal text-muted-foreground">m³</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">meta diária: {formatM3(metaDiaTotal)} m³</p>
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 font-medium">
              <Target className="h-3.5 w-3.5 text-primary" /> Meta do mês por segmento
            </CardDescription>
            <table className="mt-1 w-full table-fixed text-[11px]">
              <thead>
                <tr className="text-[9px] uppercase tracking-wide text-muted-foreground">
                  <th className="w-[38%] pb-0.5 text-left font-medium">Segmento</th>
                  <th className="w-[21%] pb-0.5 text-right font-medium">Meta</th>
                  <th className="w-[23%] pb-0.5 text-right font-medium">Real.</th>
                  <th className="w-[18%] pb-0.5 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: "Rollon", chave: "rollon" as const, dia: metas.rollon },
                  { label: "Poli", chave: "poli" as const, dia: metas.poli },
                  { label: "Terceiro", chave: "terceiro" as const, dia: metas.terceiro },
                  ...(metas.pap > 0
                    ? [{ label: "P. a Porta", chave: "pap" as const, dia: metas.pap }]
                    : []),
                ].map((item) => {
                  const meta = item.dia * diasUteisTotais;
                  const atual = porSegmento[item.chave];
                  return (
                    <tr key={item.label} title={`${item.label}: ${formatM3(item.dia)} m³ por dia útil`}>
                      <td className="whitespace-nowrap py-0.5 pr-1">
                        {item.label}
                        <span className="ml-1 text-[9px] text-muted-foreground">
                          {formatM3(item.dia)}/d
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-0.5 text-right tabular-nums text-muted-foreground">
                        {formatM3(meta)}
                      </td>
                      <td className="whitespace-nowrap py-0.5 text-right font-semibold tabular-nums">
                        {formatM3(atual)}
                      </td>
                      <td
                        className={`whitespace-nowrap py-0.5 text-right font-semibold tabular-nums ${tom(
                          atual,
                          meta,
                        )}`}
                      >
                        {pct(atual, meta)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="pt-1 text-[11px] text-muted-foreground">
              {diasUteisTotais} dias úteis · total {formatM3(metaMes)} m³
            </p>
          </CardHeader>
        </Card>
      </div>

      {/* metas por segmento */}
      <div className="card-soft p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">Metas por dia útil</span>
          <span className="text-xs text-muted-foreground">
            Editando {mesLabel(inicio)} · Rollon junta Rollon + Rollon/Carregamento na hora · Poli
            junta todos os Poli
            {salvoEm && (
              <span className="ml-1 font-medium text-primary">· metas de {mesLabel(inicio)} salvas {salvoEm}</span>
            )}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: "Rollon", chave: "rollon" as const, valor: metas.rollon, atual: porSegmento.rollon },
            { label: "Poli", chave: "poli" as const, valor: metas.poli, atual: porSegmento.poli },
            {
              label: "Terceiro",
              chave: "terceiro" as const,
              valor: metas.terceiro,
              atual: porSegmento.terceiro,
            },
            {
              label: "P. a Porta",
              chave: "pap" as const,
              valor: metas.pap,
              atual: porSegmento.pap,
            },
          ].map((item) => (
            <div key={item.label} className="space-y-1">
              <Label className="text-xs">{item.label} (m³/dia)</Label>
              {podeEditar ? (
                <Input
                  type="number"
                  step="0.5"
                  value={item.valor}
                  onChange={(e) =>
                    salvarMetaDoMes({ [item.chave]: Number(e.target.value) || 0 })
                  }
                />
              ) : (
                <p className="text-lg font-semibold">{formatM3(item.valor)}</p>
              )}
              <p className="text-[11px] text-muted-foreground">
                no mês: {formatM3(item.atual)} m³
              </p>
            </div>
          ))}
          <div className="space-y-1">
            <Label className="text-xs">Meta do mês (m³)</Label>
            <p className="text-lg font-semibold">{formatM3(metaMes)}</p>
            <p className="text-[11px] text-muted-foreground">
              {formatM3(metaDiaTotal)} m³/dia × {diasUteisTotais} dias úteis
            </p>
            <p className="text-[11px] text-muted-foreground">
              {metas.pap > 0
                ? `Porta a Porta: meta de ${formatM3(metas.pap)} m³/dia (${formatM3(
                    porSegmento.pap,
                  )} m³ no mês)`
                : `Porta a Porta: sem meta neste mês (${formatM3(porSegmento.pap)} m³ realizado)`}
            </p>
          </div>
        </div>
      </div>

      {/* uma semana por quadrante, no formato da planilha */}
      <div className="space-y-3">
        {semanasDetalhadas.map(([semana, dados]) => {
          const metaSemana = metaDiaTotal * dados.diasUteis;
          const atingido = pct(dados.total, metaSemana);
          const primeiro = dados.dias[0]?.data ?? "";
          const ultimo = dados.dias[dados.dias.length - 1]?.data ?? "";
          const periodo =
            primeiro && ultimo
              ? `${primeiro.slice(8, 10)}/${primeiro.slice(5, 7)} a ${ultimo.slice(8, 10)}/${ultimo.slice(5, 7)}`
              : "";
          return (
            <Card key={`semana-${semana}`} className="card-soft">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">Semana {semana}</CardTitle>
                    <CardDescription>
                      {periodo} · {dados.diasUteis} dia(s) útil(eis) · meta {formatM3(metaSemana)} m³
                    </CardDescription>
                  </div>
                  <Badge
                    className={
                      atingido >= 100
                        ? "bg-emerald-600 text-white"
                        : atingido >= 90
                          ? "bg-amber-500 text-amber-950"
                          : "bg-rose-600 text-white"
                    }
                  >
                    {atingido}% da meta da semana
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full min-w-[760px] border-collapse text-xs">
                  <thead>
                    <tr>
                      <th className="sticky left-0 z-10 bg-primary px-2 py-1.5 text-left font-semibold text-primary-foreground">
                        Segmento
                      </th>
                      {dados.dias.map((d) => (
                        <th
                          key={d.data}
                          className={`px-2 py-1.5 text-center font-semibold ${
                            d.util
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          <button
                            type="button"
                            className="block w-full cursor-pointer text-center hover:underline"
                            title="Ver os clientes e o volume de entrada deste dia"
                            onClick={() => setDiaAberto(d.data)}
                          >
                            {d.data.slice(8, 10)}/{d.data.slice(5, 7)}
                            <span className="block text-[9px] font-normal">
                              {DIA_SEMANA[new Date(`${d.data}T00:00:00Z`).getUTCDay()]}
                              {!d.util && (feriados.has(d.data) ? " · feriado" : "")}
                            </span>
                          </button>
                        </th>
                      ))}
                      <th className="bg-primary px-2 py-1.5 text-center font-semibold text-primary-foreground">
                        Total semana
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {GRUPOS.map((g) => {
                      const metaDia = metaDoGrupo[g.chave];
                      const metaTotal = metaDia * dados.diasUteis;
                      const valorTotal = dados.valores[g.chave];
                      return (
                        <tr key={g.chave} className="border-t">
                          <td className="sticky left-0 z-10 bg-card px-2 py-1 text-left font-medium">
                            {g.label}
                          </td>
                          {dados.dias.map((d) => {
                            const valor = (porDia[d.data] ?? vazio())[g.chave];
                            const meta = d.util ? metaDia : 0;
                            return (
                              <td
                                key={d.data}
                                className={`border-l px-1 py-1 text-center ${classeCelula(valor, meta)}`}
                              >
                                <span className="block font-semibold tabular-nums">
                                  {valor ? formatM3(valor) : "—"}
                                </span>
                                {meta > 0 && (
                                  <span className="block text-[10px] opacity-90">{pct(valor, meta)}%</span>
                                )}
                              </td>
                            );
                          })}
                          <td
                            className={`border-l px-1 py-1 text-center ${classeCelula(valorTotal, metaTotal)}`}
                          >
                            <span className="block font-semibold tabular-nums">
                              {formatM3(valorTotal)}
                            </span>
                            {metaTotal > 0 && (
                              <span className="block text-[10px] opacity-90">
                                {pct(valorTotal, metaTotal)}%
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="border-t bg-secondary/40 font-semibold">
                      <td className="sticky left-0 z-10 bg-secondary/40 px-2 py-1 text-left">
                        Total do dia
                      </td>
                      {dados.dias.map((d) => {
                        const valores = porDia[d.data] ?? vazio();
                        const total = totalDoDia(valores);
                        const meta = d.util ? metaDiaTotal : 0;
                        return (
                          <td
                            key={d.data}
                            className={`border-l px-1 py-1 text-center ${classeCelula(total, meta)}`}
                          >
                            <button
                              type="button"
                              className="block w-full cursor-pointer text-inherit hover:underline"
                              title="Ver os clientes e o volume de entrada deste dia"
                              onClick={() => setDiaAberto(d.data)}
                            >
                              <span className="block font-semibold tabular-nums">
                                {total ? formatM3(total) : "—"}
                              </span>
                              {meta > 0 && (
                                <span className="block text-[10px] opacity-90">{pct(total, meta)}%</span>
                              )}
                            </button>
                          </td>
                        );
                      })}
                      <td
                        className={`border-l px-1 py-1 text-center ${classeCelula(dados.total, metaSemana)}`}
                      >
                        <span className="block font-semibold tabular-nums">{formatM3(dados.total)}</span>
                        {metaSemana > 0 && (
                          <span className="block text-[10px] opacity-90">{atingido}%</span>
                        )}
                      </td>
                    </tr>
                    <tr className="text-[10px] text-muted-foreground">
                      <td className="sticky left-0 z-10 bg-card px-2 py-1 text-left">Meta do dia</td>
                      {dados.dias.map((d) => (
                        <td key={d.data} className="border-l px-1 py-1 text-center tabular-nums">
                          {d.util ? formatM3(metaDiaTotal) : "—"}
                        </td>
                      ))}
                      <td className="border-l px-1 py-1 text-center tabular-nums">
                        {formatM3(metaSemana)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <details className="card-soft p-3">
        <summary className="cursor-pointer select-none text-sm font-medium">
          Ver o mês dia a dia (detalhado por segmento)
        </summary>
        <div className="mt-3 overflow-x-auto">
        <Table className="[&_th]:whitespace-nowrap [&_th]:px-2 [&_th]:py-1.5 [&_td]:px-2 [&_td]:py-1 [&_thead_tr]:bg-primary [&_thead_th]:font-semibold [&_thead_th]:text-primary-foreground">
          <TableHeader>
            <TableRow>
              <TableHead>Dia</TableHead>
              <TableHead className="text-center">Sem.</TableHead>
              <TableHead className="text-center">Rollon</TableHead>
              <TableHead className="text-center">Poli</TableHead>
              <TableHead className="text-center">P. a Porta</TableHead>
              <TableHead className="text-center">Terceiro</TableHead>
              <TableHead className="text-center">Total dia</TableHead>
              <TableHead className="text-center">% meta dia</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dias.map((d) => {
              const valores = porDia[d.data] ?? vazio();
              const total = totalDoDia(valores);
              const metaDia = d.util ? metaDiaTotal : 0;
              return (
                <TableRow
                  key={d.data}
                  className={d.util ? "" : "bg-muted/40 text-muted-foreground"}
                >
                  <TableCell className="whitespace-nowrap font-medium">
                    <button
                      type="button"
                      className="cursor-pointer text-left text-inherit hover:underline"
                      title="Ver os clientes e o volume de entrada deste dia"
                      onClick={() => setDiaAberto(d.data)}
                    >
                      {d.dia} · {DIA_SEMANA[new Date(`${d.data}T00:00:00Z`).getUTCDay()]}
                      {!d.util && (
                        <span className="ml-1 text-[10px]">
                          ({feriados.has(d.data) ? "feriado" : "sem meta"})
                        </span>
                      )}
                    </button>
                  </TableCell>
                  <TableCell className="text-center text-xs text-muted-foreground">
                    {d.semana ? `S${d.semana}` : "—"}
                  </TableCell>
                  {GRUPOS.map((g) => {
                    const valor = valores[g.chave];
                    const meta = d.util ? metaDoGrupo[g.chave] : 0;
                    return (
                      <TableCell key={g.chave} className="text-center tabular-nums">
                        <span className="block font-medium">{valor ? formatM3(valor) : "—"}</span>
                        {valor > 0 && meta > 0 && (
                          <span className={`block text-[10px] ${tom(valor, meta)}`}>
                            {pct(valor, meta)}%
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-center font-semibold tabular-nums">
                    {total ? formatM3(total) : "—"}
                  </TableCell>
                  <TableCell className={`text-center tabular-nums ${metaDia ? tom(total, metaDia) : ""}`}>
                    {metaDia ? `${pct(total, metaDia)}%` : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>Total do mês</TableCell>
              {GRUPOS.map((g) => (
                <TableCell key={g.chave} className="text-center font-semibold tabular-nums">
                  {formatM3(porSegmento[g.chave])}
                </TableCell>
              ))}
              <TableCell className="text-center font-semibold tabular-nums">{formatM3(totalMes)}</TableCell>
              <TableCell className={`text-center font-semibold tabular-nums ${tom(totalMes, metaMes)}`}>
                {pct(totalMes, metaMes)}%
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
        </div>
      </details>

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Como a conta é feita</CardTitle>
          <CardDescription>
            Cada coleta da planilha entra no dia e no segmento do cliente. Rollon soma Rollon +
            Rollon/Carregamento na hora; Poli soma todos os tipos de Poli; Porta a Porta idem (com meta a
            partir de outubro/2026). O percentual abaixo de cada número é o atingimento do dia naquele
            segmento. Sábados, domingos e
            feriados nacionais não contam como dia útil, então as metas do dia e da semana só valem para os
            dias úteis. Volumes de outros segmentos não entram nesta tela.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline">Meta/dia: Rollon {formatM3(metas.rollon)}</Badge>
          <Badge variant="outline">Poli {formatM3(metas.poli)}</Badge>
          <Badge variant="outline">Terceiro {formatM3(metas.terceiro)}</Badge>
          {metas.pap > 0 && <Badge variant="outline">P. a Porta {formatM3(metas.pap)}</Badge>}
          <Badge variant="outline">Total {formatM3(metaDiaTotal)} m³/dia útil</Badge>
          <Badge variant="outline">Mês: {formatM3(metaMes)} m³</Badge>
        </CardContent>
      </Card>

      <Dialog open={diaAberto !== null} onOpenChange={(aberto) => !aberto && setDiaAberto(null)}>
        <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-2xl overflow-y-auto overscroll-contain">
          <DialogHeader>
            <DialogTitle>
              Clientes do dia {diaAberto ? formatDateBR(diaAberto) : ""}
            </DialogTitle>
            <DialogDescription>
              {coletasDoDia.length} {coletasDoDia.length === 1 ? "cliente" : "clientes"} ·{" "}
              {formatM3(totalDoDiaAberto)} m³ de entrada
              {toneladasDoDiaAberto > 0 && ` · ${formatNumero(toneladasDoDiaAberto)} t`}
              {cargasDoDiaAberto > coletasDoDia.length && ` · ${cargasDoDiaAberto} cargas`}
            </DialogDescription>
          </DialogHeader>

          {coletasDoDia.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma coleta lançada neste dia.
            </p>
          ) : (
            <div className="max-h-[55dvh] overflow-y-auto overscroll-contain rounded-md border">
              <Table className="[&_thead_tr]:bg-primary [&_thead_tr:hover]:bg-primary [&_thead_th]:h-8 [&_thead_th]:px-2 [&_thead_th]:py-1 [&_thead_th]:text-[11px] [&_thead_th]:font-semibold [&_thead_th]:uppercase [&_thead_th]:tracking-wide [&_thead_th]:text-primary-foreground [&_td]:px-2 [&_td]:py-1 [&_tbody_tr:nth-child(odd)]:bg-card [&_tbody_tr:nth-child(even)]:bg-muted/50 [&_tbody_tr:hover]:bg-muted/70 [&_tfoot_tr]:bg-muted [&_tfoot_td]:py-1.5">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Segmento</TableHead>
                    <TableHead className="text-right">Volume</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {coletasDoDia.map((c, i) => {
                    const extras = [
                      c.trocas > 1 ? `${c.trocas} cargas` : "",
                      c.toneladas > 0 ? `${formatNumero(c.toneladas)} t` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <TableRow key={`${c.clientId || c.nome}-${i}`}>
                        <TableCell className="font-medium">
                          {c.nome}
                          {extras && (
                            <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                              ({extras})
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {rotuloGrupo(c.grupo, c.segmento)}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {formatM3(c.volume)} m³
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={2}>Total do dia</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatM3(totalDoDiaAberto)} m³
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
          )}

          {coletasDoDia.length > 0 && totalNosGrupos !== totalDoDiaAberto && (
            <p className="text-xs text-muted-foreground">
              Deste total, {formatM3(totalNosGrupos)} m³ são dos segmentos que entram na meta; o
              restante é de outros segmentos.
            </p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDiaAberto(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
