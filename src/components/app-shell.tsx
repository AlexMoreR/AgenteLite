"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import type { Role } from "@prisma/client";
import { AppSidebar } from "@/components/app-sidebar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { RanuraDelTitulo, useBreadcrumbLabel } from "@/components/breadcrumb-label-context";
import { ClientPlanBlockModal } from "@/components/client-plan-block-modal";
import { ClientPlanWarningBar } from "@/components/client-plan-warning-bar";
import { Navbar } from "@/components/navbar";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { BarraDeSeleccionDeChats } from "@/components/chats/barra-de-seleccion-de-chats";
import { SelectorDeCanal } from "@/components/chats/selector-de-canal";
import { BuscadorGlobal } from "@/components/buscador-global";
import { AppVersionGuard } from "@/components/app-version-guard";
import { LatidoDeActividad } from "@/components/latido-de-actividad";
import { RecibiendoClientesToggle } from "@/components/recibiendo-clientes-toggle";
import { MobileKeyboardViewport } from "@/components/mobile-keyboard-viewport";
import { ChatNotificationBell } from "@/components/ui/chat-notification-bell";
import { ChatsOfficialRealtime } from "@/components/chats/chats-official-realtime";
import { ChatIncomingNotifier } from "@/components/chats/chat-incoming-notifier";
import { PushSubscriptionManager } from "@/components/chats/push-subscription-manager";
import { AvisoInstalarPwa } from "@/components/chats/aviso-instalar-pwa";
import { AvisoDeCanalCaido } from "@/features/monitoreo/components/AvisoDeCanalCaido";
import { HelpCopilotWidget } from "@/components/help/help-copilot-widget";
import type { AdminModuleKey } from "@/lib/admin-modules";
import { cn } from "@/lib/utils";
import { fijarDuenoDelGuardado } from "@/components/chats/guardado-local/dueno";
import { useBuscadorAPantallaCompleta } from "@/components/chats/busqueda-de-chats-store";
import { useChatEnVentana } from "@/components/chats/chat-en-ventana";

type InitialUser = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  role?: Role;
};

type AppShellProps = {
  children: React.ReactNode;
  initialUser: InitialUser | null;
  brandName: string;
  adminModuleAccess: Record<AdminModuleKey, boolean>;
  chatSidebarItems: Array<{
    title: string;
    url: string;
    helper?: string;
    kind?: "general" | "evolution" | "official";
  }>;
  clientPlanAlert: {
    daysRemaining: number;
    expiresAtLabel: string;
    isExpired: boolean;
  } | null;
  clientPlanBlock: {
    isExpired: true;
    expiresAtLabel: string;
    paymentHref: string;
  } | null;
  // Estado inicial del sidebar leído de la cookie `sidebar_state` en el server,
  // para que persista entre recargas.
  sidebarDefaultOpen?: boolean;
  // Negocio cuyos mensajes suenan dentro de la app, en CUALQUIER pantalla (null = no suena).
  chatRealtimeWorkspaceId?: string | null;
  // Quien esta conectado, para que el sonido respete a quien le toca cada chat.
  chatRealtimeUserId?: string | null;
  /** Dueño, administrador o supervisora: le aparece el Tablero del equipo en CRM. */
  /** Dueño o administrador del negocio: le aparece el Supervisor en el menú del CRM. */
  esJefeDelNegocio?: boolean;
  /** Dueño, administrador o la supervisora del Supervisor accionable: le aparece Recuperación en el CRM. */
  /** Entra en el reparto de alguna línea de ventas: le sale el interruptor "Recibiendo clientes". */
  participaDelReparto?: boolean;
  /** CHATS_GUARDADO_LOCAL=apagado: no se guarda nada de los chats en el navegador y se borra lo que habia. */
  guardadoLocalApagado?: boolean;
  /** Tiene el permiso de llamadas: le sale la franja de iPhone para recibirlas con el CRM cerrado. */
  puedeVerLlamadas?: boolean;
};

const breadcrumbLabels: Record<string, string> = {
  admin: "Admin",
  agentes: "Agentes",
  api: "API",
  "api-oficial": "API oficial",
  automatizar: "Automatizar",
  automatizaciones: "Automatizaciones",
  canales: "Canales",
  cliente: "Cliente",
  configuracion: "Configuracion",
  contactos: "Contactos",
  cotizaciones: "Cotizaciones",
  crm: "CRM",
  dashboard: "Dashboard",
  entrenamiento: "Entrenamiento",
  finanzas: "Finanzas",
  flujos: "Flujos",
  informe: "Informe",
  kanban: "Kanban",
  "marketing-ia": "Marketing IA",
  negocio: "Negocio",
  notificaciones: "Notificaciones",
  onboarding: "Onboarding",
  perfil: "Perfil",
  profile: "Perfil",
  permisos: "Permisos",
  productos: "Productos",
  registro: "Registro",
  empleado: "Empleado",
  equipo: "Equipo",
  seguimientos: "Seguimientos",
  campanas: "Campañas",
  settings: "Settings",
  whatsapp: "WhatsApp",
  "whatsapp-business": "WhatsApp Business",
  usuarios: "Usuarios",
  avanzado: "Avanzado",
  chats: "Chats",
  "mi-tablero": "Inicio",
  "tablero-ia": "Espacio",
  chatbots: "Chatbots",
  conocimiento: "Conocimiento",
  acciones: "Acciones",
  general: "General",
  unauthorized: "Sin autorizacion",
};

function formatBreadcrumbLabel(segment: string) {
  return breadcrumbLabels[segment] ?? segment.replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

// Detecta segmentos que son ids generados (ej. "workflow-1777415953671-wnbel",
// cuids/uuids) para no mostrarlos crudos en el breadcrumb.
function isIdLikeSegment(segment: string) {
  if (breadcrumbLabels[segment]) {
    return false;
  }
  return /^workflow-/.test(segment) || (/\d/.test(segment) && segment.length >= 12);
}

// Etiqueta del ultimo segmento: usa el override de la pagina (nombre real) si
// existe; si el segmento es un id generado, cae al label del segmento padre.
function resolveLastLabel(segments: string[], overrideLabel: string | null) {
  const lastSegment = segments[segments.length - 1];
  if (overrideLabel) {
    return overrideLabel;
  }
  if (isIdLikeSegment(lastSegment) && segments.length >= 2) {
    return formatBreadcrumbLabel(segments[segments.length - 2]);
  }
  return formatBreadcrumbLabel(lastSegment);
}

function AppBreadcrumb({ pathname }: { pathname: string }) {
  const overrideLabel = useBreadcrumbLabel();
  const segments = pathname.split("/").filter(Boolean);

  if (segments.length === 0) {
    return null;
  }

  if (segments.length === 1) {
    return (
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbPage className="text-base font-medium text-foreground">{resolveLastLabel(segments, overrideLabel)}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    );
  }

  if (segments[0] === "cliente") {
    return (
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbPage className="text-base font-medium text-foreground">{resolveLastLabel(segments, overrideLabel)}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    );
  }

  const firstSegment = segments[0];

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem className="hidden md:block">
          <BreadcrumbLink asChild>
            <Link href={`/${firstSegment}`}>{formatBreadcrumbLabel(firstSegment)}</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="hidden md:block" />
        <BreadcrumbItem>
          <BreadcrumbPage className="text-base font-medium text-foreground">{resolveLastLabel(segments, overrideLabel)}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function AppShell({
  children,
  initialUser,
  brandName,
  adminModuleAccess,
  chatSidebarItems,
  clientPlanAlert,
  clientPlanBlock,
  sidebarDefaultOpen = true,
  chatRealtimeWorkspaceId = null,
  chatRealtimeUserId = null,
  esJefeDelNegocio = false,
  participaDelReparto = false,
  guardadoLocalApagado = false,
  puedeVerLlamadas = false,
}: AppShellProps) {
  /*
    De quien es lo guardado en el navegador (P5, T2: guardado-local/dueno.ts). Va DURANTE el render y
    antes de cualquier return, no en un efecto: el armazon se dibuja antes que la bandeja, y la bandeja
    lee la copia guardada en su primer render. Sin usuario (login) o con otro dueño se borra todo.
  */
  fijarDuenoDelGuardado({
    workspaceId: chatRealtimeWorkspaceId,
    userId: chatRealtimeUserId,
    apagado: guardadoLocalApagado,
  });
  const { data } = useSession();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // En el celular, mientras se busca en Chats el buscador tapa la pantalla entera (como WhatsApp).
  const buscadorAPantallaCompleta = useBuscadorAPantallaCompleta();
  const [helpOpen, setHelpOpen] = useState(false);
  const user = data?.user ?? initialUser;
  const currentConnectionKey = searchParams.get("connection")?.trim() || "";
  const firstSegment = pathname.split("/").filter(Boolean)[0] ?? "";
  const reservedStoreSegments = new Set([
    "admin",
    "api",
    "cliente",
    "cotizaciones",
    "empleado",
    "login",
    "profile",
    "register",
    "robots.txt",
    "sitemap.xml",
    "unauthorized",
    "verify-email",
    "favicon.ico",
  ]);
  const isCategoryStorefrontPath = Boolean(firstSegment) && !reservedStoreSegments.has(firstSegment);
  const showTopMenu = pathname === "/" || pathname.startsWith("/productos") || pathname.startsWith("/categorias") || isCategoryStorefrontPath;
  const isMarketingHome = pathname === "/";
  const isAuthPath = pathname === "/login" || pathname === "/register";
  const isAgentWorkspacePath = pathname.startsWith("/cliente/agentes/");
  const isChatWorkspacePath = pathname.startsWith("/cliente/chats");
  const hasActiveChatConversation = Boolean(isChatWorkspacePath && searchParams.get("chatKey")?.trim());
  const chatEnVentana = useChatEnVentana();

  /*
    En Chats el breadcrumb esta apagado (en el celular competia por el ancho con la conversacion).
    En su lugar va "Chats" y el selector de linea (SelectorDeCanal): se ve si estas en Todos o en
    un canal, y se cambia ahi mismo (Alex, 05-dic-2026).
  */
  const isClientPlanRole = user?.role === "CLIENTE" || user?.role === "EMPLEADO";
  const showClientPlanAlert = Boolean(isClientPlanRole && pathname.startsWith("/cliente") && clientPlanAlert);
  const showClientPlanBlock = Boolean(isClientPlanRole && pathname.startsWith("/cliente") && clientPlanBlock?.isExpired);

  /*
    La sala de una reunión (/reunion/<código>) va sola, a pantalla completa: la abren invitados sin
    cuenta desde el celular, y ni la barra de la tienda ni el menú del CRM tienen nada que hacer ahí.
  */
  if (firstSegment === "reunion") {
    return <main className="min-h-dvh w-full">{children}</main>;
  }

  /*
    El chat abierto en la ventana del Kanban (ver chat-en-ventana.ts): solo la conversación, sin el
    menú ni el encabezado de la app. El altavoz va igual, para que los mensajes entren al instante;
    el sonido y las notificaciones no, que ya los pone la pantalla de afuera (sonarían dos veces).
  */
  if (user && isChatWorkspacePath && chatEnVentana) {
    return (
      <>
        <MobileKeyboardViewport />
        {chatRealtimeWorkspaceId ? (
          <ChatsOfficialRealtime enabled workspaceId={chatRealtimeWorkspaceId} userId={chatRealtimeUserId} />
        ) : null}
        <main className="flex h-[var(--app-viewport-height,100dvh)] w-full min-w-0 flex-col overflow-hidden">
          {children}
        </main>
      </>
    );
  }

  if (showTopMenu) {
    return (
      <>
        <Navbar
          initialUser={initialUser}
          brandName={brandName}
          adminModuleAccess={adminModuleAccess}
        />
        <main
          className={cn(
            "w-full",
            isMarketingHome
              ? "min-h-[calc(100vh-4.5rem)] px-0 pt-0 pb-0"
              : "px-4 pt-3 pb-8 md:px-6 md:pt-4 md:pb-10",
          )}
        >
          {children}
        </main>
      </>
    );
  }

  if (user) {
    return (
      <SidebarProvider defaultOpen={sidebarDefaultOpen}>
        <AppSidebar
          adminModuleAccess={adminModuleAccess}
          brandName={brandName}
          user={{
            name: user.name,
            email: user.email,
            image: user.image,
            role: user.role,
          }}
          currentConnectionKey={currentConnectionKey}
          chatSidebarItems={chatSidebarItems}
          esJefeDelNegocio={esJefeDelNegocio}
        />
        <AppVersionGuard />
        <LatidoDeActividad />
        <MobileKeyboardViewport />
        <SidebarInset
          className={cn(
            "flex min-h-screen w-full min-w-0 flex-col",
            isChatWorkspacePath && "h-[var(--app-viewport-height,100dvh)] overflow-hidden",
            isAgentWorkspacePath && "bg-[#F1F5F9]",
          )}
        >
          <header
            className={cn(
              // pt con area segura: con `viewport-fit: cover` la pagina se dibuja de borde a
              // borde, asi que sin esto el encabezado se metia debajo de la hora y la señal en
              // iPhone. min-h en vez de h para que el relleno del notch se sume a la altura en
              // vez de comersela. Fija arriba al bajar la pantalla (pedido de Alex, 01-dic-2026).
              "sticky top-0 z-30 flex min-h-12 shrink-0 items-center gap-1.5 border-b border-sidebar-border bg-sidebar pt-[env(safe-area-inset-top)] text-sidebar-foreground transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:min-h-12",
              (hasActiveChatConversation || (isChatWorkspacePath && buscadorAPantallaCompleta)) && "hidden md:flex",
            )}
          >
            {/* Con chats marcados (celular), sus opciones tapan el encabezado, como en WhatsApp. */}
            {isChatWorkspacePath ? <BarraDeSeleccionDeChats /> : null}
            <div className="flex w-full items-center gap-1.5 px-1.5">
              <SidebarTrigger className="-ml-1 size-7 [&_svg]:size-7" />
              <Separator orientation="vertical"/>
              {isChatWorkspacePath ? (
                <SelectorDeCanal canales={chatSidebarItems} claveActual={currentConnectionKey} />
              ) : (
                <RanuraDelTitulo fallback={<AppBreadcrumb pathname={pathname} />} />
              )}
              <div className="ml-auto flex items-center gap-0.5">
                {participaDelReparto && pathname.startsWith("/cliente") ? <RecibiendoClientesToggle /> : null}
                <BuscadorGlobal />
                <ChatNotificationBell />
                {/*
                  El aviso de mensaje nuevo SUENA en toda la app, no solo en Chats.

                  El altavoz y el sonido vivian en la pagina de Chats: estando en Inicio entraba un
                  mensaje y no sonaba nada (Alex, 13-sep-2026). Montados aca, junto a la campanita,
                  estan en cualquier pantalla; la pagina de Chats ya no los monta, para no sonar
                  dos veces. De paso la campanita se entera al instante en todas las pantallas.
                */}
                {/* Solo en /cliente: es donde el Service Worker calla el aviso porque suena la app. */}
                {chatRealtimeWorkspaceId && pathname.startsWith("/cliente") ? (
                  <>
                    <ChatsOfficialRealtime
                      enabled
                      workspaceId={chatRealtimeWorkspaceId}
                      userId={chatRealtimeUserId}
                    />
                    <ChatIncomingNotifier />
                  </>
                ) : null}
                {/*
                  La suscripción a las notificaciones del celular va aca, una sola vez, y no en la
                  pagina de Chats: una asesora que nunca abria Chats no quedaba suscrita y no le
                  llegaba "Te está llamando" con el CRM cerrado. Se sigue pidiendo el permiso tras el
                  primer toque, como antes. Tambien con solo el permiso de llamadas (sin Chats), que
                  es a quien le sale la franja de iPhone.
                */}
                {(chatRealtimeWorkspaceId || puedeVerLlamadas) && pathname.startsWith("/cliente") ? (
                  <PushSubscriptionManager enabled />
                ) : null}
                {/*
                  El signo de pregunta (copiloto de ayuda) sale del encabezado por ahora: nadie
                  lo usaba y ocupaba un lugar caro. El widget y su base de conocimiento siguen
                  enteros —solo se quito el boton— asi que volver a ponerlo es una linea.

                  El cambio de tema tambien sale de aca y vive en Perfil: es algo que se elige una
                  vez, no en cada pantalla, y en el celular el encabezado tiene lugar para tres
                  botones. Los que se usan todo el dia son buscar y las notificaciones.
                */}
              </div>
            </div>
          </header>
          <main
            className={cn(
              "flex w-full min-w-0 flex-1 min-h-0 flex-col gap-4 pt-0",
              isChatWorkspacePath && "overflow-hidden",
              isAgentWorkspacePath && "bg-transparent",
            )}
          >
            {showClientPlanAlert && clientPlanAlert ? <ClientPlanWarningBar {...clientPlanAlert} /> : null}
            {/* Con una conversación abierta no sale: en el celular le quitaria lugar al chat. */}
            {puedeVerLlamadas && pathname.startsWith("/cliente") && !hasActiveChatConversation ? (
              <AvisoInstalarPwa />
            ) : null}
            {children}
          </main>
          {showClientPlanBlock && clientPlanBlock ? <ClientPlanBlockModal {...clientPlanBlock} /> : null}
        </SidebarInset>
        {/*
          Va en el armazon y no en la pantalla de Chats: una linea caida importa en cualquier
          lugar de la app, y quien esta en el CRM o en Campanas tambien tiene que enterarse.
        */}
        <AvisoDeCanalCaido />
        <HelpCopilotWidget open={helpOpen} onClose={() => setHelpOpen(false)} />
      </SidebarProvider>
    );
  }

  return (
    <>
      <main
        className={cn(
          "w-full min-h-screen",
          isAuthPath ? "px-0" : "px-4 md:px-6 py-8 md:py-10",
        )}
      >
        {children}
      </main>
    </>
  );
}
