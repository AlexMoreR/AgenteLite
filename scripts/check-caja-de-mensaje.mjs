// Pruebas de la caja de escribir de un chat (pedido del 20-nov-2026): el texto de ayuda dice solo "Mensaje" (en el
// celular "Escribe un mensaje..." se partia en dos lineas) y los botones +, carita, chispa de IA, microfono y enviar
// miden 32 px de ancho y conservan el alto (40 px celular, 36 px compu), para que los iconos queden juntos como en
// WhatsApp y el campo de texto tenga mas espacio. Lee el codigo fuente; no necesita base ni red.
// Correr: node scripts/check-caja-de-mensaje.mjs
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

// Los archivos tienen fin de linea de Windows (CRLF): sin normalizar no se encontraba el cierre de cada boton y la prueba fallaba siempre.
const leer = (ruta) => fs.readFileSync(path.resolve(ruta), "utf8").split("\r\n").join("\n");
const panel = leer("src/components/chats/chat-conversation-panel.tsx");
const composer = leer("src/components/chats/chat-composer.tsx");
const ayuda = fs.readFileSync(path.resolve("src/lib/help-assistant/knowledge.ts"), "utf8");

// 1. Texto de ayuda.
assert.ok(
  panel.includes('placeholder={composer.placeholder || "Mensaje"}'),
  'el texto de ayuda de la caja debe ser "Mensaje"',
);
assert.ok(!panel.includes("Escribe un mensaje..."), 'el panel ya no debe decir "Escribe un mensaje..."');
assert.ok(ayuda.includes('("Mensaje")'), 'la ayuda debe nombrar la casilla como ("Mensaje")');
assert.ok(!ayuda.includes('("Escribe un mensaje...")'), "la ayuda no debe nombrar la casilla vieja");

// 2. Botones: las clases del boton (Button o button) que lleva cada aria-label.
function clasesDelBoton(fuente, ariaLabel) {
  const inicio = fuente.indexOf(ariaLabel);
  assert.ok(inicio >= 0, `no se encontro el boton ${ariaLabel}`);
  // La etiqueta va desde el "<Button" anterior hasta su primer hijo (el icono, "<Plus", "<Mic", ...).
  const apertura = fuente.lastIndexOf("<Button", inicio);
  const etiqueta = fuente.slice(apertura, fuente.indexOf("\n", fuente.indexOf(">\n", inicio)));
  const clase = etiqueta.match(/className="([^"]+)"/);
  assert.ok(clase, `el boton ${ariaLabel} no tiene className`);
  return new Set(clase[1].split(/\s+/));
}

const botones = [
  [panel, 'aria-label="Adjuntar"'],
  [panel, 'aria-label="Abrir selector de emoticones"'],
];
for (const [fuente, ariaLabel] of botones) {
  const clases = clasesDelBoton(fuente, ariaLabel);
  for (const debe of ["w-8", "h-10", "md:h-9"]) {
    assert.ok(clases.has(debe), `el boton ${ariaLabel} debe tener ${debe}`);
  }
  for (const noDebe of ["size-10", "md:size-9"]) {
    assert.ok(!clases.has(noDebe), `el boton ${ariaLabel} ya no debe tener ${noDebe}`);
  }
}

// 3. (22-nov-2026, pedido de Alex) Sin la estrella de sugerencias con IA. En la COMPU el microfono y enviar van afuera
// de la caja, redondos y verdes como en WhatsApp (48 px); en el celular se esconden ahi (max-md:!hidden) porque van
// adentro de la caja (ver 4).
assert.ok(!panel.includes('aria-label="Respuesta sugerida con IA"'), "la estrella de sugerencias ya no va");
function clasesDesde(fuente, desde) {
  const apertura = fuente.lastIndexOf("<Button", desde);
  const etiqueta = fuente.slice(apertura, fuente.indexOf(">\n", desde));
  const clase = etiqueta.match(/className=(?:"([^"]+)"|\{`([^`]+)`\})/);
  assert.ok(clase, "el boton no tiene className");
  return new Set((clase[1] ?? clase[2]).split(/\s+/));
}
const microfonos = [...panel.matchAll(/aria-label="Grabar nota de voz"/g)].map((m) => clasesDesde(panel, m.index));
assert.equal(microfonos.length, 2, "hay un microfono para el celular (adentro) y otro para la compu (afuera)");
const [delCelular, deLaCompu] = microfonos;
for (const debe of ["size-10", "rounded-full", "bg-[#25d366]"]) assert.ok(delCelular.has(debe), `el microfono del celular debe tener ${debe}`);
for (const debe of ["size-12", "rounded-full", "bg-[#25d366]", "max-md:!hidden"]) assert.ok(deLaCompu.has(debe), `el microfono de la compu debe tener ${debe}`);
const enviar = clasesDesde(composer, composer.indexOf('aria-label={pending ? "Enviando mensaje"'));
for (const debe of ["size-12", "rounded-full", "bg-[#25d366]"]) assert.ok(enviar.has(debe), `el boton de enviar debe tener ${debe}`);
assert.ok(panel.includes('<ComposerSendButton enviando={enviandoTexto} bloqueado={envioBloqueado} className="max-md:!hidden" />'), "el enviar de afuera no va en el celular");

// 4. (20-dic-2026, pedido de Alex) En el celular la caja es como la de WhatsApp en iPhone: el texto arriba a todo el
// ancho y abajo Respuestas rapidas, +, carita, camara y microfono; el + abre la hoja de circulos.
assert.ok(panel.includes("max-md:order-first max-md:basis-full"), "en el celular el texto va arriba a todo el ancho");
assert.ok(panel.includes('<span className="truncate">Mis respuestas</span>'), "la pastilla Mis respuestas (abre las respuestas rapidas)");
assert.ok(panel.includes('aria-label="Fotos y videos"'), "la camara del celular");
assert.ok(panel.includes('aria-label={hojaAbierta ? "Volver al teclado" : "Más opciones"}'), "el + del celular abre la hoja");
for (const opcion of ["Fotos y videos", "Documento", "Subir audio", "Qué decir ahora", "Enviar flujos", "Biblioteca", "Colores", "Nota interna", "Agendar seguimiento"]) {
  assert.ok(panel.includes(`texto: "${opcion}"`), `la hoja trae ${opcion}`);
}

console.log("check-caja-de-mensaje: OK");
