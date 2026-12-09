// Un `ssh` FALSO para las pruebas (config ssh.comando): no se conecta a nada. Hace de servidor con dos
// bases ("postgres" y "magilus"; solo "magilus" tiene la tabla guía) y anota cada llamada (destino,
// comando remoto y lo que llegó por stdin) en SSH_FALSO_LOG. Un ensayo con FALLA_PROD falla como psql.
import fs from "node:fs";

const [destino, remoto] = process.argv.slice(2);
let entrada = "";
for await (const pedazo of process.stdin) entrada += pedazo;
if (process.env.SSH_FALSO_LOG) fs.appendFileSync(process.env.SSH_FALSO_LOG, `${JSON.stringify({ destino, remoto, entrada })}\n`);

// 10-dic-2026 (prueba de arranque antes de subir): el servidor de la prueba. El escenario sale de SSH_FALSO_ARRANQUE:
// `arranca` (por defecto: /api/version responde 200 con el commit) o `muere` (el contenedor cae con «Error: Missing env X») o `log-vacio` (cae y el log sale vacío).
// Cada comando ya queda anotado arriba en SSH_FALSO_LOG, así las pruebas comprueban qué se corrió (build, run, rm…).
// 10-dic-2026: el log del arranque se lee con `docker logs --since <ISO> --tail 400 <comando>`: el escenario sale del resto.
const logsRemoto = remoto.replace(/^docker logs --since \S+ --tail 400 /, "");
const escenario = process.env.SSH_FALSO_ARRANQUE === "muere" ? "muere" : process.env.SSH_FALSO_ARRANQUE === "log-vacio" ? "log-vacio" : "arranca";
const corrida = remoto.includes("prueba-arranque-") || remoto.startsWith("docker network") || remoto.startsWith("docker inspect") || remoto.startsWith("nice");
if (corrida && remoto.startsWith("docker network create")) {
  console.log("red-de-prueba");
} else if (corrida && /^docker run -d --name prueba-arranque-\w+-db /.test(remoto)) {
  console.log("0123456789abcdef-base");
} else if (corrida && /^(nice [^|]*)?docker build/.test(remoto)) {
  console.log("Step 1/9 : FROM node:22-alpine\nSuccessfully built abc123\nSuccessfully tagged prueba-arranque");
} else if (remoto.startsWith("docker inspect -f '{{json .Config.Env}}'")) {
  // Las variables del contenedor de producción (falsas, con un valor con espacios y comillas para probar el --env-file).
  console.log(JSON.stringify(["PATH=/usr/local/bin", "DATABASE_URL=postgresql://prod:secreto@prod-db:5432/crm", "AUTH_SECRET=clave-falsa", "SALUDO=hola mundo \"x\"", "NODE_ENV=production"]));
} else if (corrida && /^docker run -d --name prueba-arranque-\w+ /.test(remoto)) {
  console.log("contenedor-de-prueba");
} else if (corrida && remoto.startsWith("curl ")) {
  const version = remoto.match(/prueba-arranque-(\w+)/)?.[1] ?? "";
  if (escenario === "arranca") console.log(`{"version":"${version}"}\n200`);
  else {
    console.log("\n000");
    process.exit(7);
  }
} else if (corrida && remoto.startsWith("docker logs")) {
  if (escenario === "arranca") console.log("2026-12-10T10:00:00Z ▲ Next.js listo en 1.2s\n2026-12-10T10:00:01Z GET /api/version 200");
  else if (process.env.SSH_FALSO_ARRANQUE_LOG_MIGRACION === "1") console.log("2026-12-10T10:00:00Z Error: P3009 migrate found failed migrations in the target database\n2026-12-10T10:00:01Z docker/entrypoint.sh: npx prisma migrate deploy exited with code 1");
  else if (escenario === "log-vacio") process.exit(0); // 10-dic-2026: el comando de logs sale bien pero sin escribir ni una línea.
  else console.log("2026-12-10T10:00:00Z Prisma: conectado a la base\n2026-12-10T10:00:01Z Error: Missing env AUTH_SECRET_NUEVA\n2026-12-10T10:00:01Z docker/entrypoint.sh: node server.js exited with code 1");
} else if (corrida && remoto.startsWith("docker rm")) {
  console.log("prueba-arranque borrado");
} else if (remoto.startsWith("tail -n") && process.env.SSH_FALSO_ACTUALIZAR_FALLA === "1") {
  // 29-nov-2026: no se puede leer el log de actualizar.sh (la lectura que hace el Coordinador antes de deshacer).
  console.error("ssh: connect to host servidor-falso port 22: Connection refused");
  process.exit(255);
} else if (remoto.startsWith("tail -n") && process.env.SSH_FALSO_ACTUALIZAR_LOG) {
  // 29-nov-2026: el log de actualizar.sh que imprime el servidor (el texto de la variable).
  console.log(process.env.SSH_FALSO_ACTUALIZAR_LOG);
} else if (logsRemoto.startsWith("logs-falso") && process.env.SSH_FALSO_ARRANQUE_FALLA === "1") {
  // 29-nov-2026: no se puede leer el arranque del contenedor (el comando de logs falla desde la 1.ª lectura).
  console.error("Error response from daemon: No such container: crm-app");
  process.exit(1);
} else if (logsRemoto.startsWith("logs-falso") && process.env.SSH_FALSO_LOGS_ARRANQUE === "typeerror") {
  // 24-nov-2026 (parte 3): un error del programa al arrancar la versión nueva.
  console.log("2026-11-24T10:00:00Z TypeError: Cannot read properties of undefined (reading 'compra')\n2026-11-24T10:00:01Z    at editarCompra (src/compras.ts:12:3)");
} else if (logsRemoto.startsWith("logs-falso") && process.env.SSH_FALSO_LOGS_ARRANQUE === "503") {
  // 24-nov-2026 (parte 3): una falla pasajera (el servidor ocupado), sin error del programa.
  console.log("2026-11-24T10:00:00Z GET /api/version HTTP 503 Service Unavailable\n2026-11-24T10:00:05Z upstream ocupado, se reintenta");
} else if (logsRemoto.startsWith("logs-falso") && process.env.SSH_FALSO_LOGS_ARRANQUE === "1") {
  // 23-nov-2026: los logs de un arranque que falló por la migración (P3009) y el entrypoint que sale con error.
  console.log("2026-11-23T10:00:00Z Error: P3009 migrate found failed migrations in the target database\n2026-11-23T10:00:01Z docker/entrypoint.sh: npx prisma migrate deploy exited with code 1");
} else if (logsRemoto.startsWith("logs-falso")) {
  // La vigilancia de 30 min: la 1ª lectura (antes de subir) trae un error viejo conocido; las siguientes, lo mismo y,
  // con SSH_FALSO_ERRORES=1, tres errores NUEVOS. SSH_FALSO_LOGS_FALLA=1: no se puede leer.
  const archivoConteo = `${process.env.SSH_FALSO_LOG ?? "ssh-falso"}.conteo-logs`;
  const llamada = fs.existsSync(archivoConteo) ? Number(fs.readFileSync(archivoConteo, "utf8")) : 0;
  fs.writeFileSync(archivoConteo, String(llamada + 1));
  if (process.env.SSH_FALSO_LOGS_FALLA === "1" && llamada > 0) {
    console.error("ssh: connect to host servidor-falso port 22: Connection refused");
    process.exit(255);
  }
  console.log("2026-10-26T10:00:00Z INFO servidor listo\n2026-10-26T10:00:01Z ERROR error viejo conocido en 12 ms");
  // Envíos de mensajes: unos pocos parejos (6 en 3 min = 2 por minuto). SSH_FALSO_ENVIOS=1: la 1ª lectura trae pocos y las
  // siguientes muchos más (60 en 3 min). SSH_FALSO_ENVIOS_FALLIDOS=1: las siguientes traen envíos con error.
  const muchos = process.env.SSH_FALSO_ENVIOS === "1" && llamada > 0;
  for (let i = 0; i < (muchos ? 60 : 6); i += 1) console.log(`2026-10-26T10:00:${String(i % 60).padStart(2, "0")}Z INFO sendMessage ok a cliente ${i}`);
  if (process.env.SSH_FALSO_ENVIOS_FALLIDOS === "1" && llamada > 0) {
    for (let i = 0; i < 3; i += 1) console.log(`2026-10-26T10:06:0${i}Z ERROR sendMessage falló con status 500`);
  }
  if (process.env.SSH_FALSO_ERRORES === "1" && llamada > 0) {
    console.log("2026-10-26T10:05:00Z ERROR TypeError: no se pudo leer saludo\n2026-10-26T10:05:01Z ERROR Unhandled rejection en el bot\n2026-10-26T10:05:02Z ERROR fallo al guardar el libro");
  }
} else if (remoto.startsWith("estado-falso")) {
  console.log("true 0");
} else if (entrada.includes("FROM pg_database")) {
  console.log("postgres\nmagilus");
} else if (entrada.includes("to_regclass")) {
  console.log(remoto.includes("-d magilus") ? "t" : "f");
} else if (entrada.includes("FALLA_PROD")) {
  console.error('psql:<stdin>:4: ERROR:  relation "FALLA_PROD" does not exist');
  process.exit(3);
}
