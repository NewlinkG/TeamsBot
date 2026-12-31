// chatHistoryStore.js
// Memoria de cada chat personal: los últimos mensajes, durante 24 horas desde el último.
// Va en un contenedor privado, un blob por chat (la función se reinicia seguido y perdería la memoria).
// Si el almacenamiento falla, el bot responde igual, sin memoria.
const crypto = require('crypto');
const { BlobServiceClient } = require('@azure/storage-blob');

const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 20;
const MAX_CHARS = 1500;

const container = BlobServiceClient
  .fromConnectionString(process.env.AZURE_STORAGE_CONNECTION_STRING, { retryOptions: { maxTries: 2, tryTimeoutInMs: 3000 } })
  .getContainerClient('chat-history');

let ready = null;
function ensureContainer() {
  ready ??= container.createIfNotExists().catch(err => { ready = null; throw err; });
  return ready;
}

const blobFor = conversationId =>
  container.getBlockBlobClient(`${crypto.createHash('sha256').update(conversationId).digest('hex')}.json`);

async function loadHistory(conversationId) {
  try {
    const saved = JSON.parse((await blobFor(conversationId).downloadToBuffer()).toString());
    return Date.now() - saved.at < HISTORY_TTL_MS ? saved.messages : [];
  } catch (err) {
    if (err.statusCode !== 404) console.warn('⚠️ Memoria del chat no disponible:', err.message);
    return [];
  }
}

async function saveHistory(conversationId, messages) {
  try {
    await ensureContainer();
    const body = JSON.stringify({
      at: Date.now(),
      messages: messages.slice(-MAX_MESSAGES).map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }))
    });
    await blobFor(conversationId).upload(body, Buffer.byteLength(body), {
      blobHTTPHeaders: { blobContentType: 'application/json' }
    });
  } catch (err) {
    console.warn('⚠️ No se guardó la memoria del chat:', err.message);
  }
}

/** Borra las conversaciones caducadas. Devuelve cuántas. */
async function purgeExpired() {
  await ensureContainer();
  let deleted = 0;
  for await (const blob of container.listBlobsFlat()) {
    if (Date.now() - blob.properties.lastModified.getTime() < HISTORY_TTL_MS) continue;
    // Si el chat se reactivó mientras tanto, el blob cambió y no se borra.
    await container.deleteBlob(blob.name, { conditions: { ifMatch: blob.properties.etag } })
      .then(() => deleted++, err => { if (![404, 412].includes(err.statusCode)) throw err; });
  }
  return deleted;
}

module.exports = { loadHistory, saveHistory, purgeExpired };
