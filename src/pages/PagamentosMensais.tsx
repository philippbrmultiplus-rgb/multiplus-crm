import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  FileWarning,
  HandCoins,
  Loader2,
  Receipt,
  Truck,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useData } from "@/lib/DataContext";
import { baixarArquivo } from "@/lib/contrato";
import { formatDateBR, formatM3, mesLabel } from "@/lib/geo";
import { formatarReais } from "@/lib/pagamento";
import type { BaseCalculo, Client, ClientPayment, CondicaoPagamento } from "@/lib/types";

/** capacidade da caçamba cheia usada como referência de carga (Roll On padrão) */
const CAPACIDADE_PADRAO_M3 = 26;

const CONDICAO_LABEL: Record<CondicaoPagamento, string> = {
  fechamento_mensal: "Fechamento mensal",
  antecipacao: "Antecipação de cargas",
  trocou_pagou: "Trocou, pagou",
};

const BASE_LABEL: Record<BaseCalculo, string> = {
  carga: "carga",
  m3: "m³",
  tonelada: "t",
};

const BADGE_FECHAMENTO =
  "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
const BADGE_ANTECIPACAO =
  "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
const BADGE_TROCOU =
  "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300";
const BADGE_SEM_DADOS =
  "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300";

/** mês anterior ao atual (mês fechado para pagamento) */
function mesFechado(): string {
  const hoje = new Date();
  const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

function somaMes(mes: string, passo: number): string {
  const [ano, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(ano, m - 1 + passo, 1));
  return d.toISOString().slice(0, 7);
}

/** vencimento no mês seguinte, no dia combinado com o cliente */
function vencimentoDoMes(mes: string, dia: number): string {
  const [ano, m] = mes.split("-").map(Number);
  const alvo = new Date(Date.UTC(ano, m, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  const diaCombinado = Math.min(Math.max(1, dia || 10), ultimoDia);
  return `${alvo.getUTCFullYear()}-${String(alvo.getUTCMonth() + 1).padStart(2, "0")}-${String(
    diaCombinado,
  ).padStart(2, "0")}`;
}

/** capacidade da caçamba do cliente ("Caçamba Roll On - 26m³" → 26) */
function capacidadeDaCacamba(cliente?: Client | null): number {
  const texto = cliente?.equipamento ?? "";
  const achado = texto.match(/(\d+(?:[.,]\d+)?)\s*m³/i);
  const valor = achado ? Number(achado[1].replace(",", ".")) : NaN;
  return Number.isFinite(valor) && valor > 0 ? valor : CAPACIDADE_PADRAO_M3;
}

/** condição combinada; quando o cadastro antigo não tem condição, deduz da modalidade/forma */
function condicaoEfetiva(p: ClientPayment, cliente: Client): CondicaoPagamento | null {
  if (p.condicao) return p.condicao;
  const texto = `${p.modalidade ?? ""} ${cliente.formaPagamento ?? ""}`.toLowerCase();
  if (texto.includes("antecip")) return "antecipacao";
  if (texto.includes("trocou") || texto.includes("troca") || texto.includes("coletou")) {
    return "trocou_pagou";
  }
  if (p.base && (p.valorUnitario ?? 0) > 0) return "fechamento_mensal";
  return null;
}

const numero = (v: number, casas = 2) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: casas });

const arredondar = (v: number) => Math.round(v * 100) / 100;

/** linha da lista a pagar */
interface LinhaPagamento {
  paymentId: string;
  clientId: string;
  cliente: string;
  cidade: string;
  servico: string;
  base: BaseCalculo;
  condicao: CondicaoPagamento;
  capacidade: number;
  cargas: number;
  volumeM3: number;
  toneladas: number;
  valorUnitario: number;
  valor: number | null;
  vencimento: string;
  quantidadeAntecipada: number | null;
  faltaPeso: boolean;
}

interface DetalheDia {
  dia: string;
  cargas: number;
  volumeM3: number;
  equivalente: number;
  valor: number | null;
}

interface DetalheCliente {
  paymentId: string;
  cliente: string;
  cidade: string;
  condicao: CondicaoPagamento;
  base: BaseCalculo;
  valorUnitario: number;
  quantidadeAntecipada: number | null;
  totalCargas: number;
  totalM3: number;
  totalEquivalente: number;
  totalValor: number | null;
  dias: DetalheDia[];
}

interface ClienteSemDados {
  clientId: string;
  cliente: string;
  cidade: string;
  volumeM3: number;
  capacidade: number;
  cargas: number;
}

interface ReceberLinha {
  paymentId: string;
  cliente: string;
  cidade: string;
  valor: number;
  boletoEmissao: string | null;
}

type FiltroForma = "fechamento_mensal" | "antecipacao" | "todas";

export default function PagamentosMensais() {
  const { state, carregarColetasDetalheDoMes, carregarPesosDoMes } = useData();
  const [mes, setMes] = useState(mesFechado);
  const [coletas, setColetas] = useState<
    Array<{
      clientId: string;
      date: string;
      volumeM3: number;
      toneladas: number;
      cargas: number;
      note: string;
    }>
  >([]);
  const [pesos, setPesos] = useState<Record<string, number>>({});
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState<FiltroForma>("fechamento_mensal");

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    void Promise.all([carregarColetasDetalheDoMes(mes), carregarPesosDoMes(mes)]).then(
      ([linhasColetas, listaPesos]) => {
        if (!ativo) return;
        setColetas(linhasColetas);
        const mapa: Record<string, number> = {};
        for (const p of listaPesos) mapa[p.paymentId] = p.toneladas;
        setPesos(mapa);
        setCarregando(false);
      },
    );
    return () => {
      ativo = false;
    };
  }, [mes, carregarColetasDetalheDoMes, carregarPesosDoMes]);

  const clientes = useMemo(() => {
    const mapa = new Map<string, Client>();
    for (const c of state.clients) mapa.set(c.id, c);
    return mapa;
  }, [state.clients]);

  const quantidadesPorCliente = useMemo(() => {
    const mapa = new Map<string, { volumeM3: number; toneladas: number; cargas: number }>();
    for (const c of coletas) {
      const atual = mapa.get(c.clientId) ?? { volumeM3: 0, toneladas: 0, cargas: 0 };
      atual.volumeM3 += c.volumeM3;
      atual.toneladas += c.toneladas;
      atual.cargas += c.cargas;
      mapa.set(c.clientId, atual);
    }
    return mapa;
  }, [coletas]);

  /** cada coleta do mês por cliente, para detalhar antecipação e trocou/pagou */
  const cargasPorCliente = useMemo(() => {
    const mapa = new Map<string, typeof coletas>();
    for (const c of coletas) {
      const lista = mapa.get(c.clientId) ?? [];
      lista.push(c);
      mapa.set(c.clientId, lista);
    }
    return mapa;
  }, [coletas]);

  const dados = useMemo(() => {
    const linhas: LinhaPagamento[] = [];
    const receber: ReceberLinha[] = [];
    const detalhados: DetalheCliente[] = [];
    const comPagamentoUsavel = new Set<string>();
    const comReceber = new Set<string>();
    /** clientes que já têm alguma condição de pagamento cadastrada (mesmo incompleta) */
    const comCadastroDePagamento = new Set<string>();

    for (const p of state.payments) {
      if (!p.clientId) continue;
      const cliente = clientes.get(p.clientId);
      if (!cliente) continue;
      comCadastroDePagamento.add(p.clientId);
      const quantidade = quantidadesPorCliente.get(p.clientId) ?? {
        volumeM3: 0,
        toneladas: 0,
        cargas: 0,
      };
      const capacidade = capacidadeDaCacamba(cliente);
      const valorUnitario = p.valorUnitario ?? 0;

      if (p.direcao === "receber") {
        comReceber.add(p.clientId);
        receber.push({
          paymentId: p.id,
          cliente: cliente.name,
          cidade: cliente.city ?? "",
          valor: valorUnitario > 0 ? valorUnitario : 0,
          boletoEmissao: p.boletoEmissao ?? null,
        });
        continue;
      }

      if (!p.base || valorUnitario <= 0) continue;
      comPagamentoUsavel.add(p.clientId);

      if (quantidade.volumeM3 <= 0) continue;

      const condicao = condicaoEfetiva(p, cliente) ?? "fechamento_mensal";
      const toneladas = pesos[p.id] ?? quantidade.toneladas;
      const cargas = capacidade > 0 ? arredondar(quantidade.volumeM3 / capacidade) : 0;

      let valor: number | null;
      if (p.base === "carga") {
        // usa a fração exata de carga cheia; o número exibido é arredondado
        valor = capacidade > 0 ? arredondar((quantidade.volumeM3 / capacidade) * valorUnitario) : null;
      } else if (p.base === "m3") valor = arredondar(quantidade.volumeM3 * valorUnitario);
      else valor = toneladas > 0 ? arredondar(toneladas * valorUnitario) : null;

      const registro: LinhaPagamento = {
        paymentId: p.id,
        clientId: p.clientId,
        cliente: cliente.name,
        cidade: cliente.city ?? "",
        servico: p.servico || p.modalidade || "Serviço não informado",
        base: p.base,
        condicao,
        capacidade,
        cargas,
        volumeM3: quantidade.volumeM3,
        toneladas,
        valorUnitario,
        valor,
        vencimento: vencimentoDoMes(mes, cliente.diaPagamento ?? 10),
        quantidadeAntecipada: p.quantidadeAntecipada ?? null,
        faltaPeso: p.base === "tonelada" && toneladas <= 0,
      };
      linhas.push(registro);

      // antecipação e trocou/pagou: detalha cada dia de carga do mês
      if (condicao === "antecipacao" || condicao === "trocou_pagou") {
        const porDia = new Map<string, { cargas: number; volumeM3: number }>();
        for (const c of cargasPorCliente.get(p.clientId) ?? []) {
          const atual = porDia.get(c.date) ?? { cargas: 0, volumeM3: 0 };
          atual.cargas += c.cargas;
          atual.volumeM3 += c.volumeM3;
          porDia.set(c.date, atual);
        }
        const dias: DetalheDia[] = [...porDia.entries()]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([dia, d]) => {
            const equivalente = capacidade > 0 ? arredondar(d.volumeM3 / capacidade) : 0;
            let valorDia: number | null;
            if (p.base === "carga") {
              valorDia =
                capacidade > 0 ? arredondar((d.volumeM3 / capacidade) * valorUnitario) : null;
            } else if (p.base === "m3") valorDia = arredondar(d.volumeM3 * valorUnitario);
            else valorDia = null;
            return { dia, cargas: d.cargas, volumeM3: d.volumeM3, equivalente, valor: valorDia };
          });
        const totalValor = dias.some((d) => d.valor != null)
          ? arredondar(dias.reduce((acc, d) => acc + (d.valor ?? 0), 0))
          : null;
        // a lista usa o mesmo total do detalhamento, carga por carga
        registro.valor = totalValor;
        detalhados.push({
          paymentId: p.id,
          cliente: cliente.name,
          cidade: cliente.city ?? "",
          condicao,
          base: p.base,
          valorUnitario,
          quantidadeAntecipada: p.quantidadeAntecipada ?? null,
          totalCargas: dias.reduce((acc, d) => acc + d.cargas, 0),
          totalM3: arredondar(dias.reduce((acc, d) => acc + d.volumeM3, 0)),
          totalEquivalente: arredondar(dias.reduce((acc, d) => acc + d.equivalente, 0)),
          totalValor,
          dias,
        });
      }
    }

    linhas.sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR"));
    detalhados.sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR"));
    receber.sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR"));

    const fechamento = linhas.filter((l) => l.condicao === "fechamento_mensal");
    const conferir = linhas.filter((l) => l.condicao !== "fechamento_mensal");
    const fechamentoComValor = fechamento.filter((l) => l.valor != null);
    const conferirComValor = conferir.filter((l) => l.valor != null);

    /** totais de um grupo de linhas, contando só o que já tem valor calculado */
    const resumir = (rows: LinhaPagamento[]) => {
      const comValor = rows.filter((l) => l.valor != null);
      return {
        clientes: new Set(comValor.map((l) => l.clientId)).size,
        cargas: arredondar(comValor.reduce((acc, l) => acc + l.cargas, 0)),
        valor: arredondar(comValor.reduce((acc, l) => acc + (l.valor ?? 0), 0)),
      };
    };
    const resumoAntecipacao = resumir(linhas.filter((l) => l.condicao === "antecipacao"));
    const resumoTrocou = resumir(linhas.filter((l) => l.condicao === "trocou_pagou"));

    const semDados: ClienteSemDados[] = [...quantidadesPorCliente.entries()]
      .filter(([clientId, q]) => {
        if (q.volumeM3 <= 0) return false;
        if (comPagamentoUsavel.has(clientId) || comReceber.has(clientId)) return false;
        // só entra aqui quem já tem combinado de pagamento (cadastro ou forma declarada)
        return comCadastroDePagamento.has(clientId) || !!clientes.get(clientId)?.formaPagamento;
      })
      .map(([clientId, q]) => {
        const cliente = clientes.get(clientId);
        const capacidade = capacidadeDaCacamba(cliente);
        return {
          clientId,
          cliente: cliente?.name ?? clientId,
          cidade: cliente?.city ?? "",
          volumeM3: q.volumeM3,
          capacidade,
          cargas: capacidade > 0 ? arredondar(q.volumeM3 / capacidade) : 0,
        };
      })
      .sort((a, b) => b.volumeM3 - a.volumeM3);

    const totalFechamento = arredondar(fechamentoComValor.reduce((acc, l) => acc + (l.valor ?? 0), 0));
    const totalConferir = arredondar(conferirComValor.reduce((acc, l) => acc + (l.valor ?? 0), 0));

    let volumeNoMes = 0;
    let cargasNoMes = 0;
    for (const [clientId, q] of quantidadesPorCliente.entries()) {
      volumeNoMes += q.volumeM3;
      const capacidade = capacidadeDaCacamba(clientes.get(clientId));
      cargasNoMes += capacidade > 0 ? q.volumeM3 / capacidade : 0;
    }

    return {
      linhas,
      fechamento,
      conferir,
      detalhados,
      receber,
      semDados,
      totalFechamento,
      totalConferir,
      totalReceber: arredondar(receber.reduce((acc, r) => acc + r.valor, 0)),
      clientesFechamento: new Set(fechamentoComValor.map((l) => l.clientId)).size,
      cargasFechamento: arredondar(fechamentoComValor.reduce((acc, l) => acc + l.cargas, 0)),
      clientesConferir: new Set(conferir.map((l) => l.clientId)).size,
      cargasConferir: arredondar(conferirComValor.reduce((acc, l) => acc + l.cargas, 0)),
      resumoAntecipacao,
      resumoTrocou,
      cargasSemDados: arredondar(semDados.reduce((acc, c) => acc + c.cargas, 0)),
      cargasNoMes: arredondar(cargasNoMes),
      volumeNoMes: arredondar(volumeNoMes),
      clientesComMovimento: quantidadesPorCliente.size,
      semPeso: linhas.filter((l) => l.faltaPeso),
    };
  }, [state.payments, clientes, quantidadesPorCliente, pesos, cargasPorCliente, mes]);

  const lista = useMemo(() => {
    if (filtro === "fechamento_mensal") return dados.fechamento;
    if (filtro === "antecipacao") return dados.conferir;
    return [...dados.fechamento, ...dados.conferir].sort((a, b) =>
      a.cliente.localeCompare(b.cliente, "pt-BR"),
    );
  }, [dados, filtro]);

  const totalLista = useMemo(
    () => arredondar(lista.reduce((acc, l) => acc + (l.valor ?? 0), 0)),
    [lista],
  );
  const cargasLista = useMemo(
    () => arredondar(lista.filter((l) => l.valor != null).reduce((acc, l) => acc + l.cargas, 0)),
    [lista],
  );
  const volumeLista = useMemo(
    () => arredondar(lista.reduce((acc, l) => acc + l.volumeM3, 0)),
    [lista],
  );

  const rotuloFiltro =
    filtro === "fechamento_mensal"
      ? "Fechamento mensal"
      : filtro === "antecipacao"
        ? "Antecipação e trocou, pagou"
        : "Todas as formas";

  const baixarCsv = () => {
    const escapar = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const cabecalho = [
      "Cliente",
      "Cidade",
      "Servico",
      "Cargas equivalentes",
      "Volume (m3)",
      "Base de calculo",
      "Valor unitario",
      "Total",
      "Vencimento",
      "Forma de pagamento",
    ];
    const corpo = lista.map((l) =>
      [
        l.cliente,
        l.cidade,
        l.servico,
        numero(l.cargas),
        numero(l.volumeM3),
        BASE_LABEL[l.base],
        numero(l.valorUnitario),
        l.valor != null ? numero(l.valor) : "a conferir",
        formatDateBR(l.vencimento),
        CONDICAO_LABEL[l.condicao],
      ]
        .map(escapar)
        .join(";"),
    );
    const totalLinha = [
      "TOTAL",
      "",
      "",
      numero(cargasLista),
      numero(volumeLista),
      "",
      "",
      numero(totalLista),
      "",
      rotuloFiltro,
    ]
      .map(escapar)
      .join(";");
    const csv = `\uFEFF${[cabecalho.map(escapar).join(";"), ...corpo, totalLinha].join("\r\n")}`;
    baixarArquivo(new Blob([csv], { type: "text/csv;charset=utf-8;" }), `pagamentos-${mes}.csv`);
  };

  const mesIso = `${mes}-01`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Pagamentos mensais</h1>
          <p className="text-sm text-muted-foreground">
            Quanto pagar a cada cliente pelas cargas que entraram no mês, com a forma de pagamento
            de cada um
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setMes((m) => somaMes(m, -1))}
            title="Mês anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-28 text-center text-sm font-semibold">{mesLabel(mesIso)}</span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setMes((m) => somaMes(m, 1))}
            title="Próximo mês"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          {carregando && <Loader2 className="ml-1 h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="card-soft">
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                Total a pagar
                <span className="ml-1 font-medium normal-case text-muted-foreground">
                  (fechamento mensal)
                </span>
              </p>
              <p className="mt-1 truncate text-2xl font-bold tabular-nums">
                {formatarReais(dados.totalFechamento)}
              </p>
              <p className="text-xs text-muted-foreground">
                {dados.clientesFechamento} cliente{dados.clientesFechamento === 1 ? "" : "s"} ·{" "}
                {numero(dados.cargasFechamento)} carga{dados.cargasFechamento === 1 ? "" : "s"}
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <Wallet className="h-4 w-4" />
            </span>
          </CardContent>
        </Card>

        <Card className="card-soft">
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                A conferir antes de pagar
              </p>
              <p className="mt-1 truncate text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {formatarReais(dados.totalConferir)}
              </p>
              <p className="text-xs text-muted-foreground">
                {dados.clientesConferir} cliente{dados.clientesConferir === 1 ? "" : "s"} ·{" "}
                {numero(dados.cargasConferir)} carga{dados.cargasConferir === 1 ? "" : "s"}
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </span>
          </CardContent>
        </Card>

        <Card className="card-soft">
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                Cargas no mês
              </p>
              <p className="mt-1 truncate text-2xl font-bold tabular-nums">
                {numero(dados.cargasNoMes)}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatM3(dados.volumeNoMes)} m³ no volume · {dados.clientesComMovimento} cliente
                {dados.clientesComMovimento === 1 ? "" : "s"} com movimento
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
              <Truck className="h-4 w-4" />
            </span>
          </CardContent>
        </Card>

        <Card className="card-soft">
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-400">
                Sem dados de pagamento
              </p>
              <p className="mt-1 truncate text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {dados.semDados.length} cliente{dados.semDados.length === 1 ? "" : "s"}
              </p>
              <p className="text-xs text-muted-foreground">
                {numero(dados.cargasSemDados)} carga{dados.cargasSemDados === 1 ? "" : "s"} sem
                valor por carga cadastrado
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <FileWarning className="h-4 w-4" />
            </span>
          </CardContent>
        </Card>
      </div>

      <Card className="card-soft">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="h-4 w-4 text-primary" /> Resumo por forma de pagamento
          </CardTitle>
          <CardDescription>
            As formas diferentes de pagamento da carteira, com o total de cada uma. Só o fechamento
            mensal entra no total a pagar do mês.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="bg-secondary/60 hover:bg-secondary/60">
                  {["Forma de pagamento", "Clientes", "Cargas", "Valor", "Como tratar"].map((t) => (
                    <TableHead
                      key={t}
                      className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      {t}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>
                    <Badge variant="outline" className={BADGE_FECHAMENTO}>
                      Fechamento mensal
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{dados.clientesFechamento}</TableCell>
                  <TableCell className="tabular-nums">{numero(dados.cargasFechamento)}</TableCell>
                  <TableCell className="font-semibold tabular-nums">
                    {formatarReais(dados.totalFechamento)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    Entra no total a pagar do mês. Vencimento no mês seguinte, no dia combinado com
                    cada cliente.
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>
                    <Badge variant="outline" className={BADGE_ANTECIPACAO}>
                      Antecipação de cargas
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{dados.resumoAntecipacao.clientes}</TableCell>
                  <TableCell className="tabular-nums">
                    {numero(dados.resumoAntecipacao.cargas)}
                  </TableCell>
                  <TableCell className="font-semibold tabular-nums">
                    {formatarReais(dados.resumoAntecipacao.valor)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    O cliente já pagou um pacote de cargas adiantado: conferir o saldo antes de
                    pagar.
                  </TableCell>
                </TableRow>
                {dados.resumoTrocou.clientes > 0 || dados.resumoTrocou.cargas > 0 ? (
                  <TableRow>
                    <TableCell>
                      <Badge variant="outline" className={BADGE_TROCOU}>
                        Trocou, pagou
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">{dados.resumoTrocou.clientes}</TableCell>
                    <TableCell className="tabular-nums">
                      {numero(dados.resumoTrocou.cargas)}
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {formatarReais(dados.resumoTrocou.valor)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      O cliente é pago na hora da troca: conferir carga por carga antes de pagar.
                    </TableCell>
                  </TableRow>
                ) : null}
                <TableRow>
                  <TableCell>
                    <Badge variant="outline" className={BADGE_SEM_DADOS}>
                      Sem dados de pagamento
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{dados.semDados.length}</TableCell>
                  <TableCell className="tabular-nums">{numero(dados.cargasSemDados)}</TableCell>
                  <TableCell className="font-semibold text-muted-foreground">—</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    Cadastrar o valor e a base de cálculo no cliente para entrar no fechamento.
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card className="card-soft">
        <CardHeader className="gap-2 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Lista para pagar — {rotuloFiltro}
              </CardTitle>
              <CardDescription className="mt-1 max-w-3xl">
                Volume do mês ÷ capacidade da caçamba (carga cheia) × valor por carga. Vencimento no
                mês seguinte, no dia combinado com cada cliente. Nas condições por m³ ou por
                tonelada, o total usa o volume ou o peso do mês.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Select value={filtro} onValueChange={(v) => setFiltro(v as FiltroForma)}>
                <SelectTrigger className="h-9 w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fechamento_mensal">Fechamento mensal</SelectItem>
                  <SelectItem value="antecipacao">Antecipação e trocou, pagou</SelectItem>
                  <SelectItem value="todas">Todas as formas</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={baixarCsv}
                disabled={lista.length === 0}
              >
                <Download className="mr-1.5 h-4 w-4" /> Baixar CSV
              </Button>
            </div>
          </div>
          {dados.semPeso.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {dados.semPeso.length} condiç{dados.semPeso.length === 1 ? "ão" : "ões"} por
                tonelada estão fora do total: informe o peso do mês em Clientes → Pago → “Peso do
                mês”.
              </span>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="border-primary/20 hover:bg-transparent">
                  {[
                    "Cliente",
                    "Cidade",
                    "Serviço",
                    "Cargas",
                    "Volume",
                    "Valor unitário",
                    "Total",
                    "Vencimento",
                    "Forma de pagamento",
                  ].map((t, i) => (
                    <TableHead
                      key={t}
                      className={`bg-primary text-[11px] font-semibold uppercase tracking-wide text-primary-foreground ${
                        i === 0 ? "rounded-tl-lg" : ""
                      } ${i === 8 ? "rounded-tr-lg" : ""}`}
                    >
                      {t}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lista.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="py-6 text-sm text-muted-foreground">
                      Nenhum cliente em {rotuloFiltro.toLowerCase()} com movimento em{" "}
                      {mesLabel(mesIso)}.
                    </TableCell>
                  </TableRow>
                ) : (
                  lista.map((l) => (
                    <TableRow key={l.paymentId}>
                      <TableCell className="font-medium">
                        {l.cliente}
                        {l.quantidadeAntecipada ? (
                          <span className="block text-[11px] text-muted-foreground">
                            antecipação de {numero(l.quantidadeAntecipada)} carga
                            {l.quantidadeAntecipada === 1 ? "" : "s"}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs">{l.cidade || "—"}</TableCell>
                      <TableCell className="text-xs">{l.servico}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="text-base font-semibold tabular-nums">
                          {numero(l.cargas)}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          = {numero(l.cargas)} de {numero(l.capacidade, 0)} m³
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {formatM3(l.volumeM3)} m³
                        {l.base === "tonelada" && (
                          <span
                            className={`block text-[11px] ${l.faltaPeso ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}
                          >
                            {l.faltaPeso ? "peso não informado" : `${numero(l.toneladas)} t`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {formatarReais(l.valorUnitario)}
                        <span className="block text-[11px] text-muted-foreground">
                          / {BASE_LABEL[l.base]}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {l.valor != null ? (
                          <span className="font-bold tabular-nums">{formatarReais(l.valor)}</span>
                        ) : (
                          <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                            a conferir
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {formatDateBR(l.vencimento)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            l.condicao === "fechamento_mensal"
                              ? BADGE_FECHAMENTO
                              : l.condicao === "antecipacao"
                                ? BADGE_ANTECIPACAO
                                : BADGE_TROCOU
                          }
                        >
                          {CONDICAO_LABEL[l.condicao]}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
                {lista.length > 0 && (
                  <TableRow className="bg-secondary/40 hover:bg-secondary/40">
                    <TableCell colSpan={3} className="text-xs font-semibold">
                      Total da lista
                    </TableCell>
                    <TableCell className="text-xs font-semibold tabular-nums">
                      {numero(cargasLista)}
                    </TableCell>
                    <TableCell className="text-xs font-semibold tabular-nums">
                      {formatM3(volumeLista)} m³
                    </TableCell>
                    <TableCell />
                    <TableCell className="text-sm font-bold tabular-nums text-primary">
                      {formatarReais(totalLista)}
                    </TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card className="card-soft">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <HandCoins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            Antecipação e trocou, pagou — carga por carga
          </CardTitle>
          <CardDescription>
            Quem paga na hora da troca ou já pagou um pacote antecipado. Cada linha mostra o dia da
            carga, a metragem que entrou e o valor correspondente naquele dia.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {dados.detalhados.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              Nenhum cliente com antecipação ou trocou, pagou em {mesLabel(mesIso)}. Defina a
              condição no cadastro do cliente (ícone de lápis → Pago) para ver o detalhamento carga a
              carga aqui.
            </p>
          ) : (
            dados.detalhados.map((d) => (
              <div key={d.paymentId} className="overflow-hidden rounded-lg border">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-secondary/40 px-3 py-2.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{d.cliente}</span>
                      <Badge
                        variant="outline"
                        className={d.condicao === "antecipacao" ? BADGE_ANTECIPACAO : BADGE_TROCOU}
                      >
                        {CONDICAO_LABEL[d.condicao]}
                      </Badge>
                      {d.cidade && (
                        <span className="text-xs text-muted-foreground">{d.cidade}</span>
                      )}
                    </div>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {d.quantidadeAntecipada
                        ? `antecipação de ${numero(d.quantidadeAntecipada)} carga${
                            d.quantidadeAntecipada === 1 ? "" : "s"
                          }`
                        : "carga por carga no mês"}
                    </span>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <span className="block">
                      {d.totalCargas} carga{d.totalCargas === 1 ? "" : "s"} ·{" "}
                      {formatM3(d.totalM3)} m³ · {formatarReais(d.valorUnitario)} /{" "}
                      {BASE_LABEL[d.base]} · total{" "}
                      <b className="text-sm text-foreground">
                        {d.totalValor != null ? formatarReais(d.totalValor) : "a conferir"}
                      </b>
                    </span>
                  </div>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                      {["Dia", "Cargas", "Metragem", "Equivalente", "Valor"].map((t, i) => (
                        <TableHead
                          key={t}
                          className={`text-[11px] font-semibold uppercase tracking-wide text-muted-foreground ${
                            i > 0 ? "text-right" : ""
                          }`}
                        >
                          {t}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.dias.map((dia) => (
                      <TableRow key={`${d.paymentId}-${dia.dia}`}>
                        <TableCell className="whitespace-nowrap text-xs">
                          {formatDateBR(dia.dia)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {dia.cargas}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatM3(dia.volumeM3)} m³
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {numero(dia.equivalente)}
                        </TableCell>
                        <TableCell className="text-right text-xs font-medium tabular-nums">
                          {dia.valor != null ? formatarReais(dia.valor) : "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-secondary/40 hover:bg-secondary/40">
                      <TableCell className="text-xs font-semibold">Total do cliente</TableCell>
                      <TableCell className="text-right text-xs font-semibold tabular-nums">
                        {d.totalCargas}
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold tabular-nums">
                        {formatM3(d.totalM3)} m³
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold tabular-nums">
                        {numero(d.totalEquivalente)}
                      </TableCell>
                      <TableCell className="text-right text-sm font-bold tabular-nums">
                        {d.totalValor != null ? formatarReais(d.totalValor) : "a conferir"}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {dados.semPeso.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Por tonelada, sem peso do mês
            </CardTitle>
            <CardDescription>
              Condições por tonelada que ainda não têm o peso de {mesLabel(mesIso)} informado — não
              entram no total até o peso ser lançado em Clientes → Pago → “Peso do mês”.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-72 overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/60 hover:bg-secondary/60">
                    <TableHead className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cliente
                    </TableHead>
                    <TableHead className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cidade
                    </TableHead>
                    <TableHead className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Valor por tonelada
                    </TableHead>
                    <TableHead className="text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Volume do mês
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.semPeso.map((l) => (
                    <TableRow key={l.paymentId}>
                      <TableCell className="py-2 text-sm font-medium">{l.cliente}</TableCell>
                      <TableCell className="py-2 text-xs">{l.cidade || "—"}</TableCell>
                      <TableCell className="py-2 text-xs tabular-nums">
                        {formatarReais(l.valorUnitario)} / t
                      </TableCell>
                      <TableCell className="py-2 text-right text-xs tabular-nums">
                        {formatM3(l.volumeM3)} m³
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {dados.receber.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Receipt className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              Clientes que pagam a Multiplus
            </CardTitle>
            <CardDescription>
              Valores mensais combinados em que o cliente paga a Multiplus, com a data de emissão do
              boleto quando informada.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/60 hover:bg-secondary/60">
                    {["Cliente", "Cidade", "Valor mensal", "Boleto emitido em"].map((t, i) => (
                      <TableHead
                        key={t}
                        className={`text-[11px] font-semibold uppercase tracking-wide text-muted-foreground ${
                          i === 2 ? "text-right" : ""
                        }`}
                      >
                        {t}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.receber.map((r) => (
                    <TableRow key={r.paymentId}>
                      <TableCell className="font-medium">{r.cliente}</TableCell>
                      <TableCell className="text-xs">{r.cidade || "—"}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatarReais(r.valor)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {r.boletoEmissao ? (
                          formatDateBR(r.boletoEmissao)
                        ) : (
                          <span className="text-muted-foreground">não informado</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-secondary/40 hover:bg-secondary/40">
                    <TableCell colSpan={2} className="text-xs font-semibold">
                      Total a receber
                    </TableCell>
                    <TableCell className="text-right text-sm font-bold tabular-nums text-sky-700 dark:text-sky-400">
                      {formatarReais(dados.totalReceber)}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {dados.semDados.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileWarning className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              Clientes com movimento e sem valor cadastrado
            </CardTitle>
            <CardDescription>
              Tiveram carga em {mesLabel(mesIso)} e não têm valor por carga, m³ ou tonelada
              cadastrado. Ficam fora do total até o cadastro ser completado em Clientes → Pago.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-72 overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/60 hover:bg-secondary/60">
                    <TableHead className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cliente
                    </TableHead>
                    <TableHead className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cidade
                    </TableHead>
                    <TableHead className="text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Volume do mês
                    </TableHead>
                    <TableHead className="text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cargas equivalentes
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.semDados.map((c) => (
                    <TableRow key={c.clientId}>
                      <TableCell className="py-2 text-sm font-medium">{c.cliente}</TableCell>
                      <TableCell className="py-2 text-xs">{c.cidade || "—"}</TableCell>
                      <TableCell className="py-2 text-right text-xs tabular-nums">
                        {formatM3(c.volumeM3)} m³
                      </TableCell>
                      <TableCell className="py-2 text-right text-xs tabular-nums">
                        {numero(c.cargas)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
