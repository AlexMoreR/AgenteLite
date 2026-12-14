# Guía de diseño del CRM

Es la guía que comparan los revisores de experiencia y diseño. La asesora usa el CRM sobre todo en el celular: primero
se diseña para 375 px y después se mira en el computador.

## Componentes (regla de AGENTS.md)

- Todo componente nuevo parte de `shadcn` o de un componente existente en `src/components/ui`.
- Si ya hay un componente base para el caso, se usa en vez de crear `div` o wrappers visuales nuevos dentro del feature.
- Si falta una pieza, se crea o extiende primero en `src/components/ui` y luego se reutiliza; no se inventa un patrón aislado.
- Los contenedores reutilizan tokens y patrones del proyecto. Nada de radios grandes, paddings grandes o sombras intensas
  sin que el diseño lo pida.
- Antes de crear un patrón visual nuevo, se busca si ya existe uno parecido en el repo.

## Regla dura: cero texto explicativo

Regla de Alexander (13-dic-2026): **cero texto explicativo en las pantallas.** Solo título, botones, interruptores y los
campos necesarios, cada uno con su etiqueta corta. Nada de párrafos ni descripciones.

- **Pantalla con texto explicativo = diseño RECHAZADO.** Cuenta como explicativo: párrafos, descripciones, subtítulos
  que explican, textos de ayuda bajo un título, campo o interruptor, y avisos que cuentan cómo funciona algo.
- **Sí se queda:** título, botones, interruptores, campos con etiqueta corta y los **datos** (nombres, cifras, estados,
  fechas, el texto del mensaje que se enviará a una clienta).
- Estado vacío: máximo 3 o 4 palabras.
- Los errores cortos de validación no son texto explicativo.
- Aplica a las pantallas de la aplicación (panel, admin, cliente). **No** aplica al contenido público para Google
  (guías, fichas, bloques SEO, preguntas frecuentes de magilus.com).

## Las 4 reglas del celular

1. **375 px sin scroll de lado.** Nada se sale del ancho de la pantalla: tablas, tarjetas y textos largos se adaptan.
2. **Botones de al menos 44 px** de alto y de ancho para tocarlos con el dedo.
3. **Cero texto explicativo**, etiquetas cortas en español sencillo (ver la regla dura de arriba).
4. **shadcn o `src/components/ui`**: no se hacen a mano botones, campos, diálogos ni tarjetas.

## Cómo se toman las capturas

Con cada pantalla nueva o cambiada se toman 2 fotos y se suben en la rama:

```
npx playwright screenshot --viewport-size=375,812 --full-page <url> docs/capturas/<id-corto>/<pantalla>-celular.png
npx playwright screenshot --viewport-size=1280,800 --full-page <url> docs/capturas/<id-corto>/<pantalla>-computador.png
```

- Si la pantalla pide sesión o base de datos, se arma una página temporal fuera de `/cliente` con datos inventados y el
  mismo componente real; se borra antes del commit.
- El commit «resultado:» lleva por pantalla `CAPTURA: celular <ruta>` y `CAPTURA: computador <ruta>`.
- Si no se puede tomar la foto, la tarea se frena (`revision=FALLO`): no se sube con un aviso.
