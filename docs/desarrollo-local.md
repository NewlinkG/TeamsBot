# Desarrollo local, rollback y smoke test

## Levantar Orbit en local

Requisitos: Node 22, Azure CLI con sesión iniciada (`az login`) y Azure Functions Core Tools v4
(`npm i -g azure-functions-core-tools@4`).

```bash
func azure functionapp fetch-app-settings newlinker-fn
```

Eso crea `local.settings.json` con los valores de producción **cifrados** (ignorado por git).
Después, ajustarlo para que el entorno local no actúe sobre producción:

```bash
func settings add AzureWebJobs.ingest-notion.Disabled true
func settings add AzureWebJobs.warmup-ping.Disabled true
func settings add AzureWebJobsStorage ""
func settings delete APPLICATIONINSIGHTS_CONNECTION_STRING
func settings delete WEBSITE_RUN_FROM_PACKAGE
```

- `ingest-notion` desactivado porque escribiría en el índice de Pinecone de producción.
- Sin Application Insights para no mezclar telemetría local con la de producción.
- Lo que sí toca producción aunque se corra en local: Zammad (crear, comentar o cerrar
  tickets son reales) y el blob `persistent/teamsUsers.json`.

```bash
func start
```

`local.settings.json.example` lista las variables que el código usa, por si hay que armarlo a mano.

### Qué se puede probar en local

| Qué | Cómo |
|---|---|
| Que el host carga todas las funciones | `func start` lista 5 HTTP y 2 timers desactivados |
| RAG (Pinecone + Azure OpenAI) | script de solo lectura que llame a `retrieveContext` y `callAzureOpenAI` |
| Pestaña | `http://localhost:7071/api/tabs/` (fuera de Teams no obtiene contexto de usuario) |
| Conversación con el bot | requiere túnel (dev tunnels / ngrok) y un registro de bot de desarrollo; **no** apuntar el bot de producción a un túnel |

## Pestaña "Mis tickets"

El build se commitea en `tabs-portal/` (lo sirve `api-tabs`). Para regenerarlo:

```bash
cd teams-tab && npm ci && DISABLE_ESLINT_PLUGIN=true npm run build
```

```bash
rm -rf ../tabs-portal && cp -r build ../tabs-portal
```

`DISABLE_ESLINT_PLUGIN` hace falta porque los overrides de `brace-expansion` rompen el ESLint de
`react-scripts` ("expand is not a function"); se va con la migración a Vite.

La pestaña llama a `/api/tickets` con el token SSO de Teams (`authentication.getAuthToken()`).
Fuera de Teams no hay token, así que en el navegador local solo se ve el mensaje de error.
Requiere `TAB_SSO_CLIENT_ID`, `TAB_SSO_RESOURCE` y `TenantId` en las App Settings, y el bloque
`webApplicationInfo` en el manifiesto de la app de Teams.

## App de Teams (manifiesto)

El paquete vive en `teams-app/` (manifiesto e íconos). El push **no** lo publica: se sube a
mano en Teams Admin Center → Manage apps → OrbIT → *Upload file*. Antes de subir, incrementar
`version` (Teams rechaza una igual o menor) y no cambiar `id`, `entityId` ni los `scopes` de las
pestañas: cambiarlos mueve o borra la pestaña a quien ya la tiene.

```powershell
Compress-Archive -Path teams-app\manifest.json,teams-app\color.png,teams-app\outline.png -DestinationPath teams-app\OrbIT-<version>.zip -Force
```

`webApplicationInfo` apunta a la app de Entra "OrbIT" (la misma del bot), que expone
`api://newlinker-fn.azurewebsites.net/<appId>` con el scope `access_as_user` preautorizado
para los clientes de Teams. No usar "ZAMMAD SSO": es el login del helpdesk.

## Rollback

El workflow `Build and deploy … newlinker-fn` acepta un `ref` al lanzarlo a mano. Para volver
a una versión anterior: Actions → el workflow → *Run workflow* → `ref` = SHA del último commit
bueno. Las ejecuciones anteriores y sus artefactos ya no se borran (retención de GitHub: 90 días).

## Smoke test después de cada deploy

En Teams, con el bot Orbit:

1. `GET https://newlinker-fn.azurewebsites.net/api/keepalive` → 200.
2. Preguntar algo que esté en Notion ("¿Cómo accedo a un buzón compartido en Outlook?") →
   respuesta con pasos y citas a Notion.
3. "Quiero abrir un ticket" → hace preguntas → tarjeta de confirmación → **Cancelar**
   (no crear tickets de prueba en producción salvo que TI lo acepte).
4. "Mis tickets" → tarjeta con la lista, paginación y "mostrar cerrados".
5. Pestaña "Mis tickets" en Teams → carga la lista.
6. Application Insights: sin excepciones nuevas en `api-messages` en los 10 minutos siguientes.
