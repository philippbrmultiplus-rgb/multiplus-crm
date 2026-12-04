import { useEffect, useMemo, useState } from "react";
import { Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useData } from "@/lib/DataContext";
import {
  BASE_CALCULO_LABEL,
  formatarQuantidade,
  formatarReais,
  quantidadeDaBase,
  quantidadesPorMes,
  rotuloMes,
  valorAPagarDoMes,
  type MesColetado,
} from "@/lib/pagamento";
import type { Client } from "@/lib/types";

/** condições de pagamento do cliente, conforme a planilha de pagamentos */
export function ClientPaymentsDialog({
  client,
  onClose,
}: {
  client: Client | null;
  onClose: () => void;
}) {
  const { state, loadClientColetas, loadPaymentWeights } = useData();
  const [meses, setMeses] = useState<MesColetado[]>([]);
  const [mesEscolhido, setMesEscolhido] = useState("");
  /** peso informado em cada condição, por mês ("pag|mês" -> toneladas) */
  const [pesos, setPesos] = useState<Record<string, number>>({});

  const clientId = client?.id ?? "";

  useEffect(() => {
    setMeses([]);
    setMesEscolhido("");
    setPesos({});
    if (!clientId) return;
    let ativo = true;
    void loadClientColetas(clientId).then((linhas) => {
      if (!ativo) return;
      const agrupado = quantidadesPorMes(linhas);
      setMeses(agrupado);
      setMesEscolhido(agrupado[0]?.mes ?? "");
    });
    void loadPaymentWeights(clientId).then((lista) => {
      if (!ativo) return;
      const mapa: Record<string, number> = {};
      for (const w of lista) mapa[`${w.paymentId}|${w.month}`] = w.toneladas;
      setPesos(mapa);
    });
    return () => {
      ativo = false;
    };
  }, [clientId, loadClientColetas, loadPaymentWeights]);

  const mes = useMemo(
    () => meses.find((m) => m.mes === mesEscolhido) ?? meses[0] ?? null,
    [meses, mesEscolhido],
  );

  if (!client) return null;

  const pagamentos = state.payments.filter((p) => p.clientId === client.id);
  /** mês em uso na conferência: o escolhido ou, sem coletas, o mês corrente */
  const mesVazio: MesColetado = {
    mes: `${new Date().toISOString().slice(0, 7)}-01`,
    volumeM3: 0,
    toneladas: 0,
    cargas: 0,
  };
  const mesVisao = mes ?? mesVazio;

  /** quantidades do mês com o peso informado na condição (quando houver) */
  const quantidadesDe = (p: (typeof pagamentos)[number]) => {
    const base = mes ?? mesVazio;
    if (p.base !== "tonelada") return base;
    const peso = pesos[`${p.id}|${base.mes}`];
    return peso != null ? { ...base, toneladas: peso } : base;
  };

  const total = pagamentos.reduce(
    (acc, p) => acc + (valorAPagarDoMes(p.base, p.valorUnitario, quantidadesDe(p) ?? mesVazio) ?? 0),
    0,
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2.5rem)] max-w-lg overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary" /> Pago
          </DialogTitle>
          <DialogDescription>
            {client.name}
            {client.city ? ` · ${client.city}` : ""} — valor que pagamos e forma de pagamento acertados com o cliente.
          </DialogDescription>
        </DialogHeader>

        {pagamentos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum valor de pagamento registrado para este cliente.
          </p>
        ) : (
          <div className="space-y-3">
            {meses.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Mês do lançamento</span>
                <Select value={mes?.mes ?? ""} onValueChange={setMesEscolhido}>
                  <SelectTrigger className="h-8 w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {meses.map((m) => (
                      <SelectItem key={m.mes} value={m.mes}>
                        {rotuloMes(m.mes)} — {formatarQuantidade("m3", m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {pagamentos.map((p) => {
              const quantidades = quantidadesDe(p);
              const calculado = p.base
                ? valorAPagarDoMes(p.base, p.valorUnitario, quantidades)
                : null;
              const quantidade = p.base ? quantidadeDaBase(p.base, quantidades) : 0;
              return (
                <div key={p.id} className="space-y-2 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Valor pago</span>
                    <Badge className="bg-primary/10 text-primary">{p.valor || "—"}</Badge>
                    {p.servico && <Badge variant="outline">{p.servico}</Badge>}
                    {p.base && <Badge variant="secondary">{BASE_CALCULO_LABEL[p.base]}</Badge>}
                    {p.direcao === "receber" ? (
                      <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
                        Cliente nos paga
                      </Badge>
                    ) : (
                      <Badge variant="outline">Nós pagamos</Badge>
                    )}
                    {p.condicao && (
                      <Badge variant="outline">
                        {p.condicao === "trocou_pagou"
                          ? "Trocou / pagou"
                          : p.condicao === "antecipacao"
                            ? `Antecipação${p.quantidadeAntecipada ? ` de ${p.quantidadeAntecipada}` : ""}`
                            : "Fechamento mensal"}
                      </Badge>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <span className="block text-[11px] text-muted-foreground">Forma de pagamento</span>
                      <span>{p.modalidade || "—"}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-muted-foreground">A pagar máquina</span>
                      <span>{p.maquina && p.maquina !== "_" ? p.maquina : "—"}</span>
                    </div>
                    {p.direcao === "receber" && (
                      <div className="sm:col-span-2">
                        <span className="block text-[11px] text-muted-foreground">
                          Boleto emitido em
                        </span>
                        <span>{p.boletoEmissao || "não informado"}</span>
                      </div>
                    )}
                  </div>
                  {p.base && (
                    <div className="rounded-md bg-secondary/50 px-2 py-1.5 text-xs text-muted-foreground">
                      {(() => {
                        return calculado != null ? (
                          <>
                            {rotuloMes(mesVisao.mes)}: {formatarQuantidade(p.base, quantidades)} ×{" "}
                            {formatarReais(p.valorUnitario ?? 0)} ={" "}
                            <b className="text-foreground">{formatarReais(calculado)}</b>
                          </>
                        ) : quantidade <= 0 ? (
                          <>
                            {rotuloMes(mesVisao.mes)}: sem{" "}
                            {BASE_CALCULO_LABEL[p.base].replace("Por ", "").toLowerCase()} lançado no
                            mês.
                          </>
                        ) : (
                          <>
                            {rotuloMes(mesVisao.mes)}: {formatarQuantidade(p.base, quantidades)}{" "}
                            lançados — valor por unidade não informado.
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}

            {total > 0 && (
              <div className="flex items-center justify-between rounded-lg border bg-secondary/40 px-3 py-2 text-sm font-semibold">
                <span>Total de {rotuloMes(mesVisao.mes)}</span>
                <span className="tabular-nums">{formatarReais(total)}</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
