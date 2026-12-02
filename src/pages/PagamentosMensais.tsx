import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Loader2, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { formatM3, mesLabel } from "@/lib/geo";
import {
  BASE_CALCULO_LABEL,
  formatarQuantidade,
  formatarReais,
  quantidadeDaBase,
  rotuloMes,
  valorAPagarDoMes,
  type QuantidadeMes,
} from "@/lib/pagamento";
import type { BaseCalculo, Client } from "@/lib/types";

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

/** linha de pagamento pronta para o financeiro */
interface Linha {
  paymentId: string;
  clientId: string;
  cliente: string;
  cidade: string;
  servico: string | null;
  base: BaseCalculo;
  quantidade: number;
  unidade: string;
  valorUnitario: number;
  valor: number;
  formaPagamento: string | null;
  modalidade: string | null;
  maquina: string | null;
  pesoInformado: boolean;
}

interface Grupo {
  clientId: string;
  cliente: string;
  cidade: string;
  formaPagamento: string | null;
  linhas: Linha[];
  total: number;
}

const UNIDADE: Record<BaseCalculo, string> = { carga: "cargas", m3: "m³", tonelada: "t" };

export default function PagamentosMensais() {
  const { state, carregarQuantidadesDoMes, carregarPesosDoMes } = useData();
  const [mes, setMes] = useState(mesFechado);
  const [quantidades, setQuantidades] = useState<
    Array<{ clientId: string; volumeM3: number; toneladas: number; cargas: number }>
  >([]);
  const [pesos, setPesos] = useState<Record<string, number>>({});
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    void Promise.all([carregarQuantidadesDoMes(mes), carregarPesosDoMes(mes)]).then(
      ([quants, listaPesos]) => {
        if (!ativo) return;
        setQuantidades(quants);
        const mapa: Record<string, number> = {};
        for (const p of listaPesos) mapa[p.paymentId] = p.toneladas;
        setPesos(mapa);
        setCarregando(false);
      },
    );
    return () => {
      ativo = false;
    };
  }, [mes, carregarQuantidadesDoMes, carregarPesosDoMes]);

  const clientes = useMemo(() => {
    const mapa = new Map<string, Client>();
    for (const c of state.clients) mapa.set(c.id, c);
    return mapa;
  }, [state.clients]);

  const quantidadesPorCliente = useMemo(() => {
    const mapa = new Map<string, QuantidadeMes>();
    for (const q of quantidades) {
      mapa.set(q.clientId, {
        volumeM3: q.volumeM3,
        toneladas: q.toneladas,
        cargas: q.cargas,
      });
    }
    return mapa;
  }, [quantidades]);

  /** tudo o que o financeiro precisa ver, separado por situação */
  const dados = useMemo(() => {
    const zerado: QuantidadeMes = { volumeM3: 0, toneladas: 0, cargas: 0 };
    const linhas: Linha[] = [];
    const pendentes: Array<{ cliente: string; base: BaseCalculo; motivo: string }> = [];
    const semMovimento: Array<{ cliente: string; base: BaseCalculo }> = [];
    const semBase: Array<{
      cliente: string;
      valor: string;
      formaPagamento: string | null;
      modalidade: string | null;
      maquina: string | null;
      servico: string | null;
    }> = [];
    const comCondicao = new Set<string>();

    for (const p of state.payments) {
      if (!p.clientId) continue;
      const cliente = clientes.get(p.clientId);
      if (!cliente) continue;
      comCondicao.add(p.clientId);
      const coletado = quantidadesPorCliente.get(p.clientId) ?? zerado;

      if (!p.base) {
        semBase.push({
          cliente: cliente.name,
          valor: p.valor || "—",
          formaPagamento: cliente.formaPagamento ?? null,
          modalidade: p.modalidade ?? null,
          maquina: p.maquina ?? null,
          servico: p.servico ?? null,
        });
        continue;
      }

      const pesoInformado = pesos[p.id];
      const usado: QuantidadeMes = {
        ...coletado,
        toneladas: pesoInformado ?? coletado.toneladas,
      };
      const quantidade = quantidadeDaBase(p.base, usado);
      const valor = valorAPagarDoMes(p.base, p.valorUnitario, usado);

      if (valor == null) {
        const temValor = !!p.valorUnitario && p.valorUnitario > 0;
        const teveMovimento = usado.volumeM3 > 0 || usado.cargas > 0;
        if (!temValor) {
          pendentes.push({
            cliente: cliente.name,
            base: p.base,
            motivo: "valor por unidade não informado",
          });
        } else if (!teveMovimento) {
          // sem coleta no mês: não há o que pagar
          semMovimento.push({ cliente: cliente.name, base: p.base });
        } else if (p.base === "tonelada") {
          pendentes.push({
            cliente: cliente.name,
            base: p.base,
            motivo: "peso do mês não informado",
          });
        } else {
          pendentes.push({
            cliente: cliente.name,
            base: p.base,
            motivo: "sem quantidade lançada no mês",
          });
        }
        continue;
      }

      linhas.push({
        paymentId: p.id,
        clientId: p.clientId,
        cliente: cliente.name,
        cidade: cliente.city ?? "",
        servico: p.servico ?? null,
        base: p.base,
        quantidade,
        unidade: UNIDADE[p.base],
        valorUnitario: p.valorUnitario ?? 0,
        valor,
        formaPagamento: cliente.formaPagamento ?? null,
        modalidade: p.modalidade ?? null,
        maquina: p.maquina ?? null,
        pesoInformado: pesoInformado != null,
      });
    }

    // clientes com volume no mês que ainda não têm nenhuma condição de pagamento
    const semCondicao = quantidades
      .filter((q) => q.volumeM3 > 0 && !comCondicao.has(q.clientId))
      .map((q) => ({
        cliente: clientes.get(q.clientId)?.name ?? q.clientId,
        volumeM3: q.volumeM3,
        toneladas: q.toneladas,
      }))
      .sort((a, b) => b.volumeM3 - a.volumeM3);

    const grupos = new Map<string, Grupo>();
    for (const l of linhas) {
      const g = grupos.get(l.clientId) ?? {
        clientId: l.clientId,
        cliente: l.cliente,
        cidade: l.cidade,
        formaPagamento: l.formaPagamento,
        linhas: [],
        total: 0,
      };
      g.linhas.push(l);
      g.total += l.valor;
      grupos.set(l.clientId, g);
    }

    const lista = [...grupos.values()].sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR"));
    const total = linhas.reduce((acc, l) => acc + l.valor, 0);
    const porBase = {
      m3: linhas.filter((l) => l.base === "m3"),
      tonelada: linhas.filter((l) => l.base === "tonelada"),
      carga: linhas.filter((l) => l.base === "carga"),
    };

    return {
      linhas,
      grupos: lista,
      pendentes,
      semMovimento,
      semBase: semBase.sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR")),
      semCondicao,
      total,
      porBase,
    };
  }, [state.payments, clientes, quantidadesPorCliente, pesos, quantidades]);

  const baixarCsv = () => {
    const numero = (v: number) => v.toFixed(2).replace(".", ",");
    const cabecalho = [
      "Cliente",
      "Cidade",
      "Servico",
      "Base do calculo",
      "Quantidade",
      "Unidade",
      "Valor unitario",
      "Valor a pagar",
      "Forma de pagamento",
      "Modalidade",
      "A pagar maquina",
      "Mes",
    ];
    const escapar = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const corpo = dados.linhas.map((l) =>
      [
        l.cliente,
        l.cidade,
        l.servico ?? "",
        BASE_CALCULO_LABEL[l.base],
        numero(l.quantidade),
        l.unidade,
        numero(l.valorUnitario),
        numero(l.valor),
        l.formaPagamento ?? "",
        l.modalidade ?? "",
        l.maquina ?? "",
        rotuloMes(`${mes}-01`),
      ]
        .map(escapar)
        .join(";"),
    );
    const totalLinha = [
      "TOTAL",
      "",
      "",
      "",
      "",
      "",
      "",
      numero(dados.total),
      "",
      "",
      "",
      rotuloMes(`${mes}-01`),
    ]
      .map(escapar)
      .join(";");
    const csv = `\uFEFF${[cabecalho.map(escapar).join(";"), ...corpo, totalLinha].join("\r\n")}`;
    baixarArquivo(new Blob([csv], { type: "text/csv;charset=utf-8;" }), `pagamentos-${mes}.csv`);
  };

  const mesIso = `${mes}-01`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Pagamentos mensais</h1>
          <p className="text-sm text-muted-foreground">
            Quanto devemos pagar a cada cliente no mês, com a base de cálculo e a forma de pagamento
            acertada — pronto para enviar ao financeiro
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
          <Button variant="outline" onClick={baixarCsv} disabled={dados.linhas.length === 0}>
            <Download className="mr-1.5 h-4 w-4" /> Baixar CSV
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Total a pagar</CardDescription>
            <CardTitle className="text-3xl">{formatarReais(dados.total)}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {dados.grupos.length} cliente{dados.grupos.length === 1 ? "" : "s"} ·{" "}
              {dados.linhas.length} condiç{dados.linhas.length === 1 ? "ão" : "ões"} de pagamento
            </p>
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Pago por m³</CardDescription>
            <CardTitle className="text-2xl">
              {formatarReais(dados.porBase.m3.reduce((a, l) => a + l.valor, 0))}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {formatM3(dados.porBase.m3.reduce((a, l) => a + l.quantidade, 0))} m³ ·{" "}
              {dados.porBase.m3.length} condiç{dados.porBase.m3.length === 1 ? "ão" : "ões"}
            </p>
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Pago por tonelada</CardDescription>
            <CardTitle className="text-2xl">
              {formatarReais(dados.porBase.tonelada.reduce((a, l) => a + l.valor, 0))}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {formatM3(dados.porBase.tonelada.reduce((a, l) => a + l.quantidade, 0))} t ·{" "}
              {dados.porBase.tonelada.length} condiç
              {dados.porBase.tonelada.length === 1 ? "ão" : "ões"}
            </p>
          </CardHeader>
        </Card>
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardDescription className="font-medium">Pago por carga</CardDescription>
            <CardTitle className="text-2xl">
              {formatarReais(dados.porBase.carga.reduce((a, l) => a + l.valor, 0))}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {formatM3(dados.porBase.carga.reduce((a, l) => a + l.quantidade, 0))} cargas ·{" "}
              {dados.porBase.carga.length} condiç{dados.porBase.carga.length === 1 ? "ão" : "ões"}
            </p>
          </CardHeader>
        </Card>
      </div>

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Wallet className="h-4 w-4 text-primary" /> Como o valor é calculado
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-xs text-muted-foreground">
          <p>
            <b className="text-foreground">Por m³:</b> metros cúbicos que entraram no mês (coletas
            lançadas) × valor por m³ combinado no cadastro.
          </p>
          <p>
            <b className="text-foreground">Por tonelada:</b> peso do mês × valor por tonelada. O peso
            vem do informado em Clientes → Pago → “Peso do mês”; quando não houver, usa a tonelagem
            lançada nas planilhas.
          </p>
          <p>
            <b className="text-foreground">Por carga:</b> número de cargas (viagens) do mês × valor
            por carga.
          </p>
          <p>
            Condições com <b className="text-foreground">valor fechado</b> (sem base de cálculo) não
            entram no total — aparecem na conferência abaixo para você validar com o combinado.
          </p>
        </CardContent>
      </Card>

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            Clientes a pagar — {mesLabel(mesIso)}
            <Badge variant="secondary" className="ml-2 align-middle">
              {formatarReais(dados.total)}
            </Badge>
          </CardTitle>
          <CardDescription>
            Quantidade lançada no mês × valor combinado, com a forma de pagamento de cada cliente.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {dados.grupos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma condição de pagamento com dados completos neste mês.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Serviço / base</TableHead>
                  <TableHead className="text-right">Quantidade</TableHead>
                  <TableHead className="text-right">Valor unitário</TableHead>
                  <TableHead className="text-right">A pagar</TableHead>
                  <TableHead>Forma de pagamento</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.grupos.map((g) => (
                  <Fragment key={g.clientId}>
                    {g.linhas.map((l) => (
                      <TableRow key={l.paymentId}>
                        <TableCell className="align-top">
                          <span className="font-medium">{l.cliente}</span>
                          {l.cidade && (
                            <span className="block text-xs text-muted-foreground">{l.cidade}</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          <span className="text-sm">{BASE_CALCULO_LABEL[l.base]}</span>
                          <span className="block text-xs text-muted-foreground">
                            {l.servico || "serviço não informado"}
                            {l.base === "tonelada" && !l.pesoInformado && " · peso da planilha"}
                          </span>
                        </TableCell>
                        <TableCell className="align-top text-right tabular-nums">
                          {formatarQuantidade(l.base, {
                            volumeM3: l.base === "m3" ? l.quantidade : 0,
                            toneladas: l.base === "tonelada" ? l.quantidade : 0,
                            cargas: l.base === "carga" ? l.quantidade : 0,
                          })}
                        </TableCell>
                        <TableCell className="align-top text-right tabular-nums">
                          {formatarReais(l.valorUnitario)}
                          <span className="block text-xs text-muted-foreground">
                            por {l.unidade === "cargas" ? "carga" : l.unidade}
                          </span>
                        </TableCell>
                        <TableCell className="align-top text-right font-semibold tabular-nums">
                          {formatarReais(l.valor)}
                        </TableCell>
                        <TableCell className="align-top text-xs">
                          <span>{l.formaPagamento || "—"}</span>
                          {l.modalidade && (
                            <span className="block text-muted-foreground">{l.modalidade}</span>
                          )}
                          {l.maquina && l.maquina !== "_" && (
                            <span className="block text-muted-foreground">máquina: {l.maquina}</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-secondary/40">
                      <TableCell colSpan={4} className="text-xs font-semibold">
                        Total do cliente
                      </TableCell>
                      <TableCell className="text-right font-bold tabular-nums">
                        {formatarReais(g.total)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {g.formaPagamento || "—"}
                      </TableCell>
                    </TableRow>
                  </Fragment>
                ))}
                <TableRow>
                  <TableCell colSpan={4} className="text-sm font-bold">
                    Total do mês
                  </TableCell>
                  <TableCell className="text-right text-base font-bold tabular-nums text-primary">
                    {formatarReais(dados.total)}
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {dados.pendentes.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Falta informar para calcular</CardTitle>
            <CardDescription>
              Condições com base definida, mas sem valor unitário ou sem quantidade no mês — não
              entram no total até serem completadas no cadastro do cliente.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Base</TableHead>
                  <TableHead>O que falta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.pendentes.map((p, i) => (
                  <TableRow key={`${p.cliente}-${p.base}-${i}`}>
                    <TableCell className="font-medium">{p.cliente}</TableCell>
                    <TableCell>{BASE_CALCULO_LABEL[p.base]}</TableCell>
                    <TableCell className="text-muted-foreground">{p.motivo}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {dados.semMovimento.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Sem movimento no mês (nada a pagar)</CardTitle>
            <CardDescription>
              Condições já configuradas, mas o cliente não teve coleta em {mesLabel(mesIso)}.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {dados.semMovimento
              .map((m) => `${m.cliente} (${BASE_CALCULO_LABEL[m.base].toLowerCase()})`)
              .join(" · ")}
          </CardContent>
        </Card>
      )}

      {dados.semBase.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Condições com valor fechado (sem base de cálculo)</CardTitle>
            <CardDescription>
              Pagamentos combinados por valor fixo, locação ou “a receber”. Confira o combinado antes
              de lançar no financeiro.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Valor combinado</TableHead>
                  <TableHead>Serviço</TableHead>
                  <TableHead>Modalidade</TableHead>
                  <TableHead>Forma de pagamento</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.semBase.map((p, i) => (
                  <TableRow key={`${p.cliente}-${i}`}>
                    <TableCell className="font-medium">{p.cliente}</TableCell>
                    <TableCell>{p.valor}</TableCell>
                    <TableCell className="text-xs">{p.servico || "—"}</TableCell>
                    <TableCell className="text-xs">{p.modalidade || "—"}</TableCell>
                    <TableCell className="text-xs">
                      <span>{p.formaPagamento || "—"}</span>
                      {p.maquina && p.maquina !== "_" && (
                        <span className="block text-muted-foreground">máquina: {p.maquina}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {dados.semCondicao.length > 0 && (
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Com volume no mês, mas sem condição de pagamento</CardTitle>
            <CardDescription>
              Estes clientes tiveram coleta em {mesLabel(mesIso)} e não têm valor de pagamento
              cadastrado — confira se é o caso de não pagar por carga/volume.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="text-right">Volume no mês</TableHead>
                  <TableHead className="text-right">Toneladas</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.semCondicao.map((c) => (
                  <TableRow key={c.cliente}>
                    <TableCell className="font-medium">{c.cliente}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatM3(c.volumeM3)} m³</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.toneladas ? `${formatM3(c.toneladas)} t` : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
