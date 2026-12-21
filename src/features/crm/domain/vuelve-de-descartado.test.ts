import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DIAS_SIN_LA_QUE_LA_DESCARTO,
  decidirVueltaDeDescartado,
  quienesNoReciben,
  type ContactoQueEscribe,
} from "./vuelve-de-descartado";

const descartada: ContactoQueEscribe = {
  etapa: "PERDIDO",
  motivoDelDescarte: "solo_curioseando",
  bloqueado: false,
  fueraDelCrm: false,
  etapaAntesDelDescarte: "PROPUESTA",
  horasDesdeElDescarte: 34 * 24,
  vieneDeAnuncio: true,
};

test("el caso del 20-dic: descartada en noviembre por curiosear, escribe por un anuncio → Frío con nota", () => {
  const vuelta = decidirVueltaDeDescartado(descartada);
  assert.equal(vuelta?.destino, "CALIFICADO");
  assert.equal(
    vuelta?.nota,
    "Volvió a escribir después de descartada (motivo: Solo curioseando). Pasa a Frío y se reparte de nuevo.",
  );
});

test("solo sale de Descartado: Ganado, Tibio y las demás no se tocan", () => {
  for (const etapa of ["GANADO", "NUEVO", "CALIFICADO", "PROPUESTA", "NEGOCIACION"]) {
    assert.equal(decidirVueltaDeDescartado({ ...descartada, etapa }), null, etapa);
  }
});

test("bloqueadas y fuera del CRM se quedan como están", () => {
  assert.equal(decidirVueltaDeDescartado({ ...descartada, bloqueado: true }), null);
  assert.equal(decidirVueltaDeDescartado({ ...descartada, fueraDelCrm: true }), null);
});

test("lo que escribe en las primeras 12 horas es la despedida, salvo que entre por un anuncio", () => {
  const despedida = { ...descartada, horasDesdeElDescarte: 0.2, vieneDeAnuncio: false };
  assert.equal(decidirVueltaDeDescartado(despedida), null);
  assert.equal(decidirVueltaDeDescartado({ ...despedida, horasDesdeElDescarte: 13 })?.destino, "CALIFICADO");
  assert.equal(decidirVueltaDeDescartado({ ...despedida, vieneDeAnuncio: true })?.destino, "CALIFICADO");
  // Un descarte viejo sin historial cuenta como de hace mucho.
  assert.equal(decidirVueltaDeDescartado({ ...despedida, horasDesdeElDescarte: null })?.destino, "CALIFICADO");
});

test("los descartados solos por 'Sin respuesta' vuelven a la etapa en que estaban", () => {
  const sinRespuesta = { ...descartada, motivoDelDescarte: "sin_respuesta", etapaAntesDelDescarte: "PROPUESTA" };
  const vuelta = decidirVueltaDeDescartado(sinRespuesta);
  assert.equal(vuelta?.destino, "PROPUESTA");
  assert.match(vuelta?.nota ?? "", /motivo: Sin respuesta\)\. Pasa a Tibio/);
  // Si no se sabe de dónde venía (o venía de Ganado), va a Frío.
  assert.equal(decidirVueltaDeDescartado({ ...sinRespuesta, etapaAntesDelDescarte: null })?.destino, "CALIFICADO");
  assert.equal(decidirVueltaDeDescartado({ ...sinRespuesta, etapaAntesDelDescarte: "GANADO" })?.destino, "CALIFICADO");
});

test("sin motivo guardado, la nota no lo inventa", () => {
  const vuelta = decidirVueltaDeDescartado({ ...descartada, motivoDelDescarte: null });
  assert.equal(vuelta?.nota, "Volvió a escribir después de descartada. Pasa a Frío y se reparte de nuevo.");
});

test("el reparto se salta a la que la descartó mientras haya otra", () => {
  const ahora = new Date("2026-12-20T23:30:00Z");
  const metadata = { volvioDeDescartado: { el: "2026-12-20T23:30:00Z", noAsignarA: ["maria"] } };
  assert.deepEqual([...quienesNoReciben({ metadata, disponibles: ["maria", "ingrid"], ahora })], ["maria"]);
  // Si solo está ella, se le da a ella: mejor ella que nadie.
  assert.equal(quienesNoReciben({ metadata, disponibles: ["maria"], ahora }).size, 0);
  // Pasados los días, la rueda vuelve a ser la de siempre.
  const despues = new Date(ahora.getTime() + (DIAS_SIN_LA_QUE_LA_DESCARTO + 1) * 86_400_000);
  assert.equal(quienesNoReciben({ metadata, disponibles: ["maria", "ingrid"], ahora: despues }).size, 0);
  // Sin marca o con marca rota, nada cambia.
  assert.equal(quienesNoReciben({ metadata: {}, disponibles: ["maria"], ahora }).size, 0);
  assert.equal(quienesNoReciben({ metadata: { volvioDeDescartado: "x" }, disponibles: ["maria"], ahora }).size, 0);
  assert.equal(quienesNoReciben({ metadata: null, disponibles: ["maria"], ahora }).size, 0);
});
