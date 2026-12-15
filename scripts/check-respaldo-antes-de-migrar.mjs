// Pruebas de docker/entrypoint.sh + `respaldo.sh antes-de-migrar`: con migraciones pendientes se
// respalda antes de migrar; si el respaldo falla no se migra; sin pendientes no se respalda.
// Sin base y sin internet: npx, npm, pg_dump, pg_restore y rclone son de mentira y anotan cada llamada.
// Correr: npm run test:respaldo-antes-de-migrar
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const RAIZ = process.cwd();
const ENTRYPOINT = path.join(RAIZ, "docker", "entrypoint.sh");
const RESPALDO = path.join(RAIZ, "docker", "respaldo", "respaldo.sh");
const aPosix = (p) => p.replace(/\\/g, "/");

function buscarSh() {
  const candidatos = ["sh"];
  if (process.platform === "win32") {
    candidatos.push("C:\\Program Files\\Git\\usr\\bin\\sh.exe", "C:\\Program Files\\Git\\bin\\sh.exe");
  }
  for (const c of candidatos) {
    const r = spawnSync(c, ["-c", "exit 0"], { encoding: "utf8" });
    if (!r.error && r.status === 0) return c;
  }
  console.error("No se encontro `sh`. En Windows instale Git for Windows o agregue sh al PATH.");
  process.exit(1);
}
const SH = buscarSh();

const anotar = `{ printf '%s' "$(basename "$0")"; for a in "$@"; do printf '\\t%s' "$a"; done; printf '\\n'; } >>"$REGISTRO"`;
const FALSOS = {
  npx: `#!/bin/sh
${anotar}
if [ "$2" = "migrate" ] && [ "$3" = "status" ]; then
  if [ -n "\${HAY_PENDIENTES:-}" ]; then
    echo "Following migration have not yet been applied:"
    echo "20261214000000_algo"
    exit 1
  fi
  echo "Database schema is up to date!"
fi
exit 0
`,
  npm: `#!/bin/sh
${anotar}
exit 0
`,
  pg_dump: `#!/bin/sh
${anotar}
if [ -n "\${FALLA_PG_DUMP:-}" ]; then echo "pg_dump: error de mentira" >&2; exit 1; fi
archivo=""
for a in "$@"; do case "$a" in --file=*) archivo="\${a#--file=}" ;; --dbname=*) printf 'CONEXION\\t%s\\n' "\${a#--dbname=}" >>"$REGISTRO" ;; esac; done
printf 'PGDMP copia de mentira' >"$archivo"
`,
  pg_restore: `#!/bin/sh
${anotar}
if [ -n "\${FALLA_PG_RESTORE:-}" ]; then echo "pg_restore: archivo danado" >&2; exit 1; fi
echo "; lista de mentira"
`,
  rclone: `#!/bin/sh
${anotar}
case "$1" in
  listremotes) if [ -n "\${CON_DRIVE:-}" ]; then echo "drive:"; fi ;;
  copyto) if [ -n "\${FALLA_RCLONE_COPYTO:-}" ]; then echo "rclone: sin red" >&2; exit 1; fi ;;
esac
exit 0
`,
};

const temporales = [];
process.on("exit", () => {
  for (const d of temporales) fs.rmSync(d, { recursive: true, force: true });
});

function nuevoCaso() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "antes-migrar-"));
  temporales.push(raiz);
  const bin = path.join(raiz, "bin");
  const dir = path.join(raiz, "respaldos");
  fs.mkdirSync(bin);
  fs.mkdirSync(dir);
  for (const [nombre, contenido] of Object.entries(FALSOS)) {
    const p = path.join(bin, nombre);
    fs.writeFileSync(p, contenido.replace(/\r\n/g, "\n"));
    fs.chmodSync(p, 0o755);
  }
  const registro = path.join(raiz, "registro.txt");
  fs.writeFileSync(registro, "");
  return { raiz, bin, dir, registro };
}

function correr(caso, extra = {}) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^path$/i.test(k)) continue;
    if (/^(RESPALDO_|RCLONE_|PG|FALLA_|HAY_PENDIENTES|CON_DRIVE|REGISTRO|DATABASE_URL)/.test(k)) continue;
    base[k] = v;
  }
  const pathReal = process.env.PATH ?? process.env.Path ?? "";
  const env = {
    ...base,
    PATH: `${aPosix(caso.bin)}${path.delimiter}${pathReal}`,
    REGISTRO: aPosix(caso.registro),
    RESPALDO_DIR: aPosix(caso.dir),
    RESPALDO_SCRIPT: aPosix(RESPALDO),
    RESPALDO_AHORA: String(Math.floor(Date.parse("2026-12-14T15:07:00Z") / 1000)),
    DATABASE_URL: "postgresql://app:***@base.invalid:5432/aizencrm",
    ...extra,
  };
  const r = spawnSync(SH, [aPosix(ENTRYPOINT)], { env, encoding: "utf8" });
  if (r.error) throw r.error;
  return { status: r.status, salida: `${r.stdout}${r.stderr}` };
}

const llamadas = (caso) =>
  fs
    .readFileSync(caso.registro, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"));
const orden = (caso) => llamadas(caso).map((l) => l.join(" ")).filter((l) => !/^(CONEXION|PGOPTIONS)/.test(l));
const dumps = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith(".dump"));

let casos = 0;
const prueba = (nombre, fn) => {
  fn();
  casos += 1;
  console.log(`ok - ${nombre}`);
};

prueba("con migraciones pendientes respalda ANTES de migrar y luego arranca", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1" });
  assert.equal(r.status, 0, r.salida);
  const o = orden(c);
  const iDump = o.findIndex((l) => l.startsWith("pg_dump"));
  const iDeploy = o.findIndex((l) => l.startsWith("npx prisma migrate deploy"));
  assert.ok(iDump >= 0 && iDeploy > iDump, o.join("\n"));
  assert.ok(o.findIndex((l) => l.startsWith("pg_restore")) > iDump, "revisa la copia");
  assert.ok(o.some((l) => l.startsWith("npm run start")), "arranca");
  assert.deepEqual(dumps(c.dir), ["antes-de-migrar-2026-12-14-1007.dump"]);
  const conexion = llamadas(c).find((l) => l[0] === "CONEXION");
  assert.ok(conexion?.[1].includes("base.invalid"), "usa DATABASE_URL");
  const opciones = llamadas(c).find((l) => l[0] === "pg_dump");
  assert.ok(opciones.includes("--format=custom"));
});

prueba("RESPALDO_DATABASE_URL gana sobre DATABASE_URL", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", RESPALDO_DATABASE_URL: "postgresql://lector:***@solo-lectura.invalid/aizencrm" });
  assert.equal(r.status, 0, r.salida);
  assert.ok(llamadas(c).find((l) => l[0] === "CONEXION")[1].includes("solo-lectura.invalid"));
});

prueba("si el respaldo falla (pg_dump) NO migra y el arranque termina con error", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", FALLA_PG_DUMP: "1" });
  assert.notEqual(r.status, 0);
  const o = orden(c);
  assert.ok(!o.some((l) => l.startsWith("npx prisma migrate deploy")), o.join("\n"));
  assert.ok(!o.some((l) => l.startsWith("npm run start")));
  assert.deepEqual(dumps(c.dir), []);
});

prueba("si la copia no se puede abrir (pg_restore --list) NO migra y no deja la copia", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", FALLA_PG_RESTORE: "1" });
  assert.notEqual(r.status, 0);
  assert.ok(!orden(c).some((l) => l.startsWith("npx prisma migrate deploy")));
  assert.deepEqual(dumps(c.dir), []);
});

prueba("sin base configurada NO migra", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", DATABASE_URL: "" });
  assert.notEqual(r.status, 0);
  assert.ok(!orden(c).some((l) => l.startsWith("npx prisma migrate deploy")));
});

prueba("con Drive configurado tambien sube la copia con el mismo nombre", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", CON_DRIVE: "1" });
  assert.equal(r.status, 0, r.salida);
  const subida = llamadas(c).find((l) => l[0] === "rclone" && l[1] === "copyto");
  assert.ok(subida, "sube a Drive");
  assert.ok(subida[3].endsWith("/antes-de-migrar-2026-12-14-1007.dump"), subida[3]);
});

prueba("si Drive esta configurado y la subida falla NO migra", () => {
  const c = nuevoCaso();
  const r = correr(c, { HAY_PENDIENTES: "1", CON_DRIVE: "1", FALLA_RCLONE_COPYTO: "1" });
  assert.notEqual(r.status, 0);
  assert.ok(!orden(c).some((l) => l.startsWith("npx prisma migrate deploy")));
});

prueba("sin pendientes no respalda: migra (deploy) y arranca como hoy", () => {
  const c = nuevoCaso();
  const r = correr(c);
  assert.equal(r.status, 0, r.salida);
  const o = orden(c);
  assert.ok(!o.some((l) => /^(pg_dump|pg_restore|rclone)/.test(l)), o.join("\n"));
  assert.ok(o.some((l) => l.startsWith("npx prisma migrate deploy")));
  assert.ok(o.some((l) => l.startsWith("npm run start")));
  assert.deepEqual(dumps(c.dir), []);
});

prueba("el entrypoint deja el marcador respaldo-antes-de-migrar y el respaldo solo lee", () => {
  assert.ok(fs.readFileSync(ENTRYPOINT, "utf8").includes("respaldo-antes-de-migrar"));
  const sh = fs.readFileSync(RESPALDO, "utf8");
  const bloque = sh.slice(sh.indexOf("antes_de_migrar() {"), sh.indexOf("# Respalda si son las"));
  assert.ok(bloque.includes("default_transaction_read_only=on"));
  assert.ok(!/rclone (deletefile|delete|purge)/.test(bloque), "no borra nada en Drive");
});

console.log(`\n${casos} pruebas ok`);
