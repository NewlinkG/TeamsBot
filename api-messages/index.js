// api-messages/index.js
const {
  BotFrameworkAdapter,
  ConversationState,
  MemoryStorage,
  AutoSaveStateMiddleware
} = require('botbuilder');
const { TeamsBot } = require('../bot');

// Adapter + error handler
const adapter = new BotFrameworkAdapter({
  appId: process.env.MicrosoftAppId,
  appPassword: process.env.MicrosoftAppPassword
});
adapter.onTurnError = async (context, error) => {
  console.error('💥 onTurnError:', error);
  await context.sendActivity('Lo siento, algo falló.');
};

// State
const memoryStorage    = new MemoryStorage();
const conversationState = new ConversationState(memoryStorage);
// ▶ Register auto-save middleware
adapter.use(new AutoSaveStateMiddleware(conversationState));

// Bot
const bot = new TeamsBot(conversationState);

// **Export a non-async function**
// processActivity ya escribe la respuesta (401, 400, 500) antes de rechazar la promesa.
// Sin el .catch, ese rechazo queda sin capturar y mata el proceso Node del worker.
module.exports = function (context, req) {
  adapter.processActivity(req, context.res, async (turnContext) => {
    await bot.run(turnContext);
  }).catch((err) => {
    const firstLine = String(err && err.message || err).split('\n')[0];
    context.log.warn(`api-messages: actividad rechazada — ${firstLine}`);
  });
};

