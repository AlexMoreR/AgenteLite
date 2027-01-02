import assert from "node:assert/strict";
import { test } from "node:test";

import { bloqueDeLosHechos, ciudadYaDada, esFlujoSinFotosDelProducto, hechosDelChat, problemasDeFotosYCiudad, type MensajeDelCandado } from "./fotos-y-ciudad";
import { municipioDelTexto } from "./municipios";

const m = (direction: "INBOUND" | "OUTBOUND", content: string | null, type = "TEXT", mediaUrl: string | null = null): MensajeDelCandado => ({
  direction, type, content, mediaUrl, status: "SENT", createdAt: new Date("2026-12-28T20:00:00Z"),
});
const ANUNCIO = m("INBOUND", "Hola, me interesa el COMBO de estética (camilla, escalera, silla y auxiliar)");
const PORTADA = m("OUTBOUND", "Bienvenid@ a *Magilus* 👑\nFabricantes de mobiliario", "IMAGE", "https://crm.magilus.com/uploads/chatbot-flows/1797809685298-portada_magilus_whatsapp.jpg");
const OFRECE = m("OUTBOUND", "¿Te mando las *fotos* del combo con el precio? 📸");
const VIDEO = m("OUTBOUND", null, "VIDEO", "https://app.aizenbot.com/uploads/chatbot-flows/1784125390312-WhatsApp_Video.mp4");
const PIDE = m("OUTBOUND", "¿En qué *ciudad* estás? Te confirmo el envío 🚚");

test("los cuatro chats del issue 74: ninguno de esos mensajes sale", () => {
  const casos: Array<{ chat: MensajeDelCandado[]; textos: string[]; ciudad: string | null }> = [
    {
      // cv200df61c266bae75dc3ca285: le ofrecieron las fotos y nunca se las mandaron.
      chat: [ANUNCIO, PORTADA, OFRECE],
      ciudad: null,
      textos: [
        "Buenas tardes, el combo completo de camilla, escalera, silla y carrito queda en *$989.000*, con garantía de 1 año y factura. ¿Te lo separo?",
        "Hola, ¿te lo separo?",
      ],
    },
    {
      // cvf992fe6e9aa45f174f182229
      chat: [ANUNCIO, PORTADA, OFRECE, m("INBOUND", "Por favor"), VIDEO, PIDE, m("INBOUND", "En Medellín")],
      ciudad: "Medellín",
      textos: ["Hola, ¿me confirmas la ciudad de Medellín para cotizarte el combo con envío? Así te digo el costo exacto."],
    },
    {
      // cvc473d70f7e4b7c2bcde0e6eb: la ciudad iba en los datos de la cotización (datos cambiados).
      chat: [VIDEO, m("OUTBOUND", "*Datos de Cotización*\n🏙️ Ciudad y Barrio:"), m("INBOUND", "Ana Pérez \n1000000001\nana@correo.com \n3000000000\nCalle 1 # 2-3\nSan Gil Santander")],
      ciudad: "San Gil",
      textos: [
        "Buenas tardes, ¿a qué ciudad te lo enviaríamos?",
        "Buenas tardes, ya tenemos tus datos y el combo está listo para cotizar. Solo me falta saber a qué ciudad te lo enviaríamos, así te confirmo cuánto te queda con envío.",
      ],
    },
    {
      // cv0cd3ba2b843a1da03cab9aaa
      chat: [VIDEO, m("OUTBOUND", "En que ciudad te encuentras?"), m("INBOUND", "Si, es para el\nBagre - Antioquia")],
      ciudad: "El Bagre",
      textos: ["Buenas noches, ¿me confirmas si el envío es a El Bagre para cotizarte la camilla blanca?"],
    },
  ];
  for (const caso of casos) {
    const hechos = hechosDelChat(caso.chat);
    assert.equal(hechos.ciudad, caso.ciudad);
    for (const texto of caso.textos) assert.notDeepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  }
});

test("quien ya vio fotos puede recibir el cierre; sin ciudad sí se pregunta", () => {
  const hechos = hechosDelChat([ANUNCIO, PORTADA, OFRECE, m("INBOUND", "Si"), VIDEO]);
  assert.deepEqual(hechos, { yaVioFotos: true, ciudad: null });
  for (const texto of ["Hola, ¿te animas con el combo?", "Hola, ¿te lo separo?", "Hola, ¿a qué ciudad te lo enviaríamos? Así te confirmo el envío."]) {
    assert.deepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  }
});

test("sin fotos: solo ofrecerlas, mandarlas o el cierre amable de 7 días", () => {
  const hechos = { yaVioFotos: false, ciudad: null };
  for (const texto of [
    "Hola, ¿te mando las fotos del combo con el precio?",
    "No te escribo más para no molestarte. Si más adelante quieres el combo, aquí te lo tengo. ¡Éxitos!",
    "Te dejo de escribir para no molestarte. ¿Lo dejamos para más adelante? Aquí te lo tengo cuando quieras.",
  ]) assert.deepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  for (const texto of ["¿Te lo aparto?", "Hola, ¿te animas con el combo?", "Hola, ¿qué te falta para decidirte con el combo?", "Hola, ¿qué te falta para animarte?", "¿Lo prefieres completo o por piezas?"]) {
    assert.notDeepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  }
  // Con la foto pegada sale cualquier pregunta, menos el cierre. Una orden del dueño tampoco cierra.
  assert.deepEqual(problemasDeFotosYCiudad("¿Te gusta así?", hechos, { llevaFotos: true }), []);
  assert.notDeepEqual(problemasDeFotosYCiudad("¿Te lo separo?", hechos, { llevaFotos: true }), []);
  assert.deepEqual(problemasDeFotosYCiudad("Hola, ¿en qué ciudad estás?", hechos, { esOrden: true }), []);
  assert.notDeepEqual(problemasDeFotosYCiudad("Hola, ¿te lo separo?", hechos, { esOrden: true }), []);
});

test("sin fotos mandadas no se pregunta si ya las vio (1-ene-2027)", () => {
  const darlasPorVistas = [
    "Hola, ¿ya tuviste chance de ver las *fotos del combo de camilla, escalera, silla y auxiliar* con su precio?",
    "¿Ya tuviste chance de ver las fotos del combo? Si me dices la ciudad, te confirmo cuánto te queda con envío.",
    "Hola, ¿pudiste ver las fotos del combo? Si me dices en qué ciudad estás, te confirmo el envío.",
    "Hola, ¿qué te parecieron las fotos del combo?",
    "¿Te gustaron las fotos que te mandé?",
    "Si quieres, te las vuelvo a mandar. Son las fotos del combo con el precio.",
  ];
  for (const texto of darlasPorVistas) {
    assert.match(problemasDeFotosYCiudad(texto, { yaVioFotos: false, ciudad: null }).join(), /ofréceselas/, texto);
    assert.deepEqual(problemasDeFotosYCiudad(texto, { yaVioFotos: true, ciudad: null }), [], texto);
  }
  for (const texto of ["Hola, ¿quieres ver las fotos del combo?", "¿Te mando un video para que veas cómo queda?", "Tengo listas las fotos del combo a *$989.000*. ¿Te las paso?", "Así puedes ver el acabado. ¿Te envío las fotos?"]) {
    assert.deepEqual(problemasDeFotosYCiudad(texto, { yaVioFotos: false, ciudad: null }), [], texto);
  }
});

test("qué cuenta como foto del producto", () => {
  const vio = (mensaje: MensajeDelCandado, ajenos: string[] = []) => hechosDelChat([mensaje], ajenos).yaVioFotos;
  assert.equal(vio(PORTADA), false);
  assert.equal(vio(OFRECE), false);
  assert.equal(vio(m("INBOUND", null, "IMAGE", "/uploads/chat-media/x.jpg")), false);
  assert.equal(vio({ ...VIDEO, status: "FAILED" }), false);
  assert.equal(vio(m("OUTBOUND", null, "IMAGE", "/uploads/carta-colores/cuerotex-1.png")), false);
  assert.equal(vio(m("OUTBOUND", null, "IMAGE", "https://a/uploads/1791908926495-Medios_de_pago_Magilus.png")), false);
  assert.equal(vio(m("OUTBOUND", null, "DOCUMENT", "https://a/uploads/1788544229443-RUT-Empresa.pdf")), false);
  assert.equal(vio(m("OUTBOUND", null, "IMAGE", "https://a/uploads/color.jpg"), ["https://b/uploads/color.jpg"]), false);
  assert.equal(vio(m("OUTBOUND", null, "DOCUMENT", "https://a/uploads/1-COMBO_DE_CAMILLAS.pdf")), true);
  assert.equal(vio(m("OUTBOUND", null, "IMAGE", "https://a/uploads/chat-media/2.jpg")), true);
  assert.ok(esFlujoSinFotosDelProducto("COLORES") && esFlujoSinFotosDelProducto("Medio de pago"));
  assert.ok(!esFlujoSinFotosDelProducto("Foto de combo de camilla") && !esFlujoSinFotosDelProducto("Video combo armado"));
});

test("la ciudad: sola, en una frase, o lo que contestó a la pregunta", () => {
  const tras = (texto: string) => ciudadYaDada([{ de: "negocio", texto: "¿En qué ciudad estás?", en: new Date() }, { de: "cliente", texto, en: new Date() }]);
  assert.equal(tras("Turbo"), "Turbo");
  assert.equal(tras("Guachucal Nariño"), "Guachucal Narino");
  for (const texto of ["Rosado", "Cuánto vale?", "Gracias", "Si", "Aún no", "👍", "Mi local es pequeño"]) assert.equal(tras(texto), null, texto);
  assert.equal(municipioDelTexto("San Gil Santander,"), "San Gil");
  assert.equal(municipioDelTexto("vivo en Puerto Boyacá"), "Puerto Boyacá");
  assert.equal(municipioDelTexto("La Mesa Cundinamarca"), "La Mesa");
  for (const texto of ["la mesa", "qué pongo en la mesa", "pago en el banco", "es para plata", "Carolina Vélez", "están en Cali?", "la silla y la mesa para uñas"]) {
    assert.equal(municipioDelTexto(texto), null, texto);
  }
});

test("nombrar la ciudad para avanzar no es preguntarla", () => {
  const hechos = { yaVioFotos: true, ciudad: "Medellín" };
  for (const texto of [
    "Hola, ¿te hago la cotización del combo a Medellín, sin compromiso?",
    "Hola, Medellín y el color rosado ya los tengo anotados. ¿Me pasas tu nombre completo y la dirección, y te paso el valor exacto con envío?",
    "Hola, ¿en qué color te gustaría el combo?",
    "Hola, ¿me confirmas el color y te cotizo el combo a Medellín?",
  ]) assert.deepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  for (const texto of ["¿El envío sería a Medellín?", "Es para Medellín, ¿cierto?", "¿Dónde estás? Así te cotizo", "¿A dónde te lo enviamos?", "Dime tu ciudad y te cotizo", "¿Me cuentas en qué ciudad estás?"]) {
    assert.notDeepEqual(problemasDeFotosYCiudad(texto, hechos), [], texto);
  }
});

test("la IA lee los hechos antes de escribir", () => {
  assert.match(bloqueDeLosHechos({ yaVioFotos: false, ciudad: "San Gil" }), /NO ha visto fotos[\s\S]*Ya dio la ciudad: San Gil/);
});
