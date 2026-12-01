# Bitácora de trabajo — Orbit

> Aquí van decisiones y pendientes, nunca descripción de lo que hace el sistema: eso está en
> el código. Si algo se puede reconstruir leyendo el repo, no va aquí. Lo resuelto se borra.

## Abierto

- **SSO de la pestaña hecho en código, falta Entra y el manifiesto.** El servidor ya exige el
  token de Teams y rechaza todo lo demás (probado en local con token ausente, falso y de otra
  audiencia). El caso con token válido no se probó: requiere la app de Entra "OrbIT Tab". Se
  despliega todo junto: si se despliega el código antes que el manifiesto, la pestaña deja de
  cargar (el bot no se ve afectado).
- **Permisos de Notion aplanados.** Ingesta todo lo que ve la integración y lo responde a
  cualquiera en Teams. Falta decidir con el equipo qué espacios son públicos internos.
- **SAS de un año sobre archivos de Notion.** Abierto hasta resolver el punto anterior, porque
  el alcance depende de qué contenido quede indexado.
- **Parche de `/api/messages` sin desplegar.** Un POST sin token mataba el worker; arreglado y
  probado en local en `chore/fase-0`. Tras el deploy, confirmar en producción con un solo POST
  sin token (debe dar 401) y que `keepalive` siga en 200.
- **Rollback por `ref` sin probar.** Hecho en el workflow (rama `chore/fase-0`), pero no se
  probará hasta el primer deploy. Slot de staging sin decidir: en Consumption cuesta poco, pero
  cambia el camino de deploy y conviene hacerlo con alguien mirando.
- **`gpt-4o-mini` 2024-07-18 se retira el 2027-04-14** y el deployment tiene auto-upgrade
  activo. Reemplazo sin elegir: se decide con el set de preguntas de la Fase 3, no antes.
- **Bot registrado como MultiTenant.** Sigue funcionando; la migración va en la Fase 2 junto con
  el SDK, porque las dos tocan la autenticación del bot.
- **403 de Zammad al buscar usuarios** (5 casos en 30 días). Causa no investigada; la hipótesis
  de que es un problema de permisos del token no está probada.
- **Botón "Claim" muerto** en notificaciones a agentes. No se decidió si se implementa o se quita.

## Decisiones tomadas

- **Plan por riesgo, no por facilidad** (2026-11-19): seguridad antes que migrar el SDK, aunque
  Bot Framework ya no tenga soporte desde 2025-12-31, porque el bot sigue funcionando y el hueco
  de `/api/tickets` es explotable hoy.
- **No refactorizar durante la adopción.** Todo lo encontrado quedó en `docs/adopcion.md` §5.
- **`host.json` mínimo (`"version": "2.0"`)** (2026-11-30). Producción corría sin `host.json` y
  `func` lo exige en local. Se asume equivalente a los defaults del host; no está probado en
  producción hasta el próximo deploy.
- **Parche mínimo en `api-messages`** (2026-11-30): solo `.catch` sobre `processActivity`, sin
  pasar a `async`/`await`. El adapter ya escribe el 401/500 antes de rechazar, así que el camino
  con token válido queda idéntico; pasar a `async` cambiaba cómo el host cierra la respuesta y
  no se puede probar en local sin un bot registrado.
- **SSO con una app de Entra nueva ("OrbIT Tab", single-tenant)**, no reutilizando la del bot
  (2026-12-01). La app del bot es multi-tenant con cuentas personales de Microsoft, lo que
  complica exponer `api://newlinker-fn.azurewebsites.net/...`, y tocarla arriesga el bot, cuyo
  registro MultiTenant ya no se podría recrear igual.
- **El email para Zammad sigue derivándose del UPN** (parte local + `@newlink-group.com`),
  igual que hacía la pestaña, pero ahora del UPN del token y no de la petición. Cambiar la
  regla queda para cuando se corrija la adivinanza de emails en el bot.
- **Al cerrar desde la pestaña se guarda el comentario del diálogo**; antes se pedía y se
  descartaba.
- **Local apunta a los servicios de producción** con timers e Insights apagados, en vez de
  montar un entorno de dev completo: con ~2 mensajes al día no justifica duplicar Pinecone,
  OpenAI y Zammad. Riesgo aceptado: Zammad y el blob de referencias son reales.

## Cómo trabajamos

- Repo en GitHub: `NewlinkG/TeamsBot` (el nombre del producto es Orbit / OrbIT). Push a `main`
  despliega directo a producción: trabajar en ramas.

- Azure se consulta con `az` (suscripción `Azure Newlink - CSP`, RG `TeamsBot`). App Settings
  siempre con `--query "[].name"`: los valores no se imprimen. `az monitor app-insights query`
  mira solo la última hora si no se pasa `--offset`.

## Para la próxima

- Abrir PR de `chore/fase-0`, desplegar, probar el rollback con `ref` y correr el smoke test
  de `docs/desarrollo-local.md`. Después, Fase 1 empezando por `/api/tickets` con SSO.
