# Guía de diseño del CRM

Es la guía que comparan los revisores de experiencia y diseño. La asesora usa el CRM sobre todo en el celular.

## Las cinco reglas fijas

Reglas de Alexander (13-dic-2026). Están escritas **una sola vez**, aquí, con el mismo texto en `docs/diseno.md` de
Gestión y de AgenteLite. Las leen el constructor, el revisor de diseño y el de experiencia de la fábrica, y los revisores
del Coordinador. Aplican a **toda pantalla nueva o cambiada**.

1. **Primero el celular.** Se diseña y se revisa a **390 px** de ancho y después en computador (**1280 px**). Sin prefijo
   = celular; `sm:`, `md:`, `lg:` agrandan. Nada se mueve de lado ni se corta (`truncate` o `break-words` en nombres
   largos). Botones de al menos 44 px de alto. Una columna en el celular; más columnas desde `md:`.
2. **Solo lo que ya existe.** Componentes shadcn que ya están en `src/components/ui/` y Tailwind con los colores del
   tema (`bg-card`, `text-muted-foreground`, `bg-primary`, `text-destructive`…). Sin librerías nuevas, sin CSS suelto, sin
   estilos en línea y sin colores escritos a mano.
3. **Cero texto explicativo.** Solo título, botones, interruptores y los campos necesarios con etiqueta corta.
   - **Pantalla con texto explicativo = diseño RECHAZADO.** Cuenta como explicativo: párrafos, descripciones, subtítulos
     que explican, textos de ayuda bajo un título, campo o interruptor (de una línea también), y avisos que cuentan cómo
     funciona algo.
   - **Sí se queda:** título (1 a 4 palabras), botones con verbo, interruptores, campos con etiqueta corta, los **datos**
     (nombres, cifras, estados, fechas, el texto del mensaje que se enviará a una clienta) y los errores cortos de validación.
   - Estado vacío: máximo 3 o 4 palabras («Aún no hay datos»).
   - Si algo necesita explicación, primero se rediseña la pantalla o se quita. Si aún hace falta, va detrás de un ícono de
     pregunta al lado del título de la tarjeta (`Ayuda`, en `src/components/ui/ayuda.tsx`), nunca escrita en la vista
     (Alexander, 28-dic-2026). Uno por tarjeta, no uno por campo.
   - Es una regla de las pantallas de la aplicación. **No** aplica al contenido público para Google de magilus.com (guías,
     fichas, bloques SEO, preguntas frecuentes).
   - Español sencillo, sin siglas internas que la asesora no conoce.
4. **Un solo botón principal por pantalla** (variante `default`). Lo demás es `outline`, `ghost` o va en el menú `⋯`
   (`dropdown-menu`).
5. **Abrir la pantalla de verdad antes de aprobar.** Con captura a 390 y a 1280 px y comprobación de que no hay scroll
   horizontal ni texto cortado. Si la pantalla pide sesión o base de datos: la app local, o una maqueta con **datos
   inventados** y el **mismo componente real**; nunca datos de clientes reales ni contraseñas reales. La maqueta no se
   deja en el repo. Si no se puede abrir, no se aprueba.

**Quién revisa.** Dos revisores separados, **diseño** y **experiencia**, contestan APRUEBA o DEVUELVE con motivos.
Antes de cada revisión leen «Decisiones de Magilus» del cerebro; si no pueden leerlas, no aprueban. Un DEVUELVE vuelve al
constructor (mismo PR), corrige y se revisa otra vez. Sin los dos APRUEBA no se une; tras tres devoluciones pasa a
«Necesita humano» con el motivo.

---

## Cómo se hace: componentes (regla de AGENTS.md)

- Todo componente nuevo parte de `shadcn` o de un componente existente en `src/components/ui`.
- Si ya hay un componente base para el caso, se usa en vez de crear `div` o wrappers visuales nuevos dentro del feature.
- Si falta una pieza, se crea o extiende primero en `src/components/ui` y luego se reutiliza; no se inventa un patrón aislado.
- Los contenedores reutilizan tokens y patrones del proyecto. Nada de radios grandes, paddings grandes o sombras intensas
  sin que el diseño lo pida.
- Antes de crear un patrón visual nuevo, se busca si ya existe uno parecido en el repo.

## Cómo se toman las capturas (el Coordinador)

Los revisores del Coordinador (`trabajador-tablero/lib/revisores.mjs`) son los mismos dos y contestan APROBADO o CAMBIOS.
Con cada pantalla nueva o cambiada se toman 2 fotos y se suben en la rama:

```
npx playwright screenshot --viewport-size=390,844 --full-page <url> docs/capturas/<id-corto>/<pantalla>-celular.png
npx playwright screenshot --viewport-size=1280,800 --full-page <url> docs/capturas/<id-corto>/<pantalla>-computador.png
```

- Si la pantalla pide sesión o base de datos, se arma una página temporal fuera de `/cliente` con datos inventados y el
  mismo componente real; se borra antes del commit. Las capturas se quedan en la rama; la maqueta no.
- El commit «resultado:» lleva por pantalla `CAPTURA: celular <ruta>` y `CAPTURA: computador <ruta>`.
- Si no se puede tomar la foto, la tarea se frena (`revision=FALLO`): no se sube con un aviso.
