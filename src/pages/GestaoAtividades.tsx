import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  ClipboardCheck,
  History,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useData } from "@/lib/DataContext";
import { formatDateBR, toLocalDateKey } from "@/lib/geo";
import type { Atividade, AtividadeComentario, Client } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* situação da atividade (calculada todos os dias a partir das datas)  */
/* ------------------------------------------------------------------ */

type Situacao =
  | "em_negociacao"
  | "a_vencer"
  | "vencida"
  | "devolvida"
  | "aguardando"
  | "finalizada";

const SITUACAO: Record<
  Situacao,
  { label: string; descricao: string; badge: string; numero: string; ponto: string }
> = {
  em_negociacao: {
    label: "Em negociação",
    descricao: "antes dos dois dias finais do prazo",
    badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    numero: "text-emerald-600 dark:text-emerald-400",
    ponto: "bg-emerald-500",
  },
  a_vencer: {
    label: "A vencer",
    descricao: "faltando 2 dias ou menos para o prazo",
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    numero: "text-amber-600 dark:text-amber-400",
    ponto: "bg-amber-500",
  },
  vencida: {
    label: "Vencida",
    descricao: "prazo estipulado já passou",
    badge: "bg-red-500/15 text-red-700 dark:text-red-400",
    numero: "text-red-600 dark:text-red-400",
    ponto: "bg-red-500",
  },
  devolvida: {
    label: "Devolvida ao vendedor",
    descricao: "o gestor pediu ajuste antes de aprovar",
    badge: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
    numero: "text-orange-600 dark:text-orange-400",
    ponto: "bg-orange-500",
  },
  aguardando: {
    label: "Realizado — aguardando aprovação",
    descricao: "marcada como realizado pelo vendedor",
    badge: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    numero: "text-sky-600 dark:text-sky-400",
    ponto: "bg-sky-500",
  },
  finalizada: {
    label: "Finalizada",
    descricao: "aprovada e no histórico",
    badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    numero: "text-emerald-600 dark:text-emerald-400",
    ponto: "bg-emerald-500",
  },
};

function hojeIso(): string {
  return toLocalDateKey(new Date().toISOString());
}

function diasEntre(de: string, ate: string): number {
  if (!de || !ate) return 0;
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
}

/** data (yyyy-mm-dd) a partir do ISO completo do banco */
function soData(iso: string | null): string {
  return iso ? String(iso).slice(0, 10) : "";
}

function situacaoDa(atividade: Atividade): Situacao {
  if (atividade.status === "finalizada") return "finalizada";
  if (atividade.status === "aguardando_aprovacao") return "aguardando";
  // devolvida pelo gestor e ainda sem nova atualização do vendedor
  if (atividade.recusadoEm) return "devolvida";
  const dias = diasEntre(hojeIso(), atividade.prazoFinal);
  if (dias < 0) return "vencida";
  if (dias <= 2) return "a_vencer";
  return "em_negociacao";
}

function diasAbertos(atividade: Atividade): number {
  return Math.max(0, diasEntre(atividade.abertura, hojeIso()));
}

/** dias que faltam para o prazo (negativo = já passou) */
function diasAtePrazo(atividade: Atividade): number {
  return diasEntre(hojeIso(), atividade.prazoFinal);
}

function diasSemAtualizacao(atividade: Atividade): number {
  const referencia = soData(atividade.atualizacaoEm) || atividade.abertura;
  return Math.max(0, diasEntre(referencia, hojeIso()));
}

function dataHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "—";
  return `${formatDateBR(toLocalDateKey(iso))} ${data.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/* ------------------------------------------------------------------ */
/* página                                                              */
/* ------------------------------------------------------------------ */

export default function GestaoAtividades() {
  const {
    state,
    role,
    user,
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
  } = useData();

  const podeGerir = role === "coordenador" || role === "gerente";
  const [atividades, setAtividades] = useState<Atividade[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [filtroCliente, setFiltroCliente] = useState("todos");
  const [filtroResponsavel, setFiltroResponsavel] = useState("todos");
  const [filtroSegmento, setFiltroSegmento] = useState("todos");
  const [searchParams] = useSearchParams();
  const situacoesValidas = ["em_negociacao", "a_vencer", "vencida", "devolvida", "aguardando"];
  const situacaoDaUrl = searchParams.get("situacao") ?? "";
  const [filtroSituacao, setFiltroSituacao] = useState(
    situacoesValidas.includes(situacaoDaUrl) ? situacaoDaUrl : "abertas",
  );

  // aviso do topo do app leva para /atividades?situacao=aguardando
  useEffect(() => {
    const pedida = searchParams.get("situacao") ?? "";
    if (situacoesValidas.includes(pedida)) setFiltroSituacao(pedida);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a lista é fixa
  }, [searchParams]);
  const [formAberto, setFormAberto] = useState(false);
  const [editando, setEditando] = useState<Atividade | null>(null);
  const [detalhe, setDetalhe] = useState<Atividade | null>(null);
  /** cliente da linha ao lançar outra atividade pelo botão de "+" */
  const [prefill, setPrefill] = useState<{
    clientId: string | null;
    clienteNome: string;
    cidade: string;
    segmentoComercial: string;
  } | null>(null);
  const [aExcluir, setAExcluir] = useState<Atividade | null>(null);

  const recarregar = useCallback(async () => {
    setCarregando(true);
    const lista = await carregarAtividades();
    setAtividades(lista);
    setCarregando(false);
    return lista;
  }, [carregarAtividades]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  /** recarrega a lista e mantém a janela aberta com a atividade atualizada */
  const recarregarDetalhe = useCallback(
    async (id: string) => {
      const lista = await recarregar();
      setDetalhe(lista.find((a) => a.id === id) ?? null);
    },
    [recarregar],
  );

  const clientesPorId = useMemo(() => {
    const mapa = new Map<string, Client>();
    for (const c of state.clients) mapa.set(c.id, c);
    return mapa;
  }, [state.clients]);

  const abertas = useMemo(() => atividades.filter((a) => a.status !== "finalizada"), [atividades]);
  const finalizadas = useMemo(
    () =>
      atividades
        .filter((a) => a.status === "finalizada")
        .sort((a, b) => (b.finalizadoEm ?? "").localeCompare(a.finalizadoEm ?? "")),
    [atividades],
  );

  const contagem = useMemo(() => {
    const c: Record<Situacao, number> = {
      em_negociacao: 0,
      a_vencer: 0,
      vencida: 0,
      devolvida: 0,
      aguardando: 0,
      finalizada: 0,
    };
    for (const a of atividades) c[situacaoDa(a)] += 1;
    return c;
  }, [atividades]);

  const opcoes = useMemo(
    () => ({
      clientes: [...new Set(abertas.map((a) => a.clienteNome).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
      responsaveis: [...new Set(abertas.map((a) => a.responsavel).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
      segmentos: [...new Set(abertas.map((a) => a.segmentoComercial).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    }),
    [abertas],
  );

  const filtradas = useMemo(
    () =>
      abertas
        .filter((a) => (filtroCliente === "todos" ? true : a.clienteNome === filtroCliente))
        .filter((a) => (filtroResponsavel === "todos" ? true : a.responsavel === filtroResponsavel))
        .filter((a) => (filtroSegmento === "todos" ? true : a.segmentoComercial === filtroSegmento))
        .filter((a) => {
          const s = situacaoDa(a);
          if (filtroSituacao === "abertas") return true;
          if (filtroSituacao === "todas") return true;
          return s === filtroSituacao;
        })
        .sort((a, b) => a.prazoFinal.localeCompare(b.prazoFinal)),
    [abertas, filtroCliente, filtroResponsavel, filtroSegmento, filtroSituacao],
  );

  /** lança outra atividade já com os dados do cliente desta linha */
  const abrirNovaPara = (a: Atividade) => {
    setEditando(null);
    setPrefill({
      clientId: a.clientId,
      clienteNome: a.clienteNome,
      cidade: a.cidade,
      segmentoComercial: a.segmentoComercial,
    });
    setFormAberto(true);
  };

  /** vendedor: envia a atividade para aprovação */
  const marcarRealizada = async (a: Atividade) => {
    const erro = await marcarAtividadeRealizada(a.id);
    if (erro) {
      toast.error("Não foi possível marcar como realizada", { description: erro });
      return;
    }
    await recarregar();
    if (detalhe?.id === a.id) await recarregarDetalhe(a.id);
    toast.success("Atividade enviada para aprovação.");
  };

  /** gestor/coordenador: aprova a atividade que o vendedor enviou */
  const aprovar = async (a: Atividade) => {
    const erro = await aprovarAtividade(a.id);
    if (erro) {
      toast.error("Não foi possível aprovar a atividade", { description: erro });
      return;
    }
    await recarregar();
    if (detalhe?.id === a.id) await recarregarDetalhe(a.id);
    toast.success("Atividade finalizada.");
  };

  const excluir = async (a: Atividade) => {
    const erro = await excluirAtividade(a.id);
    if (erro) {
      toast.error("Não foi possível excluir a atividade", { description: erro });
      return;
    }
    setAExcluir(null);
    if (detalhe?.id === a.id) setDetalhe(null);
    await recarregar();
    toast.success("Atividade excluída.");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gestão de atividades</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Clique em qualquer atividade para ver todos os dados, a ação e a atualização do vendedor
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            {podeGerir
              ? "Gerente / coordenador: lança, comenta e aprova"
              : "Vendedor: lança a atividade e registra a atualização"}
          </span>
          <Button
            onClick={() => {
              setEditando(null);
              setPrefill(null);
              setFormAberto(true);
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" /> Nova atividade
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {(
          [
            ["em_negociacao", "Em negociação"],
            ["a_vencer", "A vencer"],
            ["vencida", "Vencidas"],
            ["devolvida", "Devolvidas"],
            ["aguardando", "Aguardando aprovação"],
            ["finalizada", "Finalizadas"],
          ] as Array<[Situacao, string]>
        ).map(([chave, titulo]) => (
          <Card key={chave} className="card-soft">
            <CardHeader className="pb-2">
              <CardDescription className="font-medium">{titulo}</CardDescription>
              <CardTitle className={`text-3xl ${SITUACAO[chave].numero}`}>{contagem[chave]}</CardTitle>
              <p className="text-xs text-muted-foreground">{SITUACAO[chave].descricao}</p>
            </CardHeader>
          </Card>
        ))}
      </div>

      <Card className="card-soft">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <CardTitle className="flex items-center gap-2 whitespace-nowrap text-base">
              <ClipboardCheck className="h-4 w-4 text-primary" /> Atividades em andamento
              {carregando && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <span className="text-xs font-normal text-muted-foreground">
                {filtradas.length} atividade{filtradas.length === 1 ? "" : "s"}
              </span>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={filtroCliente} onValueChange={setFiltroCliente}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue placeholder="Todos os clientes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os clientes</SelectItem>
                  {opcoes.clientes.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filtroResponsavel} onValueChange={setFiltroResponsavel}>
                <SelectTrigger className="h-9 w-48">
                  <SelectValue placeholder="Todos os responsáveis" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os responsáveis</SelectItem>
                  {opcoes.responsaveis.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filtroSegmento} onValueChange={setFiltroSegmento}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue placeholder="Todos os segmentos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os segmentos</SelectItem>
                  {opcoes.segmentos.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filtroSituacao} onValueChange={setFiltroSituacao}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="abertas">Todas as abertas</SelectItem>
                  <SelectItem value="em_negociacao">Em negociação</SelectItem>
                  <SelectItem value="a_vencer">A vencer</SelectItem>
                  <SelectItem value="vencida">Vencidas</SelectItem>
                  <SelectItem value="devolvida">Devolvidas</SelectItem>
                  <SelectItem value="aguardando">Aguardando aprovação</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table className="w-full [&_td]:border-r [&_td]:border-border/50 [&_td:last-child]:border-r-0 [&_td]:px-3 [&_td]:py-2.5 [&_th]:border-r [&_th]:border-primary-foreground/25 [&_th:last-child]:border-r-0 [&_th]:px-3">
            <TableHeader>
              <TableRow className="bg-primary hover:bg-primary">
                {[
                  "Responsável",
                  "Cliente",
                  "Segmento comercial",
                  "Cidade",
                  "Abertura",
                  "Prazo final",
                  "Status",
                  "Ação",
                  "Atualização comercial",
                  "Dias s/ atualiz.",
                  "Ações",
                ].map((titulo) => (
                  <TableHead
                    key={titulo}
                    className="text-[10px] font-semibold uppercase leading-tight tracking-wide text-primary-foreground"
                  >
                    {titulo}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtradas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="py-10 text-center text-sm text-muted-foreground">
                    {carregando
                      ? "Carregando atividades…"
                      : "Nenhuma atividade com esses filtros. Ajuste a busca ou use “Nova atividade”."}
                  </TableCell>
                </TableRow>
              ) : (
                filtradas.map((a) => {
                  const s = situacaoDa(a);
                  const faltam = diasAtePrazo(a);
                  return (
                    <TableRow
                      key={a.id}
                      className="cursor-pointer align-top odd:bg-muted/20 hover:bg-muted/40"
                      onClick={() => setDetalhe(a)}
                    >
                      <TableCell className="whitespace-normal text-xs font-medium">
                        {a.responsavel || "—"}
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs">
                        <span className="font-medium">{a.clienteNome}</span>
                        {!a.clientId && (
                          <span className="ml-1.5 inline-flex rounded-full border bg-muted px-1.5 py-0.5 align-middle text-[9px] font-medium text-muted-foreground">
                            novo
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs">
                        {a.segmentoComercial || "—"}
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs">{a.cidade || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatDateBR(a.abertura)}
                        <span className="block text-[11px] text-muted-foreground">
                          {diasAbertos(a)} {diasAbertos(a) === 1 ? "dia" : "dias"}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatDateBR(a.prazoFinal)}
                        <span className="block text-[11px] text-muted-foreground">
                          {faltam < 0
                            ? `atrasado ${Math.abs(faltam)}d`
                            : faltam === 0
                              ? "vence hoje"
                              : `faltam ${faltam}d`}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <span
                          className={`inline-flex max-w-36 rounded-full px-2 py-0.5 text-center text-[11px] font-semibold leading-tight ${SITUACAO[s].badge}`}
                        >
                          {SITUACAO[s].label}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-40 whitespace-normal text-xs">
                        <span className="line-clamp-3" title={a.acao}>
                          {a.acao || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56 whitespace-normal text-xs">
                        <span className="line-clamp-3" title={a.atualizacaoComercial}>
                          {a.atualizacaoComercial || "—"}
                        </span>
                        {a.atualizacaoEm && (
                          <span className="mt-0.5 block text-[11px] text-muted-foreground">
                            {a.atualizacaoAutor || a.responsavel || "—"} ·{" "}
                            {formatDateBR(soData(a.atualizacaoEm))}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-center text-xs tabular-nums">
                        {diasSemAtualizacao(a)}
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()} className="align-top">
                        <div className="grid w-fit grid-cols-2 gap-1.5">
                          <Button
                            variant="secondary"
                            size="icon"
                            className="h-8 w-8 rounded-lg"
                            title="Registrar outra atividade para este cliente"
                            onClick={() => abrirNovaPara(a)}
                          >
                            <MessageSquarePlus className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="secondary"
                            size="icon"
                            className="h-8 w-8 rounded-lg"
                            title={
                              podeGerir
                                ? a.status === "aguardando_aprovacao"
                                  ? "Aprovar e finalizar"
                                  : "Sem atividade aguardando aprovação"
                                : a.status === "aberta"
                                  ? "Marcar como realizada"
                                  : "Já está aguardando aprovação"
                            }
                            disabled={
                              podeGerir
                                ? a.status !== "aguardando_aprovacao"
                                : a.status !== "aberta"
                            }
                            onClick={() => void (podeGerir ? aprovar(a) : marcarRealizada(a))}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title={podeGerir ? "Editar atividade" : "Somente o gestor edita"}
                            disabled={!podeGerir}
                            onClick={() => {
                              setEditando(a);
                              setPrefill(null);
                              setFormAberto(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            title={podeGerir ? "Excluir atividade" : "Somente o gestor exclui"}
                            disabled={!podeGerir}
                            onClick={() => setAExcluir(a)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="space-y-2 rounded-lg border bg-card p-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {(
            ["em_negociacao", "a_vencer", "vencida", "devolvida", "aguardando"] as Situacao[]
          ).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className={`h-2.5 w-2.5 rounded-full ${SITUACAO[s].ponto}`} />
              <b className="text-foreground">{SITUACAO[s].label}</b>
              {SITUACAO[s].descricao}
            </span>
          ))}
        </div>
        <p>
          O vendedor registra a <b className="text-foreground">atualização comercial</b> e marca como
          realizado; o gestor comenta, aprova ou devolve a atividade com o motivo. Os dias sem
          atualização e os dias desde a abertura contam sozinhos, todos os dias.
        </p>
      </div>

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-primary" /> Histórico de atividades
          </CardTitle>
          <CardDescription>
            Atividades aprovadas pelo gestor — clique para ver tudo o que ficou registrado.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table className="w-full [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3">
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Responsável</TableHead>
                <TableHead>Finalizada em</TableHead>
                <TableHead className="hidden sm:table-cell">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {finalizadas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma atividade finalizada ainda.
                  </TableCell>
                </TableRow>
              ) : (
                finalizadas.map((a) => (
                  <TableRow
                    key={a.id}
                    className="cursor-pointer align-top hover:bg-muted/40"
                    onClick={() => setDetalhe(a)}
                  >
                    <TableCell className="whitespace-normal text-sm font-medium">
                      {a.clienteNome}
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        {a.segmentoComercial || "sem segmento comercial"}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal text-xs">
                      {a.responsavel || "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {a.finalizadoEm ? formatDateBR(soData(a.finalizadoEm)) : "—"}
                    </TableCell>
                    <TableCell className="hidden whitespace-normal text-xs sm:table-cell">
                      <span className="line-clamp-2" title={a.acao}>
                        {a.acao || "—"}
                      </span>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AtividadeFormDialog
        open={formAberto}
        atividade={editando}
        clientes={state.clients}
        podeGerir={podeGerir}
        responsavelPadrao={user?.fullName ?? ""}
        autorPadrao={user?.fullName ?? ""}
        prefill={prefill}
        onClose={() => setFormAberto(false)}
        onSalvar={async (dados, id) => {
          if (id) {
            const erro = await atualizarAtividade(id, dados);
            if (erro) return erro;
          } else {
            const erro = await criarAtividade({
              ...dados,
              criadoPor: null,
              finalizadoEm: null,
              aprovadoPor: null,
              recusadoEm: null,
              motivoRecusa: null,
              recusadoPor: null,
            });
            if (erro) return erro;
          }
          setFormAberto(false);
          setEditando(null);
          await recarregar();
          return null;
        }}
        onExcluir={
          editando && podeGerir
            ? async () => {
                const erro = await excluirAtividade(editando.id);
                if (erro) return erro;
                setFormAberto(false);
                setEditando(null);
                await recarregar();
                return null;
              }
            : undefined
        }
      />

      <AlertDialog open={!!aExcluir} onOpenChange={(o) => !o && setAExcluir(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir atividade?</AlertDialogTitle>
            <AlertDialogDescription>
              {aExcluir
                ? `A atividade de "${aExcluir.clienteNome}" será removida definitivamente, junto com os comentários.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (aExcluir) void excluir(aExcluir);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AtividadeDetalheDialog
        atividade={detalhe}
        podeGerir={podeGerir}
        onClose={() => setDetalhe(null)}
        onEditar={() => {
          if (!detalhe) return;
          setEditando(detalhe);
          setFormAberto(true);
          setDetalhe(null);
        }}
        onAtualizarComercial={async (id, texto) => {
          const erro = await atualizarComercial(id, texto);
          if (!erro) await recarregarDetalhe(id);
          return erro;
        }}
        onMarcarRealizada={async (id) => {
          const erro = await marcarAtividadeRealizada(id);
          if (!erro) await recarregarDetalhe(id);
          return erro;
        }}
        onComentar={async (id, texto) => {
          const erro = await adicionarComentarioAtividade(id, texto);
          if (!erro) await recarregarDetalhe(id);
          return erro;
        }}
        onAprovar={async (id) => {
          const erro = await aprovarAtividade(id);
          if (!erro) await recarregarDetalhe(id);
          return erro;
        }}
        onRecusar={async (id, motivo) => {
          const erro = await recusarAtividade(id, motivo);
          if (!erro) await recarregarDetalhe(id);
          return erro;
        }}
        carregarComentarios={carregarComentariosAtividade}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* formulário (lançar / alterar)                                       */
/* ------------------------------------------------------------------ */

type DadosFormulario = Omit<
  Atividade,
  | "id"
  | "createdAt"
  | "updatedAt"
  | "criadoPor"
  | "finalizadoEm"
  | "aprovadoPor"
  | "recusadoEm"
  | "motivoRecusa"
  | "recusadoPor"
>;

function AtividadeFormDialog({
  open,
  atividade,
  clientes,
  podeGerir,
  responsavelPadrao,
  autorPadrao,
  prefill,
  onClose,
  onSalvar,
  onExcluir,
}: {
  open: boolean;
  atividade: Atividade | null;
  clientes: Client[];
  podeGerir: boolean;
  responsavelPadrao: string;
  autorPadrao: string;
  prefill?: {
    clientId: string | null;
    clienteNome: string;
    cidade: string;
    segmentoComercial: string;
  } | null;
  onClose: () => void;
  onSalvar: (dados: DadosFormulario, id: string | null) => Promise<string | null>;
  onExcluir?: () => Promise<string | null>;
}) {
  const [clienteId, setClienteId] = useState("__novo__");
  const [clienteNome, setClienteNome] = useState("");
  const [responsavel, setResponsavel] = useState("");
  const [segmento, setSegmento] = useState("");
  const [cidade, setCidade] = useState("");
  const [abertura, setAbertura] = useState(hojeIso());
  const [prazo, setPrazo] = useState("");
  const [acao, setAcao] = useState("");
  const [status, setStatus] = useState<Atividade["status"]>("aberta");
  const [atualizacao, setAtualizacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErro(null);
    if (atividade) {
      setClienteId(atividade.clientId ?? "__novo__");
      setClienteNome(atividade.clienteNome);
      setResponsavel(atividade.responsavel);
      setSegmento(atividade.segmentoComercial);
      setCidade(atividade.cidade);
      setAbertura(atividade.abertura);
      setPrazo(atividade.prazoFinal);
      setAcao(atividade.acao);
      setStatus(atividade.status);
      setAtualizacao(atividade.atualizacaoComercial);
    } else {
      const hoje = hojeIso();
      const emSete = new Date(`${hoje}T00:00:00Z`);
      emSete.setUTCDate(emSete.getUTCDate() + 7);
      setClienteId(prefill?.clientId ?? "__novo__");
      setClienteNome(prefill?.clienteNome ?? "");
      setResponsavel(responsavelPadrao);
      setSegmento(prefill?.segmentoComercial ?? "");
      setCidade(prefill?.cidade ?? "");
      setAbertura(hoje);
      setPrazo(emSete.toISOString().slice(0, 10));
      setAcao("");
      setStatus("aberta");
      setAtualizacao("");
    }
  }, [open, atividade, responsavelPadrao, prefill]);

  const clientesOrdenados = useMemo(
    () => [...clientes].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    [clientes],
  );

  const escolherCliente = (valor: string) => {
    setClienteId(valor);
    if (valor === "__novo__") return;
    const cliente = clientes.find((c) => c.id === valor);
    if (!cliente) return;
    setClienteNome(cliente.name);
    setCidade(cliente.city ?? "");
    setSegmento(cliente.segmentoComercial ?? cliente.segment ?? "");
  };

  const salvar = async () => {
    setErro(null);
    if (!clienteNome.trim()) return setErro("Informe o cliente.");
    if (!responsavel.trim()) return setErro("Informe o responsável.");
    if (!prazo) return setErro("Informe o prazo final.");
    if (prazo < abertura) return setErro("O prazo final não pode ser antes da abertura.");
    setSalvando(true);
    const textoAtualizacao = atualizacao.trim();
    const original = atividade?.atualizacaoComercial ?? "";
    const mudou = textoAtualizacao !== original;
    const agora = new Date().toISOString();
    const erro = await onSalvar(
      {
        clientId: clienteId === "__novo__" ? null : clienteId,
        clienteNome: clienteNome.trim(),
        responsavel: responsavel.trim(),
        segmentoComercial: segmento.trim(),
        cidade: cidade.trim(),
        abertura,
        prazoFinal: prazo,
        acao: acao.trim(),
        atualizacaoComercial: textoAtualizacao,
        atualizacaoEm: textoAtualizacao
          ? mudou
            ? agora
            : (atividade?.atualizacaoEm ?? agora)
          : null,
        atualizacaoAutor: textoAtualizacao
          ? mudou
            ? autorPadrao
            : (atividade?.atualizacaoAutor ?? autorPadrao)
          : null,
        status: podeGerir ? status : (atividade?.status ?? "aberta"),
      },
      atividade?.id ?? null,
    );
    setSalvando(false);
    if (erro) setErro(erro);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{atividade ? "Alterar atividade" : "Nova atividade"}</DialogTitle>
          <DialogDescription>
            {atividade
              ? "Alteração dos dados da atividade."
              : "O vendedor também pode lançar atividades; o gestor comenta, aprova ou devolve."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Cliente</Label>
            <Select value={clienteId} onValueChange={escolherCliente}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione o cliente" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__novo__">Novo cliente (digitar o nome)</SelectItem>
                {clientesOrdenados.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.city ? ` · ${c.city}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {clienteId === "__novo__" && (
              <Input
                value={clienteNome}
                onChange={(e) => setClienteNome(e.target.value)}
                placeholder="Nome do novo cliente"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Responsável</Label>
            <Input
              value={responsavel}
              onChange={(e) => setResponsavel(e.target.value)}
              placeholder="Nome do responsável pela atividade"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Segmento comercial</Label>
            <Input
              value={segmento}
              onChange={(e) => setSegmento(e.target.value)}
              placeholder="Ex.: Construção civil, Gesso, Prefeitura"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Cidade</Label>
            <Input
              value={cidade}
              onChange={(e) => setCidade(e.target.value)}
              placeholder="Cidade do cliente"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Data de abertura</Label>
            <Input type="date" value={abertura} onChange={(e) => setAbertura(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Prazo final</Label>
            <Input type="date" value={prazo} onChange={(e) => setPrazo(e.target.value)} />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Ação</Label>
            <Textarea
              value={acao}
              onChange={(e) => setAcao(e.target.value)}
              placeholder="O que precisa ser feito nesta atividade"
              rows={3}
            />
          </div>

          {podeGerir && (
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select
                value={status}
                onValueChange={(v) => setStatus(v as Atividade["status"])}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="aberta">Em andamento</SelectItem>
                  <SelectItem value="aguardando_aprovacao">
                    Realizado — aguardando aprovação
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                A finalização é feita pelo botão de aprovar.
              </p>
            </div>
          )}

          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Atualização comercial</Label>
            <Textarea
              value={atualizacao}
              onChange={(e) => setAtualizacao(e.target.value)}
              placeholder="Ex.: cliente pediu retorno na sexta; proposta enviada; aguardando aprovação do comprador…"
              rows={3}
            />
            <p className="text-[11px] text-muted-foreground">
              Pode ser registrada já no lançamento — o vendedor também atualiza pela janela da
              atividade.
            </p>
          </div>

          {atividade && (
            <div className="rounded-md bg-secondary/50 px-3 py-2 text-xs text-muted-foreground sm:col-span-2">
              Situação: <b className="text-foreground">{SITUACAO[situacaoDa(atividade)].label}</b> ·{" "}
              {diasSemAtualizacao(atividade)} dia(s) sem retorno do vendedor ·{" "}
              {diasAbertos(atividade)} dia(s) desde a abertura.
            </div>
          )}
        </div>

        {erro && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{erro}</p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {onExcluir && podeGerir && (
              <Button
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => void onExcluir().then((e) => e && setErro(e))}
              >
                <Trash2 className="mr-1.5 h-4 w-4" /> Excluir
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={() => void salvar()} disabled={salvando}>
              {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Salvar
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* janela da atividade: tudo o que foi registrado                      */
/* ------------------------------------------------------------------ */

function AtividadeDetalheDialog({
  atividade,
  podeGerir,
  onClose,
  onEditar,
  onAtualizarComercial,
  onMarcarRealizada,
  onComentar,
  onAprovar,
  onRecusar,
  carregarComentarios,
}: {
  atividade: Atividade | null;
  podeGerir: boolean;
  onClose: () => void;
  onEditar: () => void;
  onAtualizarComercial: (id: string, texto: string) => Promise<string | null>;
  onMarcarRealizada: (id: string) => Promise<string | null>;
  onComentar: (id: string, texto: string) => Promise<string | null>;
  onAprovar: (id: string) => Promise<string | null>;
  onRecusar: (id: string, motivo: string) => Promise<string | null>;
  carregarComentarios: (atividadeId: string) => Promise<AtividadeComentario[]>;
}) {
  const [comentarios, setComentarios] = useState<AtividadeComentario[]>([]);
  const [carregandoComentarios, setCarregandoComentarios] = useState(false);
  const [textoComercial, setTextoComercial] = useState("");
  const [textoGestor, setTextoGestor] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [emAcao, setEmAcao] = useState<string | null>(null);

  const id = atividade?.id ?? null;

  useEffect(() => {
    setTextoComercial(atividade?.atualizacaoComercial ?? "");
    setTextoGestor("");
    setErro(null);
  }, [id, atividade?.atualizacaoComercial]);

  const recarregarComentarios = useCallback(async () => {
    if (!id) {
      setComentarios([]);
      return;
    }
    setCarregandoComentarios(true);
    const lista = await carregarComentarios(id);
    setComentarios(lista);
    setCarregandoComentarios(false);
  }, [id, carregarComentarios]);

  useEffect(() => {
    void recarregarComentarios();
  }, [recarregarComentarios]);

  if (!atividade) return null;

  const s = situacaoDa(atividade);
  const encerrada = atividade.status === "finalizada";

  const executar = async (chave: string, acao: () => Promise<string | null>, limpar?: () => void) => {
    setErro(null);
    setEmAcao(chave);
    const resultado = await acao();
    setEmAcao(null);
    if (resultado) {
      setErro(resultado);
      return false;
    }
    limpar?.();
    await recarregarComentarios();
    return true;
  };

  const salvarComercial = async () => {
    if (!textoComercial.trim()) {
      setErro("Escreva a atualização comercial.");
      return;
    }
    await executar("comercial", () => onAtualizarComercial(atividade.id, textoComercial.trim()));
  };

  const comentar = async () => {
    if (!textoGestor.trim()) {
      setErro("Escreva o comentário antes de enviar.");
      return;
    }
    await executar(
      "comentar",
      () => onComentar(atividade.id, textoGestor.trim()),
      () => setTextoGestor(""),
    );
  };

  const recusar = async () => {
    if (!textoGestor.trim()) {
      setErro("Escreva o motivo da devolução para o vendedor.");
      return;
    }
    await executar(
      "recusar",
      () => onRecusar(atividade.id, textoGestor.trim()),
      () => setTextoGestor(""),
    );
  };

  const ocupado = emAcao !== null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {atividade.clienteNome}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SITUACAO[s].badge}`}>
              {SITUACAO[s].label}
            </span>
          </DialogTitle>
          <DialogDescription>
            {[atividade.responsavel || "sem responsável", atividade.segmentoComercial, atividade.cidade]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </DialogHeader>

        {atividade.recusadoEm && !encerrada && (
          <div className="rounded-md border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-xs text-orange-800 dark:text-orange-300">
            <b>Devolvida ao vendedor</b> em {dataHora(atividade.recusadoEm)}
            {atividade.motivoRecusa ? `: ${atividade.motivoRecusa}` : "."}
          </div>
        )}

        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Abertura</span>
            <span className="font-semibold">{formatDateBR(atividade.abertura)}</span>
          </div>
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Prazo final</span>
            <span className="font-semibold">{formatDateBR(atividade.prazoFinal)}</span>
          </div>
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Dias desde a abertura</span>
            <span className="font-semibold">{diasAbertos(atividade)} dia(s)</span>
          </div>
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Dias sem atualização</span>
            <span className="font-semibold">{diasSemAtualizacao(atividade)} dia(s)</span>
          </div>
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Atualização do vendedor</span>
            <span className="font-semibold">
              {atividade.atualizacaoEm ? dataHora(atividade.atualizacaoEm) : "sem atualização"}
            </span>
          </div>
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">
              {encerrada ? "Finalizada em" : "Lançada em"}
            </span>
            <span className="font-semibold">
              {encerrada
                ? dataHora(atividade.finalizadoEm)
                : dataHora(atividade.createdAt)}
            </span>
          </div>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Ação</Label>
          <p className="whitespace-pre-wrap rounded-md border bg-card px-3 py-2 text-sm">
            {atividade.acao || "Sem ação descrita."}
          </p>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Atualização comercial do vendedor</Label>
          {podeGerir ? (
            <p className="whitespace-pre-wrap rounded-md border bg-card px-3 py-2 text-sm">
              {atividade.atualizacaoComercial || "O vendedor ainda não registrou a atualização."}
            </p>
          ) : (
            <div className="space-y-1.5">
              <Textarea
                value={textoComercial}
                onChange={(e) => setTextoComercial(e.target.value)}
                rows={4}
                placeholder="Ex.: Cliente pediu retorno na sexta; proposta enviada; aguardando aprovação do comprador…"
                disabled={encerrada || ocupado}
              />
              <p className="text-[11px] text-muted-foreground">
                Cada atualização reinicia a contagem de dias sem atualização.
              </p>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label className="flex items-center gap-1.5 text-xs">
              <MessageSquare className="h-3.5 w-3.5 text-primary" /> Comentários do gestor
            </Label>
            {carregandoComentarios && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
          {comentarios.length === 0 ? (
            <p className="rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground">
              Nenhum comentário do gestor nesta atividade.
            </p>
          ) : (
            <div className="space-y-1.5">
              {comentarios.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-md border px-3 py-2 text-xs ${
                    c.tipo === "recusa"
                      ? "border-orange-500/40 bg-orange-500/10"
                      : "bg-card"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      {c.autorNome || "Gestor"}
                      {c.tipo === "recusa" && (
                        <Badge variant="outline" className="ml-2 border-orange-500/50 text-orange-700 dark:text-orange-300">
                          devolução
                        </Badge>
                      )}
                    </span>
                    <span>{dataHora(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{c.texto}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {podeGerir && !encerrada && (
          <div className="space-y-1.5">
            <Label className="text-xs">Novo comentário do gestor</Label>
            <Textarea
              value={textoGestor}
              onChange={(e) => setTextoGestor(e.target.value)}
              rows={3}
              placeholder="Comentário para o vendedor. Na devolução, este texto é o motivo."
              disabled={ocupado}
            />
            <p className="text-[11px] text-muted-foreground">
              Pode comentar quantas vezes precisar — cada comentário fica registrado com data e hora.
            </p>
          </div>
        )}

        {erro && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{erro}</p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <div className="flex flex-wrap justify-end gap-2">
            {podeGerir ? (
              <>
                {!encerrada && (
                  <Button onClick={() => void comentar()} disabled={ocupado}>
                    {emAcao === "comentar" ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <MessageSquare className="mr-1.5 h-4 w-4" />
                    )}
                    Adicionar comentário
                  </Button>
                )}
                {!encerrada && (
                  <Button
                    variant="outline"
                    className="text-orange-700 hover:text-orange-800 dark:text-orange-300"
                    onClick={() => void recusar()}
                    disabled={ocupado}
                  >
                    {emAcao === "recusar" ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Undo2 className="mr-1.5 h-4 w-4" />
                    )}
                    Recusar e devolver
                  </Button>
                )}
                {!encerrada && (
                  <Button
                    className="bg-emerald-600 text-white hover:bg-emerald-700"
                    onClick={() => void executar("aprovar", () => onAprovar(atividade.id))}
                    disabled={ocupado}
                  >
                    {emAcao === "aprovar" ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    )}
                    Aprovar e finalizar
                  </Button>
                )}
                {!encerrada && (
                  <Button variant="secondary" onClick={onEditar} disabled={ocupado}>
                    <Pencil className="mr-1.5 h-4 w-4" /> Editar atividade
                  </Button>
                )}
              </>
            ) : (
              <>
                {atividade.status === "aberta" && (
                  <Button
                    variant="secondary"
                    onClick={() => void executar("realizado", () => onMarcarRealizada(atividade.id))}
                    disabled={ocupado}
                  >
                    {emAcao === "realizado" ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    )}
                    Marcar como realizado
                  </Button>
                )}
                {!encerrada && (
                  <Button onClick={() => void salvarComercial()} disabled={ocupado}>
                    {emAcao === "comercial" ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : null}
                    Salvar atualização
                  </Button>
                )}
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
