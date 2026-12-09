"use client";

import { useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";

import { guardarClaveClaudeAction, probarClaveClaudeAction, quitarClaveClaudeAction } from "@/app/actions/mcp-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * La clave de la API de Claude: con ella contesta la IA del CRM (Claude Haiku).
 * Se guarda cifrada. Aquí nunca se vuelve a ver completa: solo cómo termina.
 */
export function ClaveDeLaApiClaude({ guardada: guardadaInicial, ultimos4: ultimos4Inicial }: { guardada: boolean; ultimos4: string | null }) {
  const [guardada, setGuardada] = useState(guardadaInicial);
  const [ultimos4, setUltimos4] = useState(ultimos4Inicial);
  const [clave, setClave] = useState("");
  const [resultado, setResultado] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [pendiente, iniciar] = useTransition();

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-6">
      <div className="flex items-center gap-2">
        <Sparkles className="size-5 text-primary" />
        <h2 className="text-base font-semibold">Clave de la API de Claude</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Con esta clave contesta la IA del CRM (Claude Haiku 5.5). Se guarda cifrada y no se vuelve a mostrar completa.
        {guardada ? <> Hoy hay una guardada que termina en <strong>····{ultimos4}</strong>.</> : " Hoy no hay ninguna guardada."}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="password"
          autoComplete="off"
          value={clave}
          onChange={(evento) => {
            setClave(evento.target.value);
            setResultado(null);
          }}
          placeholder={guardada ? "Pega una clave nueva para cambiarla" : "Pega aquí la clave"}
        />
        <Button
          type="button"
          variant="outline"
          disabled={pendiente || (!clave.trim() && !guardada)}
          onClick={() =>
            iniciar(async () => {
              setResultado(await probarClaveClaudeAction(clave));
            })
          }
        >
          Probar
        </Button>
        <Button
          type="button"
          disabled={pendiente || !clave.trim()}
          onClick={() =>
            iniciar(async () => {
              const r = await guardarClaveClaudeAction(clave);
              if (r.ok) {
                setGuardada(true);
                setUltimos4(r.ultimos4);
                setClave("");
                setResultado(null);
                toast.success("Clave guardada");
              } else {
                setResultado({ ok: false, mensaje: r.mensaje });
              }
            })
          }
        >
          Guardar
        </Button>
      </div>
      {resultado ? <p className={`text-sm ${resultado.ok ? "text-emerald-600" : "text-destructive"}`}>{resultado.mensaje}</p> : null}
      {guardada ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pendiente}
          onClick={() =>
            iniciar(async () => {
              const r = await quitarClaveClaudeAction();
              if (r.ok) {
                setGuardada(false);
                setUltimos4(null);
                toast.success("Clave quitada");
              }
            })
          }
        >
          Quitar la clave guardada
        </Button>
      ) : null}
    </section>
  );
}
