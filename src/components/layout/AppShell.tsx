import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  Database,
  LayoutDashboard,
  Loader2,
  LogOut,
  Map as MapIcon,
  MapPin,
  Presentation,
  Repeat,
  Route as RouteIcon,
  Target,
  Users,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { useData } from "@/lib/DataContext";
import { supabase } from "@/integrations/supabase/client";
import { useIsMobile } from "@/hooks/use-mobile";
import { AuthScreen } from "./AuthScreen";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: Array<"coordenador" | "vendedor" | "gerente">;
}

const NAV_ITEMS: NavItem[] = [
  { to: "/dashboard", label: "Visão geral", icon: LayoutDashboard, roles: ["coordenador", "gerente"] },
  { to: "/clientes", label: "Clientes", icon: Users, roles: ["coordenador", "vendedor", "gerente"] },
  { to: "/mapa", label: "Mapa de clientes", icon: MapIcon, roles: ["coordenador", "vendedor", "gerente"] },
  { to: "/prospeccoes", label: "Prospecções", icon: Target, roles: ["coordenador", "vendedor", "gerente"] },
  {
    to: "/prospeccao-interna",
    label: "Prospecção interna",
    icon: ClipboardList,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  { to: "/rota", label: "Rota semanal", icon: RouteIcon, roles: ["coordenador", "gerente"] },
  { to: "/hoje", label: "Minha rota de hoje", icon: CalendarDays, roles: ["vendedor"] },
  { to: "/minha-semana", label: "Minha rota da semana", icon: CalendarDays, roles: ["vendedor"] },
  { to: "/meu-mes", label: "Minha rota do mês", icon: CalendarRange, roles: ["vendedor"] },
  { to: "/visitas", label: "Visitas", icon: MapPin, roles: ["coordenador", "gerente"] },
  {
    to: "/alertas",
    label: "Alertas",
    icon: AlertTriangle,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  {
    to: "/meta-diaria",
    label: "Acompanhamento Meta",
    icon: Target,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  {
    to: "/comparativo",
    label: "Comparativo mensal",
    icon: BarChart3,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  {
    to: "/cadencia",
    label: "Cadência de troca",
    icon: Repeat,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  {
    to: "/apresentacao",
    label: "Apresentação mensal",
    icon: Presentation,
    roles: ["coordenador", "gerente", "vendedor"],
  },
  {
    to: "/atividades",
    label: "Gestão de atividades",
    icon: ClipboardCheck,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  {
    to: "/pagamentos",
    label: "Pagamentos mensais",
    icon: Wallet,
    roles: ["coordenador", "vendedor", "gerente"],
  },
  { to: "/backup", label: "Dados & backup", icon: Database, roles: ["coordenador", "gerente"] },
];

const HOME_BY_ROLE: Record<string, string> = {
  coordenador: "/dashboard",
  gerente: "/dashboard",
  vendedor: "/hoje",
};

function Brand({ nome }: { nome: string }) {
  return (
    <div className="flex items-center gap-2 px-2 py-1">
      <img
        src="/rota-logo.png"
        alt={nome}
        className="h-8 w-8 shrink-0 rounded-lg border bg-white object-contain p-0.5"
      />
      <div className="leading-tight">
        <div className="text-sm font-semibold leading-tight text-sidebar-foreground">{nome}</div>
        <div className="text-[11px] text-sidebar-foreground/60">Visitas comerciais</div>
      </div>
    </div>
  );
}

/**
 * Aviso automático para gestor e coordenador: quantas atividades o vendedor enviou
 * para aprovação. Conta ao abrir, ao trocar de tela e em tempo real (o vendedor
 * marca como realizado e o aviso aparece sem precisar recarregar).
 */
function AtividadesPendentesAviso() {
  const { role, user } = useData();
  const location = useLocation();
  const [total, setTotal] = useState(0);
  const podeVer = role === "coordenador" || role === "gerente";

  const contar = useCallback(async () => {
    const { count, error } = await supabase
      .from("atividades")
      .select("id", { count: "exact", head: true })
      .eq("status", "aguardando_aprovacao");
    if (!error) setTotal(count ?? 0);
  }, []);

  useEffect(() => {
    if (!podeVer) {
      setTotal(0);
      return;
    }
    void contar();
  }, [podeVer, contar, location.pathname, user?.id]);

  useEffect(() => {
    if (!podeVer) return;
    const channel = supabase
      .channel("atividades-pendentes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "atividades" },
        () => {
          void contar();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [podeVer, contar, user?.id]);

  if (!podeVer || total <= 0) return null;

  return (
    <Link
      to="/atividades?situacao=aguardando"
      className="flex flex-wrap items-center gap-2 border-b border-amber-500/50 bg-amber-500/15 px-4 py-2 text-sm text-amber-900 transition-colors hover:bg-amber-500/25 dark:text-amber-200"
      role="status"
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-white">
        <ClipboardCheck className="h-3.5 w-3.5" />
      </span>
      <span>
        <b className="font-semibold">{total}</b>{" "}
        {total === 1 ? "atividade aguardando" : "atividades aguardando"} aprovação do gestor
      </span>
      <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-amber-500/60 px-2.5 py-1 text-[11px] font-semibold">
        Revisar <ArrowRight className="h-3 w-3" />
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, role, authLoading, signOut, cloudReady, lastSyncAt, podeGerirRota, state } = useData();
  const nomeUnidade = state.settings.unidadeNome?.trim() || "Multiplus Paulínia";
  const location = useLocation();
  const isMobile = useIsMobile();

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const currentRole = role ?? "vendedor";
  // vendedor com liberação temporária também enxerga a rota semanal
  const items = NAV_ITEMS.filter(
    (i) => i.roles.includes(currentRole) || (i.to === "/rota" && podeGerirRota),
  );
  const roleLabel =
    currentRole === "coordenador" ? "Coordenador" : currentRole === "gerente" ? "Gerente" : "Vendedor";

  // bloqueia telas de outro papel mesmo acessando o endereço direto
  if (!items.some((i) => i.to === location.pathname)) {
    return <Navigate to={HOME_BY_ROLE[currentRole]} replace />;
  }

  return (
    <SidebarProvider>
      <Sidebar collapsible={isMobile ? "offcanvas" : "icon"}>
        <SidebarHeader>
          <Brand nome={nomeUnidade} />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>
              {role === "coordenador" || role === "gerente" ? "Gestão" : "Execução"}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {items.map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                        <Link to={item.to}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Sair da conta"
                onClick={() => {
                  void signOut();
                }}
              >
                <LogOut />
                <span>Sair · {user.email}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="h-svh">
        <header className="flex h-14 items-center gap-2 border-b px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-5" />
          <div className="flex items-center gap-2 text-sm font-medium">
            {items.find((i) => i.to === location.pathname)?.label ?? nomeUnidade}
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            {lastSyncAt && (
              <span className="hidden text-muted-foreground sm:inline">
                sinc. {lastSyncAt}
              </span>
            )}
            <span className="rounded-full bg-secondary px-2.5 py-1 font-medium text-secondary-foreground">
              {roleLabel}
            </span>
            {currentRole === "gerente" && (
              <span className="rounded-full border border-border px-2.5 py-1 font-medium text-muted-foreground">
                somente leitura
              </span>
            )}
            {!cloudReady && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
          </div>
        </header>
        <AtividadesPendentesAviso />
        <div className="min-h-0 flex-1 overflow-auto p-3 md:p-6">
          <div className="mx-auto w-full max-w-7xl min-w-0">{children}</div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
