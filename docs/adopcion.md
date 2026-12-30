# Adopción de Orbit (repo `NewlinkG/TeamsBot`)

Fecha: 2026-11-19 · Base: commit `a6c651eb` (último cambio funcional: mayo–junio 2025)

## 1. Qué es

Bot de Teams ("OrbIT") para soporte de TI interno de Newlink. Responde preguntas con RAG sobre
Notion (Pinecone + Azure OpenAI), crea y consulta tickets en Zammad, notifica cambios de tickets
por Teams y ofrece una pestaña de Teams con "Mis tickets". Corre como Azure Function App
`newlinker-fn`.

## 2. Etapa real

**En producción y abandonado, pero en uso.** `GET /api/keepalive` responde 200 (verificado
2026-11-12); 179 mensajes al bot y 877 eventos de tickets en los últimos 90 días.
365 commits: 339 en mayo 2025, 10 en junio, y desde entonces solo actualizaciones de
dependencias (sep–oct 2025). Sin tests (los de `teams-tab` son los de plantilla de CRA).

## 3. Mapa

| Ruta | Qué hace |
|---|---|
| `api-messages/` | Endpoint del bot (`POST /api/messages`), `BotFrameworkAdapter` + `MemoryStorage` |
| `bot.js` | Orquestación: clasifica intención, flujo de creación de ticket, Q&A con RAG |
| `openaiClient.js` | Prompts de sistema, clasificador de intención, llamadas chat (Azure OpenAI) |
| `retrievalClient.js` | Embedding de la pregunta + query a Pinecone (namespace `notion`) |
| `prompts.js`, `cardTemplates.js` | Textos i18n (es/en/pt) y Adaptive Cards |
| `ticketClient.js` | Cliente Zammad (token de admin + header `From` para actuar como el usuario) |
| `teamsIdStore.js` | Referencias de conversación por email en un blob (`persistent/teamsUsers.json`) |
| `api-zammad-wh/` | Webhook de Zammad (HMAC sha1) → notificaciones proactivas a agente y cliente |
| `api-tickets/` | API REST de tickets usada por la pestaña — **anónima** |
| `api-tabs/` + `tabs-portal/` | Sirve el build estático de la pestaña (commiteado) |
| `teams-tab/` | Fuente React (CRA, `react-scripts` 5) de la pestaña |
| `ingest-notion/` | Timer cada 4 h: recorre todo Notion visible, OCR (Computer Vision Read / Document Intelligence), embeddings → Pinecone, crudos en Blob |
| `api-keepalive/`, `warmup-ping/` | Anti cold-start |
| `.github/workflows/` | Deploy a Production en cada push a `main`; refresco de lockfiles |

## 4. Lo vivo y lo muerto

- Nada se tocó en lógica en los últimos 12 meses.
- Botón **"✋ Claim"** en las notificaciones a agentes (`api-zammad-wh/index.js:91`): la acción
  `claimTicket` no tiene handler en `bot.js` → botón muerto en producción.
- `tabs-portal/` es un build commiteado; no hay paso que lo regenere desde `teams-tab/`.

## 5. Lo que da miedo (ordenado por qué pasa si falla)

1. **`/api/tickets` es anónimo y confía en el email recibido.** Cualquiera con la URL puede
   listar, comentar y cerrar tickets de cualquier persona. Verificado que responde sin auth
   (400 "Missing email"); no se probó con un email real. **Resuelto en código en
   `chore/fase-0`** (token SSO de Teams validado en el servidor). Entra y App Settings
   configurados el 2026-12-14; falta subir el manifiesto 1.5.1 y desplegar. Además, cerrar desde la
   pestaña llamaba a `/tickets/10<id>`, o sea a otro ticket; corregido.
2. **Orbit aplana los permisos de Notion.** Indexa todo lo que la integración puede leer y lo
   responde a cualquiera que hable con el bot. Lo restringido en Notion deja de serlo en Teams.
3. **Enlaces SAS de un año** a los archivos crudos de Notion (`ingest-notion/index.js:429`), que
   se pasan al modelo como `mediaUrl` y pueden terminar en el chat. Quien tenga el link lee el
   archivo sin pasar por Notion.
4. **Email adivinado desde el nombre** (`nombre.apellido@newlink-group.com`) cuando Teams no lo
   envía, en `bot.js` y en la pestaña (cambio de dominio del UPN). Tickets y comentarios pueden
   quedar a nombre de otra persona.
5. **Sin vuelta atrás.** Deploy directo a Production sin slot, y el workflow borra todas las
   ejecuciones anteriores con sus artefactos. Revertir = `git revert` + nuevo deploy.
6. **No arranca en local.** La configuración vive solo en las App Settings del Function App; no
   hay `local.settings.json.example`. `az` no está instalado en esta máquina.
7. **Bot Framework SDK sin soporte.** Microsoft dejó de atender tickets el 2025-12-31 y archivó
   los repos; el reemplazo es Microsoft 365 Agents SDK (o Teams SDK para bots solo de Teams).
   El registro `Newlinker` (Azure Bot, F0) es **MultiTenant** (verificado 2026-11-25): ya no se
   pueden crear bots así; el existente sigue funcionando, pero hay reportes de errores de
   autorización y no se podría recrear igual si se borra.
7b. **`gpt-4o-mini` 2024-07-18 está deprecado y se retira el 2027-04-14** (página de Microsoft
   actualizada 2026-11-24; no indica reemplazo). El deployment tiene auto-upgrade
   `OnceNewDefaultVersionAvailable`, así que podría cambiar de versión solo. Se llama con
   `api-version` `2025-01-01-preview` (preview). `text-embedding-ada-002` v2 se retira el
   2028-02-09; cambiar el modelo de embeddings obliga a reindexar todo Pinecone.
7c. **Errores 403 de Zammad al buscar usuarios** ("Failed to fetch user ID for …", 5 casos en
   30 días). Para esas personas, listar tickets o recibir notificaciones falla. Causa no
   investigada; probablemente permisos del token de Zammad.
8. **18 vulnerabilidades** en dependencias de producción (1 crítica `fast-xml-parser`, 10 altas:
   botbuilder, axios, openai, ws, jws, form-data, zod).
8b. **Un POST sin token a `/api/messages` mata el proceso Node** (`node exited with code 1`):
   `api-messages/index.js` no espera ni captura la promesa de `processActivity`, y el 401 queda
   como excepción no capturada. Verificado en local (2026-11-30); no se probó en producción
   porque la dejaría caída. Cualquiera puede reiniciar el worker de producción a voluntad, y
   con eso se pierden los borradores en memoria (punto 9). **Parchado en `chore/fase-0`**
   (`.catch` sobre `processActivity`; verificado en local: 401 y el worker sigue vivo),
   pendiente de desplegar.
9. **Estado en memoria** (`MemoryStorage`): borradores de ticket se pierden al reiniciar o
   escalar la función.
10. **Logs con datos personales**: prompts completos, tickets y usuarios con `console.log`.
11. **Computer Vision en tier gratuito (F0)**: 20 llamadas/min y 5.000/mes. Hoy la ingesta no
    falla, pero una carga grande de PDFs/imágenes en Notion la puede dejar a medias. Read 3.2
    probablemente se retira en septiembre de 2028 (no urgente).

### Infraestructura verificada (az CLI, 2026-11-25)

Suscripción `Azure Newlink - CSP`, resource group `TeamsBot` (eastus).

| Recurso | Dato |
|---|---|
| `newlinker-fn` | Windows, Consumption (Y1), Functions `~4`, Node `~22`, 32 bits, `WEBSITE_RUN_FROM_PACKAGE=1`, sin slots, HTTPS only, TLS 1.2 |
| `Newlinker` (Azure Bot) | F0, MultiTenant, endpoint `/api/messages` |
| `Newlinker` (Azure OpenAI) | `gpt-4o-mini` 2024-07-18 (GlobalStandard, 250K TPM), `text-embedding-ada-002` v2 |
| `TeamsVision`, `TeamsbotDI` | Computer Vision F0, Document Intelligence S0 |
| `teamsbot9d54` | Storage, sin acceso público a blobs |
| `TeamsBot` | Application Insights (retención observada: ~90 días) |

Las 38 App Settings (nombres) están en `local.settings.json.example` una vez hecha la Fase 0.

### Uso real (Application Insights, 2026-08-27 → 2026-11-25)

| Función | Invocaciones | Fallos |
|---|---|---|
| `api-messages` (mensajes al bot) | 179 (~2/día; 80 en sep, 46 oct, 49 nov) | 2 |
| `api-zammad-wh` (eventos de tickets) | 877 | 0 |
| `ingest-notion` | 540 (cada 4 h, sin saltos) | 0 |
| `api-tabs` / `api-tickets` (pestaña) | 32 / 10 | 0 |

Orbit se usa poco como asistente y bastante como canal de notificaciones de tickets. No se
pudo contar usuarios distintos: `user_Id` no viene poblado en la telemetría. Los logs de App
Insights contienen emails de usuarios (confirma el punto 10).

## 6. Plan

Las fases van por riesgo. Cada una deja producción funcionando; no se avanza a la siguiente
sin cerrar la anterior.

### Fase 0 — Ver y poder volver atrás (hecha 2026-11-30, rama `chore/fase-0`)

Hecho: `.gitignore`, `host.json` mínimo, `local.settings.json.example`, Orbit corriendo en
local con RAG verificado, workflow con `ref` para rollback y sin borrar ejecuciones, `npm ci`,
guía en `docs/desarrollo-local.md`. No hecho: slot de staging (decisión abierta) y probar el
rollback en producción (requiere un deploy).

Settings que existen en Azure pero el código no lee: `HELPDESK_API_APPID`, `HELPDESK_API_KEY`,
`NOTION_SITE_ROOT`, `TenantId`, `DEFAULT_SPANISH_VARIANT`, `PORT`. Candidatos a borrar
después de confirmar que nada externo los usa.

Plan original:

Objetivo: sacar la incertidumbre antes de tocar código.

- Crear `local.settings.json.example` con los 38 nombres de App Settings ya relevados.
- Agregar `.gitignore` (no existe).
- Habilitar un slot `staging` con swap, o como mínimo quitar el job `cleanup` del workflow
  para conservar artefactos de versiones anteriores.
- Smoke test manual documentado: saludo, pregunta a Notion, crear ticket, listar, comentar,
  cerrar, notificación del webhook.

Criterio de salida: Orbit levanta en local contra servicios reales y existe un camino de
rollback probado una vez.

### Fase 1 — Cerrar huecos de seguridad (3–5 días)

- **`/api/tickets` con SSO de Teams**: la pestaña pide token con `authentication.getAuthToken()`
  (requiere `webApplicationInfo` en el manifiesto y app registration con scope expuesto); la
  función valida el JWT de Entra y saca el email del token. Se elimina `email` de query y body.
  Corregir de paso el `'10' + id` al cerrar.
- **Identidad del usuario en el bot**: obtener email con `TeamsInfo.getMember` siempre; si no
  se puede, pedirle al usuario que reintente en lugar de adivinar.
- **Permisos de Notion**: decidir qué espacios son de todos y limitar la integración a esos
  (compartir solo esas páginas con la integración), o filtrar por raíz en `ingest-notion`.
  Purgar del índice lo que quede fuera.
- **SAS**: bajar a horas, generarlos al responder (no al indexar) y nunca para bloques de texto.
- **Logs**: quitar volcados de prompts, tickets y usuarios; dejar ids y tiempos.
- Webhook: comparar la firma con `crypto.timingSafeEqual`.
- `api-tabs`: path traversal descartado en local (5 variantes codificadas devuelven
  `index.html`); igual conviene validar que la ruta resuelta quede dentro de `tabs-portal`.

Criterio de salida: ningún endpoint anónimo devuelve ni modifica datos de usuario.

### Fase 2 — Plataforma al día (1–2 semanas)

- Decidir y registrar (ADR) el destino: **Microsoft 365 Agents SDK** vs **Teams SDK**. Orbit
  solo vive en Teams, lo que inclina hacia Teams SDK; Agents SDK si se quiere en Copilot u
  otros canales. Migrar `BotFrameworkAdapter` → `CloudAdapter` equivalente.
- Registro del bot: pasar de MultiTenant a single-tenant o managed identity (ya existe
  `newlinker-fn-id-b576`, una identidad administrada asignada por el usuario).
- Azure OpenAI: reemplazar `gpt-4o-mini` antes del 2027-04-14 (candidato: la familia vigente
  más barata; elegir con el set de preguntas de la Fase 3) y fijar el auto-upgrade en
  `NoAutoUpgrade` para que la versión cambie solo cuando lo decidamos. Pasar a una
  `api-version` GA.
- Investigar los 403 de Zammad en búsqueda de usuarios.
- Estado persistente (Blob o Cosmos) en lugar de `MemoryStorage`.
- Azure Functions modelo de programación v4 (`@azure/functions`, sin `function.json`) y Node LTS
  soportado por el Function App.
- Subir dependencias: `openai` 4 → actual, `@pinecone-database/pinecone` 6 → 9, `axios`,
  `@notionhq/client`; resolver las 18 vulnerabilidades.
- Pestaña: salir de CRA (`react-scripts` está deprecado) a Vite, y que el build se genere en CI
  en lugar de commitear `tabs-portal/`.
- Modelo de Azure OpenAI: pasar a una versión vigente con fecha de retiro conocida.

Criterio de salida: `npm audit` sin altas ni críticas, SDK con soporte, deploy reproducible.

### Fase 3 — Mejor respuesta desde Notion (1–2 semanas)

- **Chunking**: hoy cada bloque de Notion (un párrafo, un ítem de lista) es un vector suelto,
  sin título de sección. Medido 2026-11-30: los 5 fragmentos recuperados miden 108–185
  caracteres y sus scores van de 0,82 a 0,89 incluso para una pregunta sin respuesta en
  Notion, así que el umbral `score > 0.3` no filtra nada. Pasar a fragmentos de ~500–800 tokens por sección, con la ruta de
  encabezados y título de página dentro del texto embebido.
- Memoria de conversación en Q&A (últimos turnos) para permitir repreguntas.
- Una sola llamada al modelo por mensaje: clasificación de intención vía tool calling en lugar
  de un clasificador previo + respuesta.
- Respuestas con structured output (JSON schema) en el flujo de ticket, en lugar de
  `JSON.parse` sobre texto libre.
- Streaming real a Teams (el bot hoy acumula y envía todo al final).
- Citas en formato consistente y "no encontré esto en Notion" cuando el score no alcanza.
- Indexación incremental más barata: usar `last_edited_time` en la búsqueda para no recorrer
  todo el workspace cada 4 h.
- Set de 20–30 preguntas reales con respuesta esperada para medir antes y después.

### Fase 4 — Producto (según prioridad del equipo)

- Implementar o quitar el botón "Claim".
- Feedback 👍/👎 en respuestas, guardado para mejorar el índice.
- Telemetría mínima: preguntas sin respuesta, tickets creados desde el bot, latencia.
- Tests: unitarios de `ticketClient` y del flujo de borrador; smoke automatizado post-deploy.

## Fuera de alcance de este plan

Cambiar Zammad, Pinecone o Notion por otras herramientas. Se puede evaluar en Fase 3 si Azure AI
Search reemplaza a Pinecone (todo quedaría en Azure), pero no es necesario para nada de lo anterior.
