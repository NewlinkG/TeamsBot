// botAdapter.js
// Conexión del bot con Teams (Microsoft 365 Agents SDK), compartida por api-messages y el webhook de Zammad.
const { CloudAdapter, CardFactory } = require('@microsoft/agents-hosting');

const { MicrosoftAppId, MicrosoftAppPassword } = process.env;
// Sin client id el SDK aceptaría peticiones anónimas.
if (!MicrosoftAppId || !MicrosoftAppPassword) throw new Error('Faltan MicrosoftAppId o MicrosoftAppPassword');

const BOT_FRAMEWORK = 'https://api.botframework.com';

const adapter = new CloudAdapter({
  clientId: MicrosoftAppId,
  clientSecret: MicrosoftAppPassword,
  // El registro del bot es multi-tenant: su token se pide a botframework.com. Va explícito porque
  // el SDK lee la variable "tenantId" y en Windows eso coincide con nuestra TenantId.
  tenantId: 'botframework.com',
  authorityEndpoint: 'https://login.microsoftonline.com/botframework.com',
  issuers: [BOT_FRAMEWORK],
  validateIssuer: true
}, undefined, undefined, { validateServiceUrl: true });

function fakeResponse() {
  return {
    statusCode: 200, headers: {}, body: undefined, headersSent: false, writableEnded: false,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    send(body) { this.body = body; return this; },
    end() { this.writableEnded = true; return this; }
  };
}

/**
 * Valida el token de la petición y procesa la actividad.
 * @returns {Promise<{ status: number, headers?: object, body?: any }>} respuesta para Azure Functions.
 */
async function processRequest(req, logic) {
  const request = { method: 'POST', headers: req.headers || {}, body: req.body };
  const res = fakeResponse();

  let authorized = false;
  await adapter.authorizeRequest(request, res, () => { authorized = true; });
  // El bot solo atiende a Bot Framework, que firma siempre con este emisor e indica el serviceUrl.
  if (!authorized || request.user?.iss !== BOT_FRAMEWORK || !request.user.serviceurl) return { status: 401 };
  if (!req.body || typeof req.body !== 'object' || !req.body.serviceUrl) return { status: 400 };

  await adapter.process(request, res, logic);
  return { status: res.statusCode, headers: res.headers, body: res.body };
}

/** Token del bot para descargar adjuntos de Teams. */
function getBotToken() {
  return adapter.connectionManager.getDefaultConnection().getAccessToken(BOT_FRAMEWORK);
}

/** Datos de un miembro de la conversación: { name, email, userPrincipalName, ... }. */
function getMember(context, userId) {
  const client = context.turnState.get(adapter.ConnectorClientKey);
  return client.getConversationMember(encodeURIComponent(userId), encodeURIComponent(context.activity.conversation.id));
}

/** Referencia para escribirle después a la persona. Guarda también `bot`, el nombre del SDK anterior. */
function conversationReference(activity) {
  const ref = activity.getConversationReference();
  return { ...ref, bot: ref.agent };
}

// Las referencias guardadas con el SDK anterior traen `bot` en vez de `agent`.
const withAgent = ({ bot, ...ref }) => ({ ...ref, agent: ref.agent || bot });

/** Escribe en la conversación guardada. Lanza si falla el envío. */
function continueConversation(reference, logic) {
  return runProactive(wrapped =>
    adapter.continueConversation(MicrosoftAppId, withAgent(reference), wrapped), logic);
}

/** Abre (o reutiliza) el chat privado con la persona y escribe ahí. Lanza si falla el envío. */
function messageUser(reference, logic) {
  const { agent, user, serviceUrl, channelId, conversation } = withAgent(reference);
  const tenantId = conversation?.tenantId;
  return runProactive(wrapped => adapter.createConversationAsync(
    MicrosoftAppId, channelId || 'msteams', serviceUrl, BOT_FRAMEWORK,
    { isGroup: false, agent, bot: agent, members: [user], tenantId, channelData: tenantId ? { tenant: { id: tenantId } } : undefined },
    wrapped), logic);
}

// El adaptador manda los errores de `logic` a onTurnError, que le escribiría "algo falló" a quien
// no ha preguntado nada. Aquí se devuelven a quien llama.
async function runProactive(start, logic) {
  let failure;
  await start(async (context) => {
    try { await logic(context); } catch (err) { failure = err; }
  });
  if (failure) throw failure;
}

module.exports = {
  adapter, CardFactory, processRequest, getBotToken, getMember, conversationReference, continueConversation, messageUser
};
