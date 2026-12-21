// Pruebas de quién puede tomar el chat de otra asesora. Correr: npm run test:tomar-chat-ajeno
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  MOTIVO_ADMIN,
  MOTIVO_MANUAL,
  MOTIVO_SUPERVISORA_POR_DEMORA,
  puedeTomarChatAjeno,
  type EntradaTomarChatAjeno,
} from "./tomar-chat-ajeno";

/** Una hora de Bogotá (UTC-5) del 8-nov-2026, en ms (dentro de la franja 7:00 a 23:00). */
const bogota = (hora: string) => Date.parse(`2026-11-08T${hora}-05:00`);

const MARIA = "maria-supervisora";
const INGRID = "ingrid-asesora";
const GENESIS = "genesis-asesora";
const ALEX = "alex-owner";

function entrada(extra: Partial<EntradaTomarChatAjeno> = {}): EntradaTomarChatAjeno {
  return {
    esAdmin: false,
    esSupervisora: true,
    actorId: MARIA,
    asesoraActualId: INGRID,
    asesoraActualNombre: "Ingrid",
    destinoId: MARIA,
    ultimoEsDeLaClienta: true,
    esperaDesde: bogota("12:00:00"),
    ultimaAsignacion: null,
    ahora: new Date(bogota("12:02:00")),
    minutosReasignar: 10,
    ...extra,
  };
}

test("supervisora se toma un chat de Ingrid con la clienta esperando 2 min: rechazado con el mensaje", () => {
  const r = puedeTomarChatAjeno(entrada());
  assert.equal(r.permitido, false);
  assert.equal(
    !r.permitido && r.error,
    "Este chat es de Ingrid. Solo puedes tomarlo si lleva 10 minutos sin contestar.",
  );
});

test("el mensaje usa los minutos de la configuración", () => {
  const r = puedeTomarChatAjeno(entrada({ minutosReasignar: 15 }));
  assert.equal(!r.permitido && r.error, "Este chat es de Ingrid. Solo puedes tomarlo si lleva 15 minutos sin contestar.");
});

test("con 10 min o más sin respuesta de Ingrid: permitido con motivo de demora", () => {
  const r = puedeTomarChatAjeno(entrada({ ahora: new Date(bogota("12:10:00")) }));
  assert.equal(r.permitido, true);
  assert.equal(r.permitido && r.motivo, MOTIVO_SUPERVISORA_POR_DEMORA);
  assert.equal(r.permitido && r.deQuien, INGRID);
});

test("si el último mensaje es de Ingrid, aunque pasen más de 10 min: rechazado", () => {
  const r = puedeTomarChatAjeno(entrada({ ultimoEsDeLaClienta: false, ahora: new Date(bogota("15:00:00")) }));
  assert.equal(r.permitido, false);
});

test("si le pasaron el chat a Ingrid hace poco, el reloj arranca en la asignación", () => {
  const r = puedeTomarChatAjeno(
    entrada({ ultimaAsignacion: bogota("12:08:00"), ahora: new Date(bogota("12:12:00")) }),
  );
  assert.equal(r.permitido, false);
});

test("de noche el reloj no corre: 10 min contados desde las 22:55 no se cumplen a las 23:05", () => {
  const r = puedeTomarChatAjeno(entrada({ esperaDesde: bogota("22:55:00"), ahora: new Date(bogota("23:05:00")) }));
  assert.equal(r.permitido, false);
});

test("la supervisora asigna el chat de Ingrid a otra asesora: permitido", () => {
  const r = puedeTomarChatAjeno(entrada({ destinoId: GENESIS }));
  assert.equal(r.permitido, true);
  assert.equal(r.permitido && r.motivo, MOTIVO_MANUAL);
});

test("la supervisora toma un chat sin asesora: permitido", () => {
  const r = puedeTomarChatAjeno(entrada({ asesoraActualId: null, asesoraActualNombre: null }));
  assert.equal(r.permitido, true);
  assert.equal(r.permitido && r.deQuien, null);
});

test("OWNER/ADMIN pasa el chat de Ingrid a otra asesora o a sí mismo: siempre permitido", () => {
  for (const destinoId of [GENESIS, ALEX]) {
    const r = puedeTomarChatAjeno(
      entrada({ esAdmin: true, esSupervisora: false, actorId: ALEX, destinoId, ahora: new Date(bogota("12:01:00")) }),
    );
    assert.equal(r.permitido, true);
    assert.equal(r.permitido && r.motivo, MOTIVO_ADMIN);
    assert.equal(r.permitido && r.deQuien, INGRID);
  }
});

test("una asesora normal sigue igual: no le quita chats a otra, sí los suyos y los libres", () => {
  const normal = { esSupervisora: false, actorId: GENESIS };
  assert.equal(puedeTomarChatAjeno(entrada({ ...normal, destinoId: null })).permitido, false);
  assert.equal(puedeTomarChatAjeno(entrada({ ...normal, destinoId: "otra" })).permitido, false);
  assert.equal(puedeTomarChatAjeno(entrada({ ...normal, asesoraActualId: null, destinoId: GENESIS })).permitido, true);
  assert.equal(puedeTomarChatAjeno(entrada({ ...normal, asesoraActualId: GENESIS, destinoId: "otra" })).permitido, true);
});

test("assignChatAction y assignOfficialApiChat usan la regla del servidor", () => {
  const fuente = readFileSync("src/app/actions/chats-actions.ts", "utf8");
  assert.equal(fuente.match(/await decidirTomaDeChat\(/g)?.length, 2);
  assert.match(fuente, /source: "official", assignedToUserId/);
  assert.match(fuente, /source: "agent", assignedToUserId/);
  assert.match(fuente, /motivo: decision\.motivo/);
  assert.match(fuente, /reasignadoDeUserId: decision\.deQuien/);
  assert.equal(fuente.match(/avisarChatQuitado\(/g)?.length, 2);
});
