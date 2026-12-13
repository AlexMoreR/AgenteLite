"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  AlarmClock,
  Send,
  Bot,
  BriefcaseBusiness,
  Cable,
  Blocks,
  FileText,
  GraduationCap,
  Home,
  KanbanSquare,
  Megaphone,
  MessageSquare,
  MessageSquareMore,
  Network,
  Package,
  PhoneCall,
  BellRing,
  BookOpen,
  Share2,
  Tags,
  Truck,
  UserCog,
  Users,
  Users2,
  Video,
  Wallet,
  Workflow,
} from "lucide-react"

import { NavChats } from "@/components/nav-chats"
import { NavCrm } from "@/components/nav-crm"
import { NavDireccion } from "@/components/nav-direccion"
import { NavUser } from "@/components/nav-user"
import { TeamSwitcher } from "@/components/team-switcher"
import { etiquetaDeVersion } from "@/lib/version-del-crm"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import {
  adminModuleDefinitions,
  type AdminModuleKey,
} from "@/lib/admin-modules"

const moduleIconMap: Record<AdminModuleKey, React.ComponentType> = {
  config_users: Users,
  config_business: BriefcaseBusiness,
  config_permissions: UserCog,
  config_whatsapp: MessageSquareMore,
  fabrica: Workflow,
  products: Package,
  categories: Tags,
  suppliers: Truck,
  quotes: Blocks,
  chats: MessageSquare,
  contacts: Users2,
  crm: KanbanSquare,
  flows: FileText,
  seguimientos: AlarmClock,
  campanas: Send,
  marketing_ia: Megaphone,
  finanzas: Wallet,
  connection: Cable,
  agents: Bot,
  agents_v2: Workflow,
  products_v2: Package,
  llamadas: PhoneCall,
  diagramas: Share2,
  tableros_inteligentes: Network,
  reuniones: Video,
  client_official_api: MessageSquare,
  client_team: Users,
}

type AppSidebarProps = React.ComponentProps<typeof Sidebar> & {
  adminModuleAccess?: Record<AdminModuleKey, boolean>
  brandName?: string
  user?: {
    name?: string | null
    email?: string | null
    image?: string | null
    role?: string | null
  }
  currentConnectionKey?: string
  /** Dueño o administrador: le aparece el Supervisor dentro de CRM. */
  esJefeDelNegocio?: boolean
  chatSidebarItems?: Array<{
    title: string
    url: string
    helper?: string
    kind?: "general" | "evolution" | "official"
  }>
}

export function AppSidebar({
  adminModuleAccess = {} as Record<AdminModuleKey, boolean>,
  brandName = "Magilus",
  user,
  currentConnectionKey = "",
  esJefeDelNegocio = false,
  chatSidebarItems = [],
  ...props
}: AppSidebarProps) {
  const pathname = usePathname()
  /*
    En Chats el menu NO precarga. Cada pushState de la bandeja (cambiar de pastilla, abrir un chat)
    hace que Next vuelva a precargar todos los enlaces visibles con mas de 30 s: eran 1-3 pedidos
    al servidor por toque (layout de /cliente incluido). Fuera de Chats todo sigue igual.
  */
  const enChats = pathname.startsWith("/cliente/chats")
  const visibleModules = adminModuleDefinitions.filter((module) => adminModuleAccess[module.key])
  const visibleModulesWithoutChats = visibleModules.filter(
    (module) => module.key !== "chats" && module.key !== "crm" && module.key !== "config_business" && module.key !== "config_permissions" && module.key !== "config_whatsapp",
  )
  const topModules = visibleModulesWithoutChats.filter((module) =>
    module.key === "products" || module.key === "categories" || module.key === "suppliers",
  )
  const contactsModule = visibleModulesWithoutChats.find((module) => module.key === "contacts") ?? null
  const ContactsIcon = contactsModule ? moduleIconMap[contactsModule.key] : null
  const remainingModules = visibleModulesWithoutChats.filter(
    (module) => module.key !== "products" && module.key !== "categories" && module.key !== "suppliers" && module.key !== "contacts",
  )
  const businessHref = user?.role === "CLIENTE" || user?.role === "ADMIN" ? "/cliente/negocio" : null

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className="p-1.5">
        <TeamSwitcher
          teams={[
            {
              name: brandName,
              // El logo de Magilus va en el mismo cuadro de 32 px que tenía el robot; es ancho, por eso
              // object-contain: se ve completo y centrado.
              // eslint-disable-next-line @next/next/no-img-element
              logo: <img src="/magilus-logo.svg" alt="Magilus" className="size-full object-contain" />,
              // Debajo del nombre, la versión que tiene abierta la persona: "v1.0.812" o "v1.0.dev".
              // Next deja el número fijo al armar el build.
              plan: etiquetaDeVersion(process.env.NEXT_PUBLIC_VERSION_NUMERO),
            },
          ]}
        />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup >
          <SidebarGroupContent className="flex flex-col">
            <SidebarMenu>
              {topModules.map((module) => {
                const Icon = moduleIconMap[module.key]
                const isActive = pathname === module.path || pathname.startsWith(`${module.path}/`)

                return (
                  <SidebarMenuItem key={module.key}>
                    <SidebarMenuButton render={<Link href={module.path} prefetch={enChats ? false : undefined} />} isActive={isActive}>
                      <Icon />
                      <span>{module.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
            {/* "Inicio" y aparte del CRM a proposito: el CRM es la herramienta del negocio y esta
                pantalla es como viene UNA persona —es lo primero que abre en el dia—. Metida
                adentro del CRM se leia como una vista mas del informe general, que es justo lo
                que no es. */}
            {adminModuleAccess.crm ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/cliente/mi-tablero" prefetch={enChats ? false : undefined} />}
                    isActive={pathname.startsWith("/cliente/mi-tablero")}
                  >
                    <Home />
                    <span>Inicio</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : null}
            {adminModuleAccess.chats ? (
              <NavChats
                currentConnectionKey={currentConnectionKey}
                isChatsRoute={enChats}
                chatSidebarItems={chatSidebarItems}
              />
            ) : null}
            {adminModuleAccess.crm ? (
              <NavCrm
                currentView={
                  pathname.startsWith("/cliente/crm/tablero")
                    ? "tablero"
                    : pathname.startsWith("/cliente/crm/kanban")
                      ? "kanban"
                      : pathname.startsWith("/cliente/crm/registro")
                        ? "registro"
                        : pathname.startsWith("/cliente/crm/guiones")
                          ? "guiones"
                          : pathname.startsWith("/cliente/crm/carta-de-colores")
                            ? "carta-de-colores"
                            : "mi-dia"
                }
                isCrmRoute={pathname.startsWith("/cliente/crm")}
                esJefe={esJefeDelNegocio}
                sinPrecarga={enChats}
              />
            ) : null}
            {/* Dirección: las pantallas del dueño, separadas del CRM. Solo dueño y administradores. */}
            {adminModuleAccess.crm && esJefeDelNegocio ? (
              <NavDireccion currentPath={pathname} sinPrecarga={enChats} />
            ) : null}
            {/* El coach de ventas: el jefe ve al equipo; cada asesora, solo lo suyo. */}
            {adminModuleAccess.crm ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/cliente/equipo/coach" prefetch={enChats ? false : undefined} />}
                    isActive={pathname.startsWith("/cliente/equipo/coach")}
                  >
                    <GraduationCap />
                    <span>Coach</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : null}
            {/*
              Automatizaciones va SOLA, fuera del CRM: es administrativa (mover leads en cantidad) y no
              una vista de trabajo. A una asesora no se le muestra; la pagina igual exige ser dueño o
              administrador del negocio.
            */}
            {esJefeDelNegocio ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/cliente/automatizaciones" prefetch={enChats ? false : undefined} />}
                    isActive={pathname.startsWith("/cliente/automatizaciones")}
                  >
                    <Workflow />
                    <span>Automatizaciones</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {/* El libro de reglas del V3: se dicta por Claude y aca se mira lo que quedo. */}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/cliente/agente-v3" prefetch={enChats ? false : undefined} />}
                    isActive={pathname.startsWith("/cliente/agente-v3")}
                  >
                    <BookOpen />
                    <span>Agente V3</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {/* El agente de seguimientos (T-1277): un solo agente para todos los seguimientos. Sube apagado. */}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/cliente/agente-de-seguimiento" prefetch={enChats ? false : undefined} />}
                    isActive={pathname.startsWith("/cliente/agente-de-seguimiento")}
                  >
                    <BellRing />
                    <span>Agente de seguimientos</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {/* Conectar Claude por MCP ahora es una pestaña de Negocio (/cliente/negocio/claude). */}
              </SidebarMenu>
            ) : null}
            {contactsModule ? (
              <SidebarMenu>
                <SidebarMenuItem key={contactsModule.key}>
                  <SidebarMenuButton
                    render={<Link href={contactsModule.path} prefetch={enChats ? false : undefined} />}
                    isActive={pathname === contactsModule.path || pathname.startsWith(`${contactsModule.path}/`)}
                  >
                    {ContactsIcon ? <ContactsIcon /> : null}
                    <span>{contactsModule.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : null}
            <SidebarMenu>
              {remainingModules.map((module) => {
                const Icon = moduleIconMap[module.key]
                const isActive = pathname === module.path || pathname.startsWith(`${module.path}/`)

                return (
                  <SidebarMenuItem key={module.key}>
                    <SidebarMenuButton render={<Link href={module.path} prefetch={enChats ? false : undefined} />} isActive={isActive}>
                      <Icon />
                      <span>{module.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-1.5">
        <NavUser
          user={{
            name: user?.name ?? "Usuario",
            email: user?.email ?? "usuario@example.com",
            avatar: user?.image ?? "/avatars/shadcn.jpg",
          }}
          businessHref={businessHref}
        />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
