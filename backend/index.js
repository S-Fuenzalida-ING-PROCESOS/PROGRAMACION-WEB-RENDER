import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import { runMigrations } from "./src/db/migrate.js";
import { inicializarPeriodos } from "./src/services/periodos.service.js";

const PORT = process.env.PORT || 3000;

try {
  await runMigrations();
} catch (err) {
  console.error("❌ Error aplicando migraciones. El servidor no arrancará.");
  console.error(err);
  process.exit(1);
}

// Registra el período actual y los de MAESTROS_POR_PERIODO en la tabla periodos
try {
  await inicializarPeriodos();
} catch (err) {
  console.error("⚠️ No se pudieron registrar los períodos:", err.message);
}

app.listen(PORT, () => {
  console.log(`Servidor escuchando en ${PORT}`);
});
