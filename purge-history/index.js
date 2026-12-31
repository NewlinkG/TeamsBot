// Borra cada hora las conversaciones con más de 24 horas sin actividad.
const { purgeExpired } = require('../chatHistoryStore');

module.exports = async function (context) {
  const deleted = await purgeExpired();
  context.log(`purge-history: ${deleted} conversaciones caducadas borradas`);
};
