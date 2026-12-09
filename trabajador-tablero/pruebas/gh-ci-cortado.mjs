// Un `gh` FALSO para probar el CI que se corta (probar-ci-cortado.mjs). Sigue un guion en el archivo CI_CORTADO_GUION:
//   { "watch": [codigo, ...], "view": [ {status,conclusion,jobs} | "error" | "basura", ... ], "buscar": "4242" }
// Cada llamada a `run watch` / `run view` consume el siguiente elemento de su lista (el último se repite). Anota las llamadas
// en CI_CORTADO_LOG. "run list" contesta la corrida. No habla con GitHub.
import fs from "node:fs";

const args = process.argv.slice(2);
const guion = JSON.parse(fs.readFileSync(process.env.CI_CORTADO_GUION, "utf8"));
fs.appendFileSync(process.env.CI_CORTADO_LOG, `${args.join(" ")}\n`);
const siguiente = (clave) => {
  const lista = guion[clave] ?? [];
  const n = guion[`_${clave}`] ?? 0;
  guion[`_${clave}`] = n + 1;
  fs.writeFileSync(process.env.CI_CORTADO_GUION, JSON.stringify(guion));
  return lista[Math.min(n, lista.length - 1)];
};
const [grupo, accion] = args;
if (grupo === "run" && accion === "list") console.log(guion.buscar ?? "4242");
else if (grupo === "run" && accion === "watch") {
  const codigo = siguiente("watch");
  console.log(codigo === 0 ? "corrida terminada" : "error de red al seguir la corrida");
  process.exit(codigo);
} else if (grupo === "run" && accion === "view") {
  const respuesta = siguiente("view");
  if (respuesta === "error") {
    console.error("HTTP 502: Bad Gateway");
    process.exit(1);
  }
  console.log(respuesta === "basura" ? "<html>no es json" : JSON.stringify(respuesta));
} else process.exit(2);
