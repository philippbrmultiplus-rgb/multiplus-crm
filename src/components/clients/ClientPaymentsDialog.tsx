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
  const { state, loadClientColetas } = useData();
  const [meses, setMeses] = useState<MesColetado[]>([]);
  const [mesEscolhido, setMesEscolhido] = useState("");

  const clientId = client?.id ?? "";

  useEffect(() => {
    setMeses([]);
    setMesEscolhido("");
    if (!clientId) return;
    let ativo = true;
    void loadClientColetas(clientId).then((linhas) => {
      if (!ativo) return;
      const agrupado = quantidadesPorMes(linhas);
      setMeses(agrupado);
      setMesEscolhido(agrupado[0]?.mes ?? "");
    });
    return () => {
      ativo = false;
    };
  }, [clientId, loadClientColetas]);

  const mes = useMemo(
    () => meses.find((m) => m.mes === mesEscolhido) ?? meses[0] ?? null,
    [meses, mesEscolhido],
  );

  if (!client) return null;

  const pagamentos = state.payments.filter((p) => p.clientId === client.id);
  const total = mes
    ? pagamentos.reduce((acc, p) => acc + (valorAPagarDoMes(p.base, p.valorUnitario, mes) ?? 0), 0)
    : 0;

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
              const calculado = mes ? valorAPagarDoMes(p.base, p.valorUnitario, mes) : null;
              const quantidade = mes && p.base ? quantidadeDaBase(p.base, mes) : 0;
              return (
                <div key={p.id} className="space-y-2 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Valor pago</span>
                    <Badge className="bg-primary/10 text-primary">{p.valor || "—"}</Badge>
                    {p.servico && <Badge variant="outline">{p.servico}</Badge>}
                    {p.base && <Badge variant="secondary">{BASE_CALCULO_LABEL[p.base]}</Badge>}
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
                  </div>
                  {p.base && (
                    <div className="rounded-md bg-secondary/50 px-2 py-1.5 text-xs text-muted-foreground">
                      {mes ? (
                        calculado != null ? (
                          <>
                            {rotuloMes(mes.mes)}: {formatarQuantidade(p.base, mes)} ×{" "}
                            {formatarReais(p.valorUnitario ?? 0)} ={" "}
                            <b className="text-foreground">{formatarReais(calculado)}</b>
                          </>
                        ) : quantidade <= 0 ? (
                          <>
                            {rotuloMes(mes.mes)}: sem{" "}
                            {BASE_CALCULO_LABEL[p.base].replace("Por ", "").toLowerCase()} lançado no
                            mês.
                          </>
                        ) : (
                          <>
                            {rotuloMes(mes.mes)}: {formatarQuantidade(p.base, mes)} lançados — valor
                            por unidade não informado.
                          </>
                        )
                      ) : (
                        "Sem coletas lançadas para calcular."
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {mes && total > 0 && (
              <div className="flex items-center justify-between rounded-lg border bg-secondary/40 px-3 py-2 text-sm font-semibold">
                <span>Total de {rotuloMes(mes.mes)}</span>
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
