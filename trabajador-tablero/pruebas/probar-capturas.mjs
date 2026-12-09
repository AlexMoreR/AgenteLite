// Prueba de capturas.mjs (funciones puras): líneas CAPTURA, qué falta, "no aplica" y enlaces fijos de GitHub.
import assert from "node:assert/strict";
import { capturasDelCommit, dicenNoAplica, faltantesDeCapturas, urlDeGitHub, enlacesDeCapturas, revisarCapturas } from "../lib/capturas.mjs";

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const CEL = "docs/capturas/ab12/x-celular.png";
const COM = "docs/capturas/ab12/x-computador.png";
const DOS = `resultado: build=OK\n\nCAPTURA: celular ${CEL}\nCAPTURA: computador ${COM}`;
const siempre = () => true;

prueba("capturasDelCommit lee las dos líneas", () => {
  assert.deepEqual(capturasDelCommit(DOS), [
    { tipo: "celular", ruta: CEL },
    { tipo: "computador", ruta: COM },
  ]);
});

prueba("capturasDelCommit acepta mayúsculas, espacios de más, viñetas y CRLF, y no repite", () => {
  const texto = `  captura :  CELULAR   ${CEL}  \r\n- Captura: Computador ${COM}\r\nCAPTURA: celular ${CEL}`;
  assert.deepEqual(capturasDelCommit(texto), [
    { tipo: "celular", ruta: CEL },
    { tipo: "computador", ruta: COM },
  ]);
});

prueba("capturasDelCommit rechaza rutas malas", () => {
  for (const ruta of ["docs/capturas/../secreto.png", "/docs/capturas/a.png", "otra/a.png", "docs/capturas/a.jpg", "docs\\capturas\\a.png", "docs/capturas/a/../../b.png"]) {
    assert.deepEqual(capturasDelCommit(`CAPTURA: celular ${ruta}`), [], ruta);
  }
  assert.deepEqual(capturasDelCommit("CAPTURA: tablet docs/capturas/a.png"), []);
  assert.deepEqual(capturasDelCommit(""), []);
  assert.deepEqual(capturasDelCommit(undefined), []);
});

prueba("dicenNoAplica con y sin tilde ni mayúsculas", () => {
  assert.equal(dicenNoAplica("experiencia: no aplica"), true);
  assert.equal(dicenNoAplica("diseno: NO APLICA"), true);
  assert.equal(dicenNoAplica("Diseño: no aplica"), true);
  assert.equal(dicenNoAplica("x\n - Experiencia :  No  aplica — solo texto"), true);
  assert.equal(dicenNoAplica("diseño: aprobado"), false);
  assert.equal(dicenNoAplica("seguridad: no aplica"), false);
  assert.equal(dicenNoAplica(""), false);
});

prueba("faltantesDeCapturas sin nada pide las dos", () => {
  assert.deepEqual(faltantesDeCapturas({ capturas: [], existeEnLaRama: siempre }), ["falta la captura en celular (375 px)", "falta la captura en computador"]);
});

prueba("faltantesDeCapturas con las dos y archivos presentes no falta nada", () => {
  assert.deepEqual(faltantesDeCapturas({ capturas: capturasDelCommit(DOS), existeEnLaRama: siempre }), []);
});

prueba("faltantesDeCapturas: la ruta está en el commit pero no en la rama", () => {
  const falta = faltantesDeCapturas({ capturas: capturasDelCommit(DOS), existeEnLaRama: (ruta) => ruta !== COM });
  assert.deepEqual(falta, [`la captura ${COM} no está en la rama`]);
});

prueba("faltantesDeCapturas: solo celular pide computador", () => {
  const falta = faltantesDeCapturas({ capturas: [{ tipo: "celular", ruta: CEL }], existeEnLaRama: siempre });
  assert.deepEqual(falta, ["falta la captura en computador"]);
});

prueba("urlDeGitHub con ssh y https", () => {
  const esperado = "https://github.com/dueno/repo";
  assert.equal(urlDeGitHub("git@github.com:dueno/repo.git"), esperado);
  assert.equal(urlDeGitHub("https://github.com/dueno/repo"), esperado);
  assert.equal(urlDeGitHub("https://github.com/dueno/repo.git"), esperado);
  assert.equal(urlDeGitHub("git@gitlab.com:dueno/repo.git"), null);
  assert.equal(urlDeGitHub("https://gitlab.com/dueno/repo"), null);
  assert.equal(urlDeGitHub(""), null);
});

prueba("enlacesDeCapturas fija el enlace al commit", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const capturas = capturasDelCommit(DOS);
  assert.deepEqual(enlacesDeCapturas({ base: "git@github.com:dueno/repo.git", sha, capturas }), [
    `celular: https://github.com/dueno/repo/blob/${sha}/${CEL}`,
    `computador: https://github.com/dueno/repo/blob/${sha}/${COM}`,
  ]);
  assert.equal(enlacesDeCapturas({ base: "https://github.com/dueno/repo", sha, capturas })[0], `celular: https://github.com/dueno/repo/blob/${sha}/${CEL}`);
  assert.deepEqual(enlacesDeCapturas({ base: "https://gitlab.com/dueno/repo", sha, capturas }), []);
  assert.deepEqual(enlacesDeCapturas({ base: "https://github.com/dueno/repo", sha: "main", capturas }), []);
});

prueba("revisarCapturas: con .tsx y sin líneas CAPTURA falta celular y computador", () => {
  const r = revisarCapturas({ archivos: ["src/app/x/page.tsx"], texto: "resultado: build=OK", existeEnLaRama: siempre });
  assert.equal(r.aplica, true);
  assert.deepEqual(r.capturas, []);
  assert.ok(r.falta.includes("falta la captura en celular (375 px)"));
  assert.ok(r.falta.includes("falta la captura en computador"));
});

prueba("revisarCapturas: con las 2 líneas y archivos presentes no falta nada", () => {
  const r = revisarCapturas({ archivos: ["src/app/x/page.tsx"], texto: DOS, existeEnLaRama: siempre });
  assert.equal(r.aplica, true);
  assert.equal(r.capturas.length, 2);
  assert.deepEqual(r.falta, []);
});

prueba("revisarCapturas: ruta en el commit pero no en la rama", () => {
  const r = revisarCapturas({ archivos: ["a.css"], texto: DOS, existeEnLaRama: (ruta) => ruta === CEL });
  assert.deepEqual(r.falta, [`la captura ${COM} no está en la rama`]);
});

prueba("revisarCapturas: 'Diseño: no aplica' y 'diseno: NO APLICA' con pantallas", () => {
  for (const linea of ["Diseño: no aplica", "diseno: NO APLICA", "experiencia: no aplica"]) {
    const r = revisarCapturas({ archivos: ["src/x.tsx"], texto: `${DOS}\n${linea}`, existeEnLaRama: siempre });
    assert.deepEqual(r.falta, ["experiencia/diseño dijo no aplica"], linea);
  }
});

prueba("revisarCapturas: solo .ts no aplica", () => {
  assert.deepEqual(revisarCapturas({ archivos: ["src/lib/x.ts"], texto: "", existeEnLaRama: siempre }), { aplica: false, falta: [] });
  assert.deepEqual(revisarCapturas({ archivos: ["src/lib/x.ts"], texto: "diseno: no aplica", existeEnLaRama: siempre }), { aplica: false, falta: [] });
  assert.deepEqual(revisarCapturas({ archivos: [], texto: "", existeEnLaRama: siempre }), { aplica: false, falta: [] });
});

console.log(`${pruebas} pruebas ok`);
