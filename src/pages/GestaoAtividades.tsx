import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  History,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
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
import type { Atividade, Client } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* situação da atividade (calculada todos os dias a partir das datas)  */
/* ------------------------------------------------------------------ */

type Situacao = "em_negociacao" | "a_vencer" | "vencida" | "aguardando" | "finalizada";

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
  aguardando: {
    label: "Aguardando aprovação",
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
  const dias = diasEntre(hojeIso(), atividade.prazoFinal);
  if (dias < 0) return "vencida";
  if (dias <= 2) return "a_vencer";
  return "em_negociacao";
}

function diasAbertos(atividade: Atividade): number {
  return Math.max(0, diasEntre(atividade.abertura, hojeIso()));
}

function diasSemAtualizacao(atividade: Atividade): number {
  const referencia = soData(atividade.atualizacaoEm) || atividade.abertura;
  return Math.max(0, diasEntre(referencia, hojeIso()));
}

/* ------------------------------------------------------------------ */
/* página                                                              */
/* ------------------------------------------------------------------ */

export default function GestaoAtividades() {
  const {
    state,
    role,
    carregarAtividades,
    criarAtividade,
    atualizarAtividade,
    atualizarComercial,
    marcarAtividadeRealizada,
    aprovarAtividade,
    excluirAtividade,
  } = useData();

  const podeGerir = role === "coordenador" || role === "gerente";
  const [atividades, setAtividades] = useState<Atividade[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [filtroCliente, setFiltroCliente] = useState("todos");
  const [filtroResponsavel, setFiltroResponsavel] = useState("todos");
  const [filtroSegmento, setFiltroSegmento] = useState("todos");
  const [filtroSituacao, setFiltroSituacao] = useState("abertas");
  const [formAberto, setFormAberto] = useState(false);
  const [editando, setEditando] = useState<Atividade | null>(null);
  const [comercialAlvo, setComercialAlvo] = useState<Atividade | null>(null);

  const recarregar = useCallback(async () => {
    setCarregando(true);
    const lista = await carregarAtividades();
    setAtividades(lista);
    setCarregando(false);
  }, [carregarAtividades]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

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

  const avisar = useCallback(
    async (acao: () => Promise<string | null>, sucesso: string) => {
      const erro = await acao();
      if (erro) return erro;
      await recarregar();
      return sucesso;
    },
    [recarregar],
  );

  const acoesRapidas = {
    atualizarComercial,
    marcarAtividadeRealizada,
    aprovarAtividade,
    excluirAtividade,
    avisar,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gestão de atividades</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Área do gestor comercial — o vendedor atualiza o comercial e o gestor aprova a finalização
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            {podeGerir
              ? "Gerente / coordenador: lança e altera"
              : "Vendedor: registra a atualização comercial"}
          </span>
          {podeGerir && (
            <Button
              onClick={() => {
                setEditando(null);
                setFormAberto(true);
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" /> Nova atividade
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {(
          [
            ["em_negociacao", "Em negociação"],
            ["a_vencer", "A vencer"],
            ["vencida", "Vencidas"],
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
                <SelectTrigger className="h-9 w-40">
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
                  <SelectItem value="aguardando">Aguardando aprovação</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto px-0 pb-0">
          <Table className="[&_td]:border-r [&_td]:border-border/50 [&_td:last-child]:border-r-0 [&_th]:border-r [&_th]:border-primary-foreground/25 [&_th:last-child]:border-r-0">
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
                  "Dias abertos",
                  "Dias s/ atualiz.",
                  "Ações",
                ].map((titulo) => (
                  <TableHead
                    key={titulo}
                    className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-primary-foreground"
                  >
                    {titulo}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtradas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={12} className="py-10 text-center text-sm text-muted-foreground">
                    {carregando
                      ? "Carregando atividades…"
                      : "Nenhuma atividade com esses filtros. Ajuste a busca ou use “Nova atividade”."}
                  </TableCell>
                </TableRow>
              ) : (
                filtradas.map((a) => {
                  const s = situacaoDa(a);
                  const cliente = a.clientId ? clientesPorId.get(a.clientId) : undefined;
                  return (
                    <TableRow
                      key={a.id}
                      className="align-top odd:bg-muted/20 hover:bg-muted/40"
                    >
                      <TableCell className="whitespace-nowrap text-sm font-medium">
                        {a.responsavel || "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        <span className="font-medium">{a.clienteNome}</span>
                        {cliente && (
                          <span className="block text-[11px] text-muted-foreground">
                            {cliente.segment || "sem segmento logístico"}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {a.segmentoComercial || "—"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{a.cidade || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatDateBR(a.abertura)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatDateBR(a.prazoFinal)}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${SITUACAO[s].badge}`}
                        >
                          {SITUACAO[s].label}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-48 text-xs">
                        <span className="line-clamp-2" title={a.acao}>
                          {a.acao || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56 text-xs">
                        <span className="line-clamp-2" title={a.atualizacaoComercial}>
                          {a.atualizacaoComercial || "—"}
                        </span>
                        {a.atualizacaoEm && (
                          <span className="mt-0.5 block text-[11px] text-muted-foreground">
                            {formatDateBR(soData(a.atualizacaoEm))}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-center text-xs tabular-nums">
                        {diasAbertos(a)}d
                      </TableCell>
                      <TableCell className="text-center text-xs tabular-nums">
                        {diasSemAtualizacao(a)}d
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Atualização comercial"
                            onClick={() => setComercialAlvo(a)}
                          >
                            <MessageSquare className="h-4 w-4" />
                          </Button>
                          {podeGerir ? (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                title="Editar atividade"
                                onClick={() => {
                                  setEditando(a);
                                  setFormAberto(true);
                                }}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              {a.status === "aguardando_aprovacao" && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-emerald-600 hover:text-emerald-700"
                                  title="Aprovar e finalizar"
                                  onClick={() =>
                                    void avisar(() => aprovarAtividade(a.id), "Atividade finalizada.")
                                  }
                                >
                                  <CheckCircle2 className="h-4 w-4" />
                                </Button>
                              )}
                            </>
                          ) : (
                            a.status === "aberta" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-sky-600 hover:text-sky-700"
                                title="Marcar como realizado"
                                onClick={() =>
                                  void avisar(
                                    () => marcarAtividadeRealizada(a.id),
                                    "Atividade enviada para aprovação.",
                                  )
                                }
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </Button>
                            )
                          )}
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
          {(["em_negociacao", "a_vencer", "vencida", "aguardando"] as Situacao[]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className={`h-2.5 w-2.5 rounded-full ${SITUACAO[s].ponto}`} />
              <b className="text-foreground">{SITUACAO[s].label}</b>
              {SITUACAO[s].descricao}
            </span>
          ))}
        </div>
        <p>
          O vendedor registra a <b className="text-foreground">atualização comercial</b> e marca como
          realizado; o gestor aprova para ir ao histórico. Os dias sem atualização e os dias desde a
          abertura contam sozinhos, todos os dias.
        </p>
      </div>

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-primary" /> Histórico de atividades
          </CardTitle>
          <CardDescription>
            Atividades aprovadas pelo gestor — só leitura, com o que ficou combinado na ação.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Responsável</TableHead>
                <TableHead>Segmento comercial</TableHead>
                <TableHead>Abertura</TableHead>
                <TableHead>Prazo final</TableHead>
                <TableHead>Finalizada em</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Última atualização comercial</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {finalizadas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma atividade finalizada ainda.
                  </TableCell>
                </TableRow>
              ) : (
                finalizadas.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-sm font-medium">{a.clienteNome}</TableCell>
                    <TableCell className="text-xs">{a.responsavel || "—"}</TableCell>
                    <TableCell className="text-xs">{a.segmentoComercial || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {formatDateBR(a.abertura)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {formatDateBR(a.prazoFinal)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {a.finalizadoEm ? formatDateBR(soData(a.finalizadoEm)) : "—"}
                    </TableCell>
                    <TableCell className="max-w-56 text-xs">
                      <span className="line-clamp-2" title={a.acao}>
                        {a.acao || "—"}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-56 text-xs">
                      <span className="line-clamp-2" title={a.atualizacaoComercial}>
                        {a.atualizacaoComercial || "—"}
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
        onClose={() => setFormAberto(false)}
        onSalvar={async (dados, id) => {
          if (id) {
            const erro = await atualizarAtividade(id, dados);
            if (erro) return erro;
          } else {
            const erro = await criarAtividade({
              ...dados,
              atualizacaoComercial: "",
              atualizacaoEm: null,
              status: "aberta",
              criadoPor: null,
              finalizadoEm: null,
              aprovadoPor: null,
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

      <ComercialDialog
        atividade={comercialAlvo}
        onClose={() => setComercialAlvo(null)}
        onSalvar={atualizarComercial}
        onRealizado={marcarAtividadeRealizada}
        onAtualizado={async () => {
          setComercialAlvo(null);
          await recarregar();
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* formulário do gestor (lançar / alterar)                             */
/* ------------------------------------------------------------------ */

type DadosFormulario = Omit<
  Atividade,
  "id" | "createdAt" | "updatedAt" | "atualizacaoComercial" | "atualizacaoEm" | "status" | "criadoPor" | "finalizadoEm" | "aprovadoPor"
>;

function AtividadeFormDialog({
  open,
  atividade,
  clientes,
  onClose,
  onSalvar,
  onExcluir,
}: {
  open: boolean;
  atividade: Atividade | null;
  clientes: Client[];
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
    } else {
      const hoje = hojeIso();
      const emSete = new Date(`${hoje}T00:00:00Z`);
      emSete.setUTCDate(emSete.getUTCDate() + 7);
      setClienteId("__novo__");
      setClienteNome("");
      setResponsavel("");
      setSegmento("");
      setCidade("");
      setAbertura(hoje);
      setPrazo(emSete.toISOString().slice(0, 10));
      setAcao("");
    }
  }, [open, atividade]);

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
            Campos da gestão comercial — somente gerente e coordenador lançam e alteram.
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
            {onExcluir && (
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
/* atualização comercial (vendedor)                                    */
/* ------------------------------------------------------------------ */

function ComercialDialog({
  atividade,
  onClose,
  onSalvar,
  onRealizado,
  onAtualizado,
}: {
  atividade: Atividade | null;
  onClose: () => void;
  onSalvar: (id: string, texto: string) => Promise<string | null>;
  onRealizado: (id: string) => Promise<string | null>;
  onAtualizado: () => Promise<void>;
}) {
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setTexto(atividade?.atualizacaoComercial ?? "");
    setErro(null);
  }, [atividade]);

  if (!atividade) return null;
  const s = situacaoDa(atividade);

  const salvar = async () => {
    if (!texto.trim()) {
      setErro("Escreva a atualização comercial.");
      return;
    }
    setSalvando(true);
    const erro = await onSalvar(atividade.id, texto.trim());
    setSalvando(false);
    if (erro) {
      setErro(erro);
      return;
    }
    await onAtualizado();
  };

  const realizado = async () => {
    setSalvando(true);
    const erro = await onRealizado(atividade.id);
    setSalvando(false);
    if (erro) {
      setErro(erro);
      return;
    }
    await onAtualizado();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Atualização comercial</DialogTitle>
          <DialogDescription>
            {atividade.clienteNome} · {atividade.responsavel || "sem responsável"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <div className="rounded-md bg-secondary/50 px-3 py-2">
            <span className="block text-muted-foreground">Situação</span>
            <span className={`font-semibold ${SITUACAO[s].numero}`}>{SITUACAO[s].label}</span>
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
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">O que o comercial atualizou</Label>
          <Textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={4}
            placeholder="Ex.: Cliente pediu retorno na sexta; proposta enviada; aguardando aprovação do comprador…"
          />
          <p className="text-[11px] text-muted-foreground">
            Cada atualização reinicia a contagem de dias sem atualização.
          </p>
        </div>

        {erro && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{erro}</p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <div className="flex flex-wrap gap-2">
            {atividade.status === "aberta" && (
              <Button variant="secondary" onClick={() => void realizado()} disabled={salvando}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Marcar como realizado
              </Button>
            )}
            <Button onClick={() => void salvar()} disabled={salvando}>
              {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Salvar atualização
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
