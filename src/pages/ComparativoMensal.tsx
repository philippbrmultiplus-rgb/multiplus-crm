import { useMemo, useState } from "react";
import { BarChart3, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useData } from "@/lib/DataContext";
import { normalizarSegmento } from "@/lib/apresentacao";
import {
  indexarSegmentoHistorico,
  volumesPorSegmentoNoMes,
} from "@/lib/segmentoHistorico";
import { volumesComExcecoes } from "@/lib/segmentoExcecoes";
import { diasUteisNoMes, feriadosNoMes } from "@/lib/calendario";
import { formatDateBR, formatM3, mesLabel, toLocalDateKey } from "@/lib/geo";
import { useIsMobile } from "@/hooks/use-mobile";

/** volume em m³ (sem casas decimais quando é inteiro) */
const m3 = formatM3;

const SEM_CADASTRO = "sem_cadastro";

interface Linha {
  key: string;
  nome: string;
  segmento: string;
  semCadastro: boolean;
  valores: Record<string, number>;
  toneladas: Record<string, number>;
  total: number;
  totalToneladas: number;
  /** média por mês considerando os meses lançados */
  media: number;
  /** quanto caiu do mês comparado para o seguinte (positivo = queda) */
  queda: number;
}

/** comparativo mensal do volume coletado (m³) por cliente */
export default function ComparativoMensal() {
  const { state } = useData();
  const { volumes, clients } = state;
  const isMobile = useIsMobile();
  const [search, setSearch] = useState("");
  const [segmento, setSegmento] = useState("all");
  const [ordem, setOrdem] = useState<"total" | "nome">("total");
  // comparação de queda entre dois meses seguidos, no formato "2026-07-01|2026-08-01"
  const [queda, setQueda] = useState("todas");
  // mês escolhido para listar do maior volume de entrada para o menor
  const [mesOrdem, setMesOrdem] = useState("todas");
  // mostra somente o mês escolhido (pode ser combinado com os demais filtros)
  const [mesFiltro, setMesFiltro] = useState("todas");

  // meses que existem na base, do mais antigo para o mais novo
  const meses = useMemo(() => [...new Set(volumes.map((v) => v.month))].sort(), [volumes]);

  // mês em andamento: os dias úteis contam só até hoje
  const hoje = toLocalDateKey(new Date().toISOString());
  const mesCorrente = hoje.slice(0, 7);

  /** colunas de meses que aparecem: todos ou só o mês filtrado */
  const mesesVisiveis = useMemo(
    () => (mesFiltro === "todas" ? meses : [mesFiltro]),
    [mesFiltro, meses],
  );

  // pares de meses seguidos para comparar a queda
  const pares = useMemo(() => meses.slice(1).map((m, i) => ({ de: meses[i], para: m })), [meses]);
  const [mesDe, mesPara] = queda === "todas" ? [null, null] : queda.split("|");
  const comparandoQueda = !!mesDe && !!mesPara;
  const comparandoMes = mesOrdem !== "todas";
  /** percentual da queda em relação ao mês comparado */
  const quedaPct = (l: Linha) =>
    !mesDe || !l.valores[mesDe] ? 0 : Math.round((l.queda / l.valores[mesDe]) * 100);

  // histórico de segmento: cada mês fica no segmento vigente quando o mês começou
  const indiceSegmentos = useMemo(
    () => indexarSegmentoHistorico(state.segmentHistory ?? []),
    [state.segmentHistory],
  );

  // agrupa por cliente cadastrado (ou pela linha da planilha, quando não há cadastro).
  // Cliente que trocou de segmento aparece uma vez por segmento, cada um com os seus meses.
  const linhas = useMemo<Linha[]>(() => {
    const mapa = new Map<string, Omit<Linha, "total">>();
    // coletas que entraram em outro segmento contam no segmento informado
    const volumesDoRelatorio = volumesComExcecoes(volumes, state.segmentoExcecoes ?? []);
    /** soma volume (e o peso proporcional) na linha do cliente e segmento */
    const somar = (
      key: string,
      cliente: (typeof clients)[number] | undefined,
      v: (typeof volumesDoRelatorio)[number],
      segmento: string,
      volume: number,
    ) => {
      if (!(volume > 0)) return;
      const linha =
        mapa.get(key) ??
        {
          key,
          nome: cliente?.name ?? v.label ?? "—",
          segmento: normalizarSegmento(segmento),
          semCadastro: !v.clientId,
          valores: {} as Record<string, number>,
          toneladas: {} as Record<string, number>,
          totalToneladas: 0,
          media: 0,
          queda: 0,
        };
      const peso = v.toneladas ? (v.toneladas * volume) / (v.volumeM3 || volume) : 0;
      linha.valores[v.month] = (linha.valores[v.month] ?? 0) + volume;
      linha.toneladas[v.month] = (linha.toneladas[v.month] ?? 0) + peso;
      mapa.set(key, linha);
    };

    for (const v of volumesDoRelatorio) {
      const cliente = v.clientId ? clients.find((c) => c.id === v.clientId) : undefined;
      if (!v.clientId) {
        somar(`sem:${v.label ?? v.id}`, cliente, v, "", v.volumeM3);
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
        // o rótulo do segmento é o mesmo usado no filtro; troca dentro do grupo não duplica a linha
        const rotulo = normalizarSegmento(a.segmento);
        somar(`${v.clientId}|${rotulo}`, cliente, v, rotulo, a.volumeM3);
      }
    }
    return [...mapa.values()].map((l) => {
      const total = meses.reduce((acc, m) => acc + (l.valores[m] ?? 0), 0);
      const totalToneladas = meses.reduce((acc, m) => acc + (l.toneladas[m] ?? 0), 0);
      return {
        ...l,
        total,
        totalToneladas,
        // média do volume por mês, considerando os meses lançados no comparativo
        media: meses.length ? total / meses.length : 0,
        queda: mesDe && mesPara ? (l.valores[mesDe] ?? 0) - (l.valores[mesPara] ?? 0) : 0,
      };
    });
  }, [volumes, clients, meses, mesDe, mesPara, indiceSegmentos, state.segmentoExcecoes]);

  const totalGeral = useMemo(() => linhas.reduce((acc, l) => acc + l.total, 0), [linhas]);
  const totalPorMes = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const l of linhas) {
      for (const m of meses) mapa.set(m, (mapa.get(m) ?? 0) + (l.valores[m] ?? 0));
    }
    return mapa;
  }, [linhas, meses]);

  const toneladasPorMes = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const l of linhas) {
      for (const m of meses) mapa.set(m, (mapa.get(m) ?? 0) + (l.toneladas[m] ?? 0));
    }
    return mapa;
  }, [linhas, meses]);
  const toneladasTotal = useMemo(
    () => linhas.reduce((acc, l) => acc + l.totalToneladas, 0),
    [linhas],
  );
  const toneladasVisivel = useMemo(
    () => mesesVisiveis.reduce((acc, m) => acc + (toneladasPorMes.get(m) ?? 0), 0),
    [mesesVisiveis, toneladasPorMes],
  );
  const semCadastro = useMemo(() => linhas.filter((l) => l.semCadastro).length, [linhas]);

  const segmentos = useMemo(() => {
    const set = new Set<string>();
    for (const l of linhas) if (l.segmento) set.add(l.segmento);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [linhas]);

  const filtradas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return linhas
      .filter((l) =>
        segmento === "all"
          ? true
          : segmento === SEM_CADASTRO
            ? l.semCadastro
            : l.segmento === segmento,
      )
      .filter((l) => (q ? `${l.nome} ${l.segmento}`.toLowerCase().includes(q) : true))
      // com a comparação de queda ativa entram só os clientes que caíram no mês seguinte
      .filter((l) => (comparandoQueda ? l.queda > 0 : true))
      // com um mês escolhido entram só os clientes que tiveram volume naquele mês
      .filter((l) => (comparandoMes ? (l.valores[mesOrdem] ?? 0) > 0 : true))
      // segmento + mês escolhidos: esconde quem ficou zerado naquele mês
      .filter((l) =>
        segmento !== "all" && mesFiltro !== "todas" ? (l.valores[mesFiltro] ?? 0) > 0 : true,
      )
      .sort((a, b) => {
        // da maior queda para a menor queda
        if (comparandoQueda) return b.queda - a.queda || a.nome.localeCompare(b.nome, "pt-BR");
        // do maior volume do mês escolhido para o menor
        if (comparandoMes) {
          const va = a.valores[mesOrdem] ?? 0;
          const vb = b.valores[mesOrdem] ?? 0;
          return vb - va || a.nome.localeCompare(b.nome, "pt-BR");
        }
        return ordem === "nome"
          ? a.nome.localeCompare(b.nome, "pt-BR")
          : b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR");
      });
  }, [linhas, search, segmento, ordem, comparandoQueda, comparandoMes, mesOrdem, mesFiltro]);

  const totalFiltrado = useMemo(() => filtradas.reduce((acc, l) => acc + l.total, 0), [filtradas]);
  const mesFiltrado = (m: string) => filtradas.reduce((acc, l) => acc + (l.valores[m] ?? 0), 0);

  // total dos meses que estão visíveis
  const totalVisivel = useMemo(
    () => mesesVisiveis.reduce((acc, m) => acc + (totalPorMes.get(m) ?? 0), 0),
    [mesesVisiveis, totalPorMes],
  );

  // dias úteis somados dos meses visíveis (no mês em andamento, só até hoje)
  const diasUteisPeriodo = useMemo(
    () =>
      mesesVisiveis.reduce(
        (acc, m) =>
          acc +
          diasUteisNoMes(
            m,
            m.slice(0, 7) === mesCorrente ? hoje : null,
            state.settings.workingDays,
          ),
        0,
      ),
    [mesesVisiveis, mesCorrente, hoje, state.settings.workingDays],
  );

  const valorClasse = (valor: number | undefined) =>
    valor ? "text-center tabular-nums" : "text-center tabular-nums text-muted-foreground";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Comparativo mensal</h1>
        <p className="text-sm text-muted-foreground">
          Volume coletado de cada cliente por mês (m³) e o total do período · {linhas.length} cliente(s)
          {semCadastro > 0 && ` · ${semCadastro} sem cadastro vinculado`}
          {comparandoQueda && mesDe && mesPara &&
            ` · ${filtradas.length} cliente(s) com queda de ${mesLabel(mesDe)} para ${mesLabel(mesPara)}`}
          {comparandoMes &&
            ` · ${filtradas.length} cliente(s) com volume em ${mesLabel(mesOrdem)}, do maior para o menor`}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="card-soft">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription className="font-medium">
              {mesesVisiveis.length === 1 ? `Total de ${mesLabel(mesesVisiveis[0])}` : "Total no período"}
            </CardDescription>
              <BarChart3 className="h-4 w-4 text-primary" />
            </div>
            <CardTitle className="text-3xl">
              {m3(totalVisivel)}{" "}
              <span className="text-base font-normal text-muted-foreground">m³</span>
            </CardTitle>
            <p className="pt-1 text-xs text-muted-foreground">
              {diasUteisPeriodo} {diasUteisPeriodo === 1 ? "dia útil" : "dias úteis"} no período
              {toneladasVisivel > 0 && (
                <span className="block">
                  {m3(Math.round(toneladasVisivel * 10) / 10)} t de material
                </span>
              )}
            </p>
          </CardHeader>
        </Card>
        {mesesVisiveis.map((m) => {
          const emAndamento = m.slice(0, 7) === mesCorrente;
          const diasUteis = diasUteisNoMes(m, emAndamento ? hoje : null, state.settings.workingDays);
          const feriados = feriadosNoMes(m);
          return (
            <Card key={m} className="card-soft">
              <CardHeader className="pb-2">
                <CardDescription className="font-medium">{mesLabel(m)}</CardDescription>
                <CardTitle className="text-3xl">
                  {m3(totalPorMes.get(m) ?? 0)}{" "}
                  <span className="text-base font-normal text-muted-foreground">m³</span>
                </CardTitle>
                <p className="pt-1 text-xs text-muted-foreground">
                  {diasUteis} {diasUteis === 1 ? "dia útil" : "dias úteis"}
                  {emAndamento ? ` até ${formatDateBR(hoje)}` : " no mês"}
                  {feriados.length > 0 && (
                    <span className="block text-[11px]">
                      − {feriados.length} feriado{feriados.length > 1 ? "s" : ""} (
                      {feriados.map((f) => formatDateBR(f).slice(0, 5)).join(", ")})
                    </span>
                  )}
                </p>
              </CardHeader>
            </Card>
          );
        })}
      </div>

      <div className="card-soft flex flex-wrap items-end gap-2 p-3">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Buscar cliente ou segmento…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={mesFiltro} onValueChange={setMesFiltro}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Mês" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todos os meses</SelectItem>
            {meses.map((m) => (
              <SelectItem key={m} value={m}>
                Somente {mesLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={segmento} onValueChange={setSegmento}>
          <SelectTrigger className="w-52">
            <SelectValue placeholder="Segmento" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os segmentos</SelectItem>
            {semCadastro > 0 && (
              <SelectItem value={SEM_CADASTRO}>Sem cadastro ({semCadastro})</SelectItem>
            )}
            {segmentos.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={queda} onValueChange={setQueda}>
          <SelectTrigger className="w-56" disabled={comparandoMes}>
            <SelectValue placeholder="Queda de volume" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Sem comparação de queda</SelectItem>
            {pares.map((p) => (
              <SelectItem key={`${p.de}|${p.para}`} value={`${p.de}|${p.para}`}>
                Queda: {mesLabel(p.de)} → {mesLabel(p.para)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={mesOrdem} onValueChange={setMesOrdem}>
          <SelectTrigger className="w-60" disabled={comparandoQueda}>
            <SelectValue placeholder="Volume no mês" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todos os meses</SelectItem>
            {meses.map((m) => (
              <SelectItem key={m} value={m}>
                Maior volume em {mesLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={ordem} onValueChange={(v) => setOrdem(v as "total" | "nome")}>
          <SelectTrigger className="w-48" disabled={comparandoQueda || comparandoMes}>
            <SelectValue placeholder="Ordem" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="total">Maior volume no período</SelectItem>
            <SelectItem value="nome">Nome A–Z</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isMobile ? (
        <div className="space-y-2">
          {filtradas.map((l) => (
            <div key={l.key} className="card-soft p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold leading-tight">{l.nome}</span>
                {l.semCadastro && (
                  <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    sem cadastro
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{l.segmento || "sem segmento"}</p>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                {mesesVisiveis.map((m) => (
                  <div key={m} className="flex items-baseline justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">{mesLabel(m)}</span>
                    <span
                      className={`tabular-nums ${
                        comparandoMes && mesOrdem === m ? "font-semibold" : ""
                      }`}
                    >
                      {m3(l.valores[m] ?? 0)}
                    </span>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-2 border-t pt-1.5">
                  <span className="text-[11px] font-medium text-muted-foreground">Total</span>
                  <span className="font-semibold tabular-nums">{m3(l.total)} m³</span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">Média/mês</span>
                  <span className="font-semibold tabular-nums">{m3(l.media)} m³</span>
                </div>
                {comparandoQueda && mesDe && mesPara && (
                  <div className="flex items-baseline justify-between gap-2 border-t pt-1.5 text-destructive">
                    <span className="text-[11px] font-medium">
                      Queda {mesLabel(mesDe)} → {mesLabel(mesPara)}
                    </span>
                    <span className="font-semibold tabular-nums">
                      -{m3(l.queda)} m³ ({quedaPct(l)}%)
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
          {filtradas.length === 0 && (
            <div className="card-soft p-10 text-center text-sm text-muted-foreground">
              Nenhum cliente encontrado com os filtros atuais.
            </div>
          )}
        </div>
      ) : (
        <div className="card-soft overflow-hidden">
          <Table className="w-full table-fixed text-[11px] [&_th]:px-0.5 [&_th]:py-1 [&_td]:px-0.5 [&_td]:py-1 [&_thead_tr]:bg-primary [&_thead_th]:text-[10px] [&_thead_th]:font-semibold [&_thead_th]:text-primary-foreground">
            <colgroup>
              <col style={{ width: mesesVisiveis.length === 1 ? "34%" : "22%" }} />
              <col style={{ width: mesesVisiveis.length === 1 ? "14%" : "9%" }} />
              {mesesVisiveis.map((m) => (
                <col key={m} />
              ))}
              <col style={{ width: mesesVisiveis.length === 1 ? "14%" : "8%" }} />
              <col style={{ width: mesesVisiveis.length === 1 ? "14%" : "8%" }} />
              {comparandoQueda && <col style={{ width: "10%" }} />}
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-20 border-r bg-primary">Cliente</TableHead>
                <TableHead>Segmento</TableHead>
                {mesesVisiveis.map((m) => (
                  <TableHead key={m} className="text-center">
                    <span
                      title={comparandoMes && mesOrdem === m ? "Coluna usada para ordenar" : undefined}
                      className={
                        comparandoMes && mesOrdem === m
                          ? "underline decoration-2 underline-offset-2"
                          : ""
                      }
                    >
                      <span title={`${mesLabel(m)} (m³)`}>
                        {mesesVisiveis.length === 1 ? mesLabel(m) : mesLabel(m).slice(0, 3)}
                      </span>
                    </span>
                  </TableHead>
                ))}
                <TableHead className="text-center">Total</TableHead>
                <TableHead className="text-center" title="Total do período dividido pelos meses lançados">
                  Média
                </TableHead>
                {comparandoQueda && <TableHead className="text-center">Queda (m³)</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtradas.map((l) => (
                <TableRow key={l.key}>
                  <TableCell className="sticky left-0 z-10 border-r bg-card font-medium">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate" title={l.nome}>
                        {l.nome}
                      </span>
                      {l.semCadastro && (
                        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          sem cadastro
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="truncate text-[10px] text-muted-foreground">
                    {l.segmento || "—"}
                  </TableCell>
                  {mesesVisiveis.map((m) => (
                    <TableCell key={m} className={valorClasse(l.valores[m])}>
                      <span className="block tabular-nums">{m3(l.valores[m] ?? 0)}</span>
                      {(l.toneladas[m] ?? 0) > 0 && (
                        <span className="block text-[9px] font-normal text-muted-foreground">
                          {m3(l.toneladas[m])} t
                        </span>
                      )}
                    </TableCell>
                  ))}
                  <TableCell className="text-center font-semibold tabular-nums">
                    <span className="block">{m3(l.total)}</span>
                    {l.totalToneladas > 0 && (
                      <span className="block text-[9px] font-normal text-muted-foreground">
                        {m3(Math.round(l.totalToneladas * 10) / 10)} t
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-center tabular-nums">{m3(l.media)}</TableCell>
                  {comparandoQueda && (
                    <TableCell className="whitespace-nowrap text-center font-semibold tabular-nums text-destructive">
                      -{m3(l.queda)}{" "}
                      <span className="font-normal text-muted-foreground">({quedaPct(l)}%)</span>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {filtradas.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={4 + mesesVisiveis.length + (comparandoQueda ? 1 : 0)}
                    className="py-8 text-center text-muted-foreground"
                  >
                    {comparandoQueda
                      ? "Nenhum cliente com queda neste par de meses."
                      : comparandoMes
                        ? `Nenhum cliente com volume em ${mesLabel(mesOrdem)}.`
                        : "Nenhum cliente encontrado com os filtros atuais."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
            {filtradas.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>
                    Total · {filtradas.length} cliente(s)
                  </TableCell>
                  {mesesVisiveis.map((m) => (
                    <TableCell key={m} className="text-center font-semibold tabular-nums">
                      <span className="block">{m3(mesFiltrado(m))}</span>
                      {(toneladasPorMes.get(m) ?? 0) > 0 && (
                        <span className="block text-[9px] font-normal text-muted-foreground">
                          {m3(Math.round((toneladasPorMes.get(m) ?? 0) * 10) / 10)} t
                        </span>
                      )}
                    </TableCell>
                  ))}
                  <TableCell className="text-center font-semibold tabular-nums">
                    <span className="block">{m3(totalFiltrado)}</span>
                    {toneladasTotal > 0 && (
                      <span className="block text-[9px] font-normal text-muted-foreground">
                        {m3(Math.round(filtradas.reduce((a, l) => a + l.totalToneladas, 0) * 10) / 10)} t
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-center font-semibold tabular-nums">
                    {m3(mesesVisiveis.length ? totalFiltrado / mesesVisiveis.length : 0)}
                  </TableCell>
                  {comparandoQueda && (
                    <TableCell className="whitespace-nowrap text-center font-semibold tabular-nums text-destructive">
                      -{m3(filtradas.reduce((acc, l) => acc + l.queda, 0))}
                    </TableCell>
                  )}
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
      )}

      <Card className="card-soft">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">De onde vêm os números</CardTitle>
          <CardDescription>
            Volumes importados da planilha <b>PAULINIA</b>, com as coletas de julho a outubro de 2026
            já ligadas a cada cliente cadastrado — o nome exibido é o mesmo da lista de clientes e o
            segmento vem do cadastro. As linhas marcadas como <b>sem cadastro</b> ainda não têm
            cliente correspondente na base.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          {volumes.length} lançamento(s) mensais carregados. Os dias úteis seguem o calendário
          nacional: de segunda a sexta, <b>sem sábados, domingos e feriados nacionais</b> — mesmo quando
          existe lançamento de coleta no sábado, ele não é contado como dia útil. No mês em andamento a
          contagem vai até hoje.
        </CardContent>
      </Card>
    </div>
  );
}
