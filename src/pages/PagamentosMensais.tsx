import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  FileWarning,
  HandCoins,
  Loader2,
  Receipt,
  Truck,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { formatDateBR, formatM3, MESES, mesLabel } from "@/lib/geo";
import { formatarReais, parseNumero } from "@/lib/pagamento";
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

/** equivalente com duas casas fixas (1,00 / 0,54) */
const numeroFixo = (v: number) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "03/11/2026 ter" */
function dataComDiaSemana(iso: string): string {
  const [ano, mesNum, dia] = iso.split("-").map(Number);
  const d = new Date(ano, (mesNum || 1) - 1, dia || 1);
  return `${formatDateBR(iso)} ${DIAS_CURTOS[d.getDay()] ?? ""}`.trim();
}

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
  const { state, role, carregarColetasDetalheDoMes, carregarPesosDoMes, savePaymentWeight } =
    useData();
  /** só o coordenador pode gravar o peso do mês (regra também aplicada no banco) */
  const podeEditarPeso = role === "coordenador";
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
  const [pesosTexto, setPesosTexto] = useState<Record<string, string>>({});
  const [salvandoPeso, setSalvandoPeso] = useState<Record<string, boolean>>({});
  const pesosSalvos = useRef<Record<string, number>>({});
  const mesAtual = useRef(mes);
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState<FiltroForma>("fechamento_mensal");
  const [linhaDetalhe, setLinhaDetalhe] = useState<LinhaPagamento | null>(null);

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    void Promise.all([carregarColetasDetalheDoMes(mes), carregarPesosDoMes(mes)]).then(
      ([linhasColetas, listaPesos]) => {
        if (!ativo) return;
        mesAtual.current = mes;
        setColetas(linhasColetas);
        const mapa: Record<string, number> = {};
        const texto: Record<string, string> = {};
        for (const p of listaPesos) {
          mapa[p.paymentId] = p.toneladas;
          texto[p.paymentId] = p.toneladas.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
        }
        pesosSalvos.current = mapa;
        setPesos(mapa);
        setPesosTexto(texto);
        setSalvandoPeso({});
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
    const diasPorLinha: Record<string, DetalheDia[]> = {};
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

      // detalhamento dia a dia do mês (usado no clique da coluna Cargas)
      const porDia = new Map<string, { cargas: number; volumeM3: number }>();
      for (const c of cargasPorCliente.get(p.clientId) ?? []) {
        if (c.volumeM3 <= 0) continue;
        const atual = porDia.get(c.date) ?? { cargas: 0, volumeM3: 0 };
        atual.cargas += c.cargas;
        atual.volumeM3 += c.volumeM3;
        porDia.set(c.date, atual);
      }
      const diasDoMes: DetalheDia[] = [...porDia.entries()]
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
      diasPorLinha[p.id] = diasDoMes;

      // antecipação e trocou/pagou: usa o mesmo detalhamento, carga por carga
      if (condicao === "antecipacao" || condicao === "trocou_pagou") {
        const totalDiario = diasDoMes.some((d) => d.valor != null)
          ? arredondar(diasDoMes.reduce((acc, d) => acc + (d.valor ?? 0), 0))
          : null;
        // a lista usa o mesmo total do detalhamento, carga por carga
        if (totalDiario != null) registro.valor = totalDiario;
        // por tonelada o peso é do mês, não do dia: usa o total mensal
        const totalValor = totalDiario ?? (p.base === "tonelada" ? registro.valor : null);
        detalhados.push({
          paymentId: p.id,
          cliente: cliente.name,
          cidade: cliente.city ?? "",
          condicao,
          base: p.base,
          valorUnitario,
          quantidadeAntecipada: p.quantidadeAntecipada ?? null,
          totalCargas: diasDoMes.reduce((acc, d) => acc + d.cargas, 0),
          totalM3: arredondar(diasDoMes.reduce((acc, d) => acc + d.volumeM3, 0)),
          totalEquivalente: arredondar(diasDoMes.reduce((acc, d) => acc + d.equivalente, 0)),
          totalValor,
          dias: diasDoMes,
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
      diasPorLinha,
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

  /** dados do modal aberto ao clicar no número da coluna Cargas */
  const detalheCargas = useMemo(() => {
    if (!linhaDetalhe) return null;
    const dias = dados.diasPorLinha[linhaDetalhe.paymentId] ?? [];
    const totalCargas = dias.reduce((acc, d) => acc + d.cargas, 0);
    const totalVolume = arredondar(dias.reduce((acc, d) => acc + d.volumeM3, 0));
    const totalEquivalente = arredondar(dias.reduce((acc, d) => acc + d.equivalente, 0));
    const totalValor = dias.some((d) => d.valor != null)
      ? arredondar(dias.reduce((acc, d) => acc + (d.valor ?? 0), 0))
      : linhaDetalhe.valor;
    const [ano, mesNum] = mes.split("-").map(Number);
    const explicacao =
      linhaDetalhe.base === "carga"
        ? `Quantidade de cargas = soma das trocas com volume de material no mês. Cada troca de caçamba conta uma carga; quando o volume sai menor que a carga cheia (${numero(linhaDetalhe.capacidade, 0)} m³), o valor é proporcional ao volume.`
        : linhaDetalhe.base === "m3"
          ? `Quantidade de cargas = soma das trocas com volume de material no mês. Nesta condição por m³, o valor do dia é o volume que entrou × ${formatarReais(linhaDetalhe.valorUnitario)} por m³.`
          : `Quantidade de cargas = soma das trocas com volume de material no mês. Nesta condição por tonelada, o valor usa o peso informado no mês × ${formatarReais(linhaDetalhe.valorUnitario)} por tonelada; por isso o valor não é aberto por dia.`;
    return {
      linha: linhaDetalhe,
      dias,
      totalCargas,
      totalVolume,
      totalEquivalente,
      totalValor,
      explicacao,
      mesPorExtenso: `${MESES[(mesNum || 1) - 1] ?? mes}${ano ? `/${ano}` : ""}`,
    };
  }, [linhaDetalhe, dados.diasPorLinha, mes]);

  const rotuloFiltro =
    filtro === "fechamento_mensal"
      ? "Fechamento mensal"
      : filtro === "antecipacao"
        ? "Antecipação e trocou, pagou"
        : "Todas as formas";

  /** lista atual (com o peso já preenchido) em uma planilha Excel de verdade */
  const exportarExcel = async () => {
    const XLSX = await import("xlsx");
    const cabecalho = [
      "Cliente",
      "Cidade",
      "Serviço",
      "Cargas (equiv.)",
      "Volume (m³)",
      "Peso (t)",
      "Base",
      "Valor unitário (R$)",
      "Total (R$)",
      "Vencimento",
      "Forma de pagamento",
    ];
    const corpo = lista.map((l) => [
      l.cliente,
      l.cidade,
      l.servico,
      l.cargas,
      l.volumeM3,
      l.toneladas > 0 ? l.toneladas : "",
      BASE_LABEL[l.base],
      l.valorUnitario,
      l.valor ?? "",
      formatDateBR(l.vencimento),
      CONDICAO_LABEL[l.condicao],
    ]);
    const totalLinha = [
      "TOTAL",
      "",
      "",
      cargasLista,
      volumeLista,
      "",
      "",
      "",
      totalLista,
      "",
      rotuloFiltro,
    ];
    const ws = XLSX.utils.aoa_to_sheet([cabecalho, ...corpo, totalLinha]);
    ws["!cols"] = [36, 16, 22, 13, 12, 10, 9, 16, 14, 12, 20].map((wch) => ({ wch }));
    if (lista.length > 0) ws["!autofilter"] = { ref: `A1:K${lista.length + 1}` };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, mes);
    XLSX.writeFile(wb, `pagamentos-${mes}.xlsx`);
    toast.success(`${lista.length} cliente(s) exportado(s) para Excel.`);
  };

  /** digita o peso: recalcula o total no mesmo instante */
  const atualizarPeso = (linha: LinhaPagamento, texto: string) => {
    setPesosTexto((prev) => ({ ...prev, [linha.paymentId]: texto }));
    const n = parseNumero(texto);
    setPesos((prev) => {
      const next = { ...prev };
      if (n != null && n > 0) next[linha.paymentId] = n;
      else delete next[linha.paymentId];
      return next;
    });
  };

  /** grava o peso do mês (e limpa quando o campo é esvaziado) */
  const salvarPeso = async (linha: LinhaPagamento) => {
    const n = parseNumero(pesosTexto[linha.paymentId] ?? "");
    const toneladas = n != null && n > 0 ? n : null;
    if ((pesosSalvos.current[linha.paymentId] ?? null) === toneladas) {
      // campo vazio/inválido sem peso manual: volta a mostrar o peso do histórico
      if (toneladas == null && pesosTexto[linha.paymentId] !== undefined) {
        setPesosTexto((prev) => {
          const next = { ...prev };
          delete next[linha.paymentId];
          return next;
        });
      }
      return;
    }
    const mesSalvo = mes;
    setSalvandoPeso((prev) => ({ ...prev, [linha.paymentId]: true }));
    const erro = await savePaymentWeight({
      paymentId: linha.paymentId,
      clientId: linha.clientId,
      month: `${mes}-01`,
      toneladas,
    });
    setSalvandoPeso((prev) => {
      const next = { ...prev };
      delete next[linha.paymentId];
      return next;
    });
    if (erro) {
      toast.error("Não foi possível salvar o peso do mês", { description: erro });
      if (mesAtual.current === mesSalvo) {
        const anterior = pesosSalvos.current[linha.paymentId];
        setPesos((prev) => {
          const next = { ...prev };
          if (anterior != null) next[linha.paymentId] = anterior;
          else delete next[linha.paymentId];
          return next;
        });
        setPesosTexto((prev) => {
          const next = { ...prev };
          if (anterior != null) {
            next[linha.paymentId] = anterior.toLocaleString("pt-BR", {
              maximumFractionDigits: 2,
            });
          } else {
            delete next[linha.paymentId];
          }
          return next;
        });
      }
      return;
    }
    pesosSalvos.current[linha.paymentId] = toneladas ?? 0;
    if (toneladas == null) delete pesosSalvos.current[linha.paymentId];
    if (mesAtual.current === mesSalvo) {
      setPesosTexto((prev) => {
        const next = { ...prev };
        if (toneladas != null) {
          next[linha.paymentId] = toneladas.toLocaleString("pt-BR", {
            maximumFractionDigits: 2,
          });
        } else {
          delete next[linha.paymentId];
        }
        return next;
      });
    }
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
                <TableRow className="bg-primary hover:bg-primary">
                  {["Forma de pagamento", "Clientes", "Cargas", "Valor", "Como tratar"].map((t) => (
                    <TableHead
                      key={t}
                      className="h-8 px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground"
                    >
                      {t}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="px-2 py-1">
                    <Badge variant="outline" className={`${BADGE_FECHAMENTO} px-1.5 py-0 text-[10px]`}>
                      Fechamento mensal
                    </Badge>
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {dados.clientesFechamento}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {numero(dados.cargasFechamento)}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs font-semibold tabular-nums">
                    {formatarReais(dados.totalFechamento)}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-[11px] text-muted-foreground">
                    Entra no total a pagar do mês. Vencimento no mês seguinte, no dia combinado com
                    cada cliente.
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="px-2 py-1">
                    <Badge
                      variant="outline"
                      className={`${BADGE_ANTECIPACAO} px-1.5 py-0 text-[10px]`}
                    >
                      Antecipação de cargas
                    </Badge>
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {dados.resumoAntecipacao.clientes}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {numero(dados.resumoAntecipacao.cargas)}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs font-semibold tabular-nums">
                    {formatarReais(dados.resumoAntecipacao.valor)}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-[11px] text-muted-foreground">
                    O cliente já pagou um pacote de cargas adiantado: conferir o saldo antes de
                    pagar.
                  </TableCell>
                </TableRow>
                {dados.resumoTrocou.clientes > 0 || dados.resumoTrocou.cargas > 0 ? (
                  <TableRow>
                    <TableCell className="px-2 py-1">
                      <Badge variant="outline" className={`${BADGE_TROCOU} px-1.5 py-0 text-[10px]`}>
                        Trocou, pagou
                      </Badge>
                    </TableCell>
                    <TableCell className="px-2 py-1 text-xs tabular-nums">
                      {dados.resumoTrocou.clientes}
                    </TableCell>
                    <TableCell className="px-2 py-1 text-xs tabular-nums">
                      {numero(dados.resumoTrocou.cargas)}
                    </TableCell>
                    <TableCell className="px-2 py-1 text-xs font-semibold tabular-nums">
                      {formatarReais(dados.resumoTrocou.valor)}
                    </TableCell>
                    <TableCell className="px-2 py-1 text-[11px] text-muted-foreground">
                      O cliente é pago na hora da troca: conferir carga por carga antes de pagar.
                    </TableCell>
                  </TableRow>
                ) : null}
                <TableRow>
                  <TableCell className="px-2 py-1">
                    <Badge variant="outline" className={`${BADGE_SEM_DADOS} px-1.5 py-0 text-[10px]`}>
                      Sem dados de pagamento
                    </Badge>
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {dados.semDados.length}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs tabular-nums">
                    {numero(dados.cargasSemDados)}
                  </TableCell>
                  <TableCell className="px-2 py-1 text-xs font-semibold text-muted-foreground">
                    —
                  </TableCell>
                  <TableCell className="px-2 py-1 text-[11px] text-muted-foreground">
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
                className="h-9 border-emerald-600/40 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                onClick={() => void exportarExcel()}
                disabled={lista.length === 0}
              >
                <FileSpreadsheet className="mr-1.5 h-4 w-4" /> Baixar Excel
              </Button>
            </div>
          </div>
          {dados.semPeso.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {dados.semPeso.length} condiç{dados.semPeso.length === 1 ? "ão" : "ões"} por
                tonelada estão fora do total: preencha o peso do mês na coluna “Peso (t)” da planilha
                abaixo para calcular o valor na hora.
              </span>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-md border border-border shadow-sm">
            <Table className="border-collapse text-xs [&_td]:border-r [&_td]:border-border/60 [&_td:last-child]:border-r-0 [&_th]:border-r [&_th]:border-primary-foreground/20 [&_th:last-child]:border-r-0">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 rounded-tl-md bg-primary px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Cliente
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Cidade
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Serviço
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-right text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Cargas
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-right text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Volume
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-right text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Peso (t)
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-right text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Valor unitário
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-right text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Total
                  </TableHead>
                  <TableHead className="h-8 bg-primary px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Vencimento
                  </TableHead>
                  <TableHead className="h-8 rounded-tr-md bg-primary px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                    Forma de pagamento
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lista.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="py-6 text-sm text-muted-foreground">
                      Nenhum cliente em {rotuloFiltro.toLowerCase()} com movimento em{" "}
                      {mesLabel(mesIso)}.
                    </TableCell>
                  </TableRow>
                ) : (
                  lista.map((l) => (
                    <TableRow
                      key={l.paymentId}
                      className="hover:bg-primary/5 dark:hover:bg-primary/10"
                    >
                      <TableCell className="whitespace-nowrap px-2 py-1 text-xs font-medium leading-tight">
                        {l.cliente}
                        {l.quantidadeAntecipada ? (
                          <span className="block text-[10px] font-normal text-muted-foreground">
                            antecipação de {numero(l.quantidadeAntecipada)} carga
                            {l.quantidadeAntecipada === 1 ? "" : "s"}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-[11px]">
                        {l.cidade || "—"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-[11px]">
                        {l.servico}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => setLinhaDetalhe(l)}
                          title="Ver as cargas do mês"
                          aria-label={`Ver as cargas de ${l.cliente} em ${mesLabel(mesIso)}`}
                          className="rounded-sm text-xs font-semibold tabular-nums text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                        >
                          {numero(l.cargas)}
                        </button>
                        <span className="block text-[10px] font-normal text-muted-foreground">
                          = {numero(l.cargas)} de {numero(l.capacidade, 0)} m³
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-right text-[11px] tabular-nums">
                        {formatM3(l.volumeM3)} m³
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-right">
                        {l.base === "tonelada" ? (
                          <div className="flex items-center justify-end gap-1">
                            <Input
                              value={
                                pesosTexto[l.paymentId] ??
                                (l.toneladas > 0 ? numero(l.toneladas) : "")
                              }
                              onChange={(e) => atualizarPeso(l, e.target.value)}
                              onBlur={() => void salvarPeso(l)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                              }}
                              inputMode="decimal"
                              placeholder="0"
                              disabled={!podeEditarPeso}
                              title={
                                !podeEditarPeso
                                  ? "Somente o coordenador pode informar o peso do mês"
                                  : pesosTexto[l.paymentId] == null && l.toneladas > 0
                                    ? "Peso lançado no histórico do mês — edite para ajustar"
                                    : "Informe o peso do mês em toneladas"
                              }
                              aria-label={`Peso do mês de ${l.cliente}, em toneladas`}
                              className={`h-6 w-16 rounded-sm border-border/80 bg-background px-1 text-right text-[11px] tabular-nums ${
                                l.faltaPeso ? "border-amber-400 bg-amber-50 dark:bg-amber-950/40" : ""
                              }`}
                            />
                            <span className="text-[10px] text-muted-foreground">t</span>
                            {salvandoPeso[l.paymentId] && (
                              <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                            )}
                          </div>
                        ) : l.toneladas > 0 ? (
                          <span
                            className="text-[11px] tabular-nums"
                            title="Peso lançado no histórico do mês"
                          >
                            {numero(l.toneladas)} t
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-right text-[11px] tabular-nums">
                        {formatarReais(l.valorUnitario)}
                        <span className="block text-[10px] text-muted-foreground">
                          / {BASE_LABEL[l.base]}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-right">
                        {l.valor != null ? (
                          <span className="text-xs font-semibold tabular-nums">
                            {formatarReais(l.valor)}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                            a conferir
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1 text-[11px] tabular-nums">
                        {formatDateBR(l.vencimento)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1">
                        <Badge
                          variant="outline"
                          className={`px-1.5 py-0 text-[10px] font-medium ${
                            l.condicao === "fechamento_mensal"
                              ? BADGE_FECHAMENTO
                              : l.condicao === "antecipacao"
                                ? BADGE_ANTECIPACAO
                                : BADGE_TROCOU
                          }`}
                        >
                          {CONDICAO_LABEL[l.condicao]}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
                {lista.length > 0 && (
                  <TableRow className="border-t-2 border-primary/40 bg-primary/5 hover:bg-primary/5 dark:bg-primary/10 dark:hover:bg-primary/10">
                    <TableCell colSpan={3} className="px-2 py-1 text-[11px] font-semibold">
                      TOTAL DA LISTA
                    </TableCell>
                    <TableCell className="px-2 py-1 text-right text-[11px] font-semibold tabular-nums">
                      {numero(cargasLista)}
                    </TableCell>
                    <TableCell className="px-2 py-1 text-right text-[11px] font-semibold tabular-nums">
                      {formatM3(volumeLista)} m³
                    </TableCell>
                    <TableCell className="px-2 py-1" />
                    <TableCell className="px-2 py-1" />
                    <TableCell className="px-2 py-1 text-right text-xs font-bold tabular-nums">
                      {formatarReais(totalLista)}
                    </TableCell>
                    <TableCell className="px-2 py-1" />
                    <TableCell className="px-2 py-1" />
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
        <CardContent className="space-y-1.5">
          {dados.detalhados.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              Nenhum cliente com antecipação ou trocou, pagou em {mesLabel(mesIso)}. Defina a
              condição no cadastro do cliente (ícone de lápis → Pago) para ver o detalhamento carga a
              carga aqui.
            </p>
          ) : (
            dados.detalhados.map((d) => (
              <div key={d.paymentId} className="overflow-hidden rounded-md border">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-secondary/40 px-2 py-1.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold">{d.cliente}</span>
                      <Badge
                        variant="outline"
                        className={`px-1.5 py-0 text-[10px] font-medium ${
                          d.condicao === "antecipacao" ? BADGE_ANTECIPACAO : BADGE_TROCOU
                        }`}
                      >
                        {CONDICAO_LABEL[d.condicao]}
                      </Badge>
                      {d.cidade && (
                        <span className="text-[11px] text-muted-foreground">{d.cidade}</span>
                      )}
                    </div>
                    <span className="block text-[10px] text-muted-foreground">
                      {d.quantidadeAntecipada
                        ? `antecipação de ${numero(d.quantidadeAntecipada)} carga${
                            d.quantidadeAntecipada === 1 ? "" : "s"
                          }`
                        : "carga por carga no mês"}
                    </span>
                  </div>
                  <div className="text-right text-[11px] text-muted-foreground">
                    <span className="block">
                      {d.totalCargas} carga{d.totalCargas === 1 ? "" : "s"} ·{" "}
                      {formatM3(d.totalM3)} m³ · {formatarReais(d.valorUnitario)} /{" "}
                      {BASE_LABEL[d.base]} · total{" "}
                      <b className="text-xs text-foreground">
                        {d.totalValor != null ? formatarReais(d.totalValor) : "a conferir"}
                      </b>
                    </span>
                  </div>
                </div>
                <Table className="text-xs [&_td]:border-r [&_td]:border-border/50 [&_td:last-child]:border-r-0 [&_th]:border-r [&_th]:border-border/50 [&_th:last-child]:border-r-0">
                  <TableHeader>
                    <TableRow className="bg-primary hover:bg-primary">
                      {["Dia", "Cargas", "Metragem", "Equivalente", "Valor"].map((t, i) => (
                        <TableHead
                          key={t}
                          className={`h-7 px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground ${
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
                        <TableCell className="whitespace-nowrap px-2 py-1 text-[11px]">
                          {formatDateBR(dia.dia)}
                        </TableCell>
                        <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
                          {dia.cargas}
                        </TableCell>
                        <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
                          {formatM3(dia.volumeM3)} m³
                        </TableCell>
                        <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
                          {numero(dia.equivalente)}
                        </TableCell>
                        <TableCell className="px-2 py-1 text-right text-[11px] font-medium tabular-nums">
                          {dia.valor != null ? formatarReais(dia.valor) : "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-secondary/40 hover:bg-secondary/40">
                      <TableCell className="px-2 py-1 text-[11px] font-semibold">
                        Total do cliente
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] font-semibold tabular-nums">
                        {d.totalCargas}
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] font-semibold tabular-nums">
                        {formatM3(d.totalM3)} m³
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] font-semibold tabular-nums">
                        {numero(d.totalEquivalente)}
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-xs font-bold tabular-nums">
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
              Condições por tonelada que ainda não têm o peso de {mesLabel(mesIso)} informado.
              Preencha o peso na coluna “Peso (t)” da lista para o total ser calculado na hora.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-72 overflow-auto rounded-md border">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow className="bg-primary hover:bg-primary">
                    {["Cliente", "Cidade", "Valor por tonelada", "Volume do mês"].map((t, i) => (
                      <TableHead
                        key={t}
                        className={`h-8 px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground ${
                          i === 3 ? "text-right" : ""
                        }`}
                      >
                        {t}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.semPeso.map((l) => (
                    <TableRow key={l.paymentId}>
                      <TableCell className="px-2 py-1 text-[11px] font-medium">{l.cliente}</TableCell>
                      <TableCell className="px-2 py-1 text-[11px]">{l.cidade || "—"}</TableCell>
                      <TableCell className="px-2 py-1 text-[11px] tabular-nums">
                        {formatarReais(l.valorUnitario)} / t
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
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
                  <TableRow className="bg-primary hover:bg-primary">
                    {["Cliente", "Cidade", "Valor mensal", "Boleto emitido em"].map((t, i) => (
                      <TableHead
                        key={t}
                        className={`h-8 px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground ${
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
                  <TableRow className="bg-primary hover:bg-primary">
                    {["Cliente", "Cidade", "Volume do mês", "Cargas equivalentes"].map((t, i) => (
                      <TableHead
                        key={t}
                        className={`h-8 px-2 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground ${
                          i > 1 ? "text-right" : ""
                        }`}
                      >
                        {t}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.semDados.map((c) => (
                    <TableRow key={c.clientId}>
                      <TableCell className="px-2 py-1 text-[11px] font-medium">{c.cliente}</TableCell>
                      <TableCell className="px-2 py-1 text-[11px]">{c.cidade || "—"}</TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
                        {formatM3(c.volumeM3)} m³
                      </TableCell>
                      <TableCell className="px-2 py-1 text-right text-[11px] tabular-nums">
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

      <Dialog
        open={!!detalheCargas}
        onOpenChange={(aberto) => {
          if (!aberto) setLinhaDetalhe(null);
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-3xl overflow-y-auto p-6">
          {detalheCargas && (
            <>
              <div className="space-y-2 pr-8">
                <DialogTitle className="text-2xl font-semibold leading-tight">
                  {detalheCargas.linha.cliente}
                </DialogTitle>
                <DialogDescription className="text-sm">
                  Cargas de {detalheCargas.mesPorExtenso} · {detalheCargas.totalCargas} carga
                  {detalheCargas.totalCargas === 1 ? "" : "s"} ·{" "}
                  {formatM3(detalheCargas.totalVolume)} m³ ·{" "}
                  {formatarReais(detalheCargas.linha.valorUnitario)} por{" "}
                  {BASE_LABEL[detalheCargas.linha.base]} · total{" "}
                  <strong className="font-semibold text-foreground">
                    {detalheCargas.totalValor != null
                      ? formatarReais(detalheCargas.totalValor)
                      : "a conferir"}
                  </strong>
                </DialogDescription>
              </div>

              <div className="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-primary hover:bg-primary">
                      {["Data", "Volume", "Trocas", "Equivalente", "Valor"].map((t, i) => (
                        <TableHead
                          key={t}
                          className={`h-10 px-3 text-[11px] font-semibold uppercase tracking-wide text-primary-foreground ${
                            i === 1 || i === 2 ? "text-center" : ""
                          } ${i > 2 ? "text-right" : ""}`}
                        >
                          {t}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detalheCargas.dias.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">
                          Sem cargas com volume neste mês.
                        </TableCell>
                      </TableRow>
                    ) : (
                      detalheCargas.dias.map((dia) => (
                        <TableRow key={dia.dia}>
                          <TableCell className="whitespace-nowrap px-3 py-2 text-sm">
                            {dataComDiaSemana(dia.dia)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-center text-sm tabular-nums">
                            {formatM3(dia.volumeM3)} m³
                          </TableCell>
                          <TableCell className="px-3 py-2 text-center text-sm tabular-nums">
                            {dia.cargas}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right text-sm tabular-nums">
                            {numeroFixo(dia.equivalente)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right text-sm tabular-nums">
                            {dia.valor != null ? formatarReais(dia.valor) : "—"}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                    <TableRow className="bg-secondary/50 hover:bg-secondary/50">
                      <TableCell className="px-3 py-2 text-sm font-semibold">
                        {detalheCargas.dias.length} dia(s)
                      </TableCell>
                      <TableCell className="px-3 py-2 text-center text-sm font-semibold tabular-nums">
                        {formatM3(detalheCargas.totalVolume)} m³
                      </TableCell>
                      <TableCell className="px-3 py-2 text-center text-sm font-semibold tabular-nums">
                        {detalheCargas.totalCargas}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right text-sm font-semibold tabular-nums">
                        {numeroFixo(detalheCargas.totalEquivalente)}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right text-sm font-bold tabular-nums">
                        {detalheCargas.totalValor != null
                          ? formatarReais(detalheCargas.totalValor)
                          : "a conferir"}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              <p className="text-sm leading-relaxed text-muted-foreground">
                {detalheCargas.explicacao}
              </p>

              <div className="space-y-1 text-sm">
                {detalheCargas.linha.base === "tonelada" &&
                  detalheCargas.linha.toneladas > 0 && (
                    <p>
                      <span className="text-muted-foreground">Peso do mês: </span>
                      <span className="font-semibold">
                        {numero(detalheCargas.linha.toneladas)} t
                      </span>
                    </p>
                  )}
                <p>
                  <span className="text-muted-foreground">Forma de pagamento: </span>
                  <span className="font-semibold">
                    {CONDICAO_LABEL[detalheCargas.linha.condicao]}
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">Vencimento: </span>
                  <span className="font-semibold">
                    {formatDateBR(detalheCargas.linha.vencimento)}
                  </span>
                </p>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
