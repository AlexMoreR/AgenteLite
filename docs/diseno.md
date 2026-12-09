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

## Las 4 reglas del celular

1. **375 px sin scroll de lado.** Nada se sale del ancho de la pantalla: tablas, tarjetas y textos largos se adaptan.
2. **Botones de al menos 44 px** de alto y de ancho para tocarlos con el dedo.
3. **Textos cortos**, en español sencillo. Sin bloques largos de texto.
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
- **El diseño nunca frena una tarjeta.** Solo frenan seguridad y código (algo que no funciona, una prueba o build que
  falla, o un riesgo de seguridad). Si faltan las capturas, si falla Playwright o si experiencia o diseño piden cambios,
  la tarjeta sigue: el revisor revisa con el código y lo anota. Lo pequeño se corrige en el mismo intento (2 vueltas) y lo
  grande queda como `DISEÑO PENDIENTE: <pantalla> — <pedido>` en el commit «resultado:» y crea sola una tarjeta
  «Mejorar diseño de [pantalla]» en Desarrollos. `revision=FALLO` solo vale con `revisor=seguridad` o `revisor=codigo`.
