// api-messages/index.js
const { ConversationState, MemoryStorage } = require('@microsoft/agents-hosting');
const { adapter, processRequest } = require('../botAdapter');
const { TeamsBot } = require('../bot');

adapter.onTurnError = async (context, error) => {
  console.error('💥 onTurnError:', error);
  await context.sendActivity('Lo siento, algo falló.');
};

const conversationState = new ConversationState(new MemoryStorage());
const bot = new TeamsBot(conversationState);

module.exports = async function (context, req) {
  try {
    context.res = await processRequest(req, async (turnContext) => {
      await bot.run(turnContext);
      await conversationState.saveChanges(turnContext);
    });
    if (context.res.status >= 400) context.log.warn(`api-messages: actividad rechazada — ${context.res.status}`);
  } catch (err) {
    context.log.error('api-messages:', err && err.message || err);
    context.res = { status: 500 };
  }
};
