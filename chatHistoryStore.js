// chatHistoryStore.js
// Memoria de cada chat personal: se guarda 6 meses desde el último mensaje, en un contenedor privado,
// un blob por chat. Al modelo le llegan los últimos mensajes y, de los antiguos, solo los relacionados
// con la pregunta. Si el almacenamiento falla, el bot responde igual, sin memoria.
const crypto = require('crypto');
const { BlobServiceClient } = require('@azure/storage-blob');
const { embed } = require('./retrievalClient');

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = 183 * DAY_MS;
const RECENT_MS = 7 * DAY_MS;     // lo que se considera "la conversación en curso"
const RECENT_EXCHANGES = 10;
const PAST_EXCHANGES = 3;
const PAST_MIN_SCORE = 0.74;      // solo descarta lo muy lejano: el modelo decide qué es pertinente
const MAX_EXCHANGES = 500;
const MAX_CHARS = 1500;

const container = BlobServiceClient
  .fromConnectionString(process.env.AZURE_STORAGE_CONNECTION_STRING, { retryOptions: { maxTries: 2, tryTimeoutInMs: 5000 } })
  .getContainerClient('chat-history');

let ready = null;
function ensureContainer() {
  ready ??= container.createIfNotExists().catch(err => { ready = null; throw err; });
  return ready;
}

const blobFor = conversationId =>
  container.getBlockBlobClient(`${crypto.createHash('sha256').update(conversationId).digest('hex')}.json`);

/** Intercambios { at, q, a, v } y la versión leída. Lanza error si no se pudo leer. */
async function read(conversationId) {
  let saved, etag;
  try {
    const res = await blobFor(conversationId).download();
    const chunks = [];
    for await (const c of res.readableStreamBody) chunks.push(Buffer.from(c));
    saved = JSON.parse(Buffer.concat(chunks).toString());
    etag = res.etag;
  } catch (err) {
    if (err.statusCode === 404) return { exchanges: [], etag: null };
    throw err;
  }
  let exchanges = saved.exchanges;
  if (!exchanges) { // formato anterior: lista de mensajes sin fecha
    exchanges = [];
    for (let i = 0; i + 1 < (saved.messages || []).length; i += 2) {
      exchanges.push({ at: saved.at, q: saved.messages[i].content, a: saved.messages[i + 1].content });
    }
  }
  return { exchanges: exchanges.filter(x => Date.now() - x.at < RETENTION_MS), etag };
}

// Vector normalizado en 2 bytes por dimensión: ocupa 4 KB en vez de 20.
const SCALE = 32767;
const pack = v => {
  const norm = Math.hypot(...v);
  return Buffer.from(Int16Array.from(v, x => Math.round(x / norm * SCALE)).buffer).toString('base64');
};
const unpack = s => new Int16Array(Uint8Array.from(Buffer.from(s, 'base64')).buffer);
function similarity(x, y) {
  let dot = 0;
  for (let i = 0; i < x.length; i++) dot += x[i] * y[i];
  return dot / SCALE ** 2;
}

/**
 * @returns {Promise<{ recent: {role, content}[], findPast: (question: string) => Promise<{at, q, a}[]> }>}
 */
async function loadHistory(conversationId) {
  let exchanges = [];
  try {
    ({ exchanges } = await read(conversationId));
  } catch (err) {
    console.warn('⚠️ Memoria del chat no disponible:', err.message);
  }
  const recent = exchanges.filter(x => Date.now() - x.at < RECENT_MS).slice(-RECENT_EXCHANGES);
  const older = exchanges.slice(0, exchanges.length - recent.length).filter(x => x.v);
  return {
    recent: recent.flatMap(x => [{ role: 'user', content: x.q }, { role: 'assistant', content: x.a }]),
    async findPast(question) {
      if (!older.length) return [];
      try {
        const v = unpack(pack((await embed([question]))[0]));
        return older
          .map(x => ({ at: x.at, q: x.q, a: x.a, score: similarity(v, unpack(x.v)) }))
          .filter(x => x.score >= PAST_MIN_SCORE)
          .sort((m, n) => n.score - m.score)
          .slice(0, PAST_EXCHANGES)
          .sort((m, n) => m.at - n.at);
      } catch (err) {
        console.warn('⚠️ Sin buscar en conversaciones anteriores:', err.message);
        return [];
      }
    }
  };
}

/** Agrega una pregunta y su respuesta. Si no se pudo leer lo anterior, no escribe: lo borraría. */
async function saveExchange(conversationId, question, answer) {
  try {
    await ensureContainer();
    const entry = { at: Date.now(), q: question.slice(0, MAX_CHARS), a: answer.slice(0, MAX_CHARS) };
    const month = new Date(entry.at).toLocaleDateString('es', { month: 'long', year: 'numeric' });
    try {
      entry.v = pack((await embed([`${month}. ${entry.q}\n${entry.a.slice(0, 500)}`]))[0]);
    } catch (err) {
      console.warn('⚠️ Mensaje guardado sin índice:', err.message);
    }
    for (let attempt = 1; ; attempt++) {
      const { exchanges, etag } = await read(conversationId);
      const body = JSON.stringify({ exchanges: [...exchanges, entry].slice(-MAX_EXCHANGES) });
      try {
        await blobFor(conversationId).upload(body, Buffer.byteLength(body), {
          blobHTTPHeaders: { blobContentType: 'application/json' },
          conditions: etag ? { ifMatch: etag } : { ifNoneMatch: '*' } // dos mensajes a la vez no se pisan
        });
        return;
      } catch (err) {
        if (![409, 412].includes(err.statusCode) || attempt === 3) throw err;
      }
    }
  } catch (err) {
    console.warn('⚠️ No se guardó la memoria del chat:', err.message);
  }
}

/** Borra todo el historial del chat. Lanza error si no se pudo: el usuario debe saberlo. */
async function deleteHistory(conversationId) {
  await ensureContainer();
  await blobFor(conversationId).deleteIfExists();
}

/** Borra los chats con más de 6 meses sin actividad. Devuelve cuántos. */
async function purgeExpired() {
  await ensureContainer();
  let deleted = 0;
  for await (const blob of container.listBlobsFlat()) {
    if (Date.now() - blob.properties.lastModified.getTime() < RETENTION_MS) continue;
    // Si el chat se reactivó mientras tanto, el blob cambió y no se borra.
    await container.deleteBlob(blob.name, { conditions: { ifMatch: blob.properties.etag } })
      .then(() => deleted++, err => { if (![404, 412].includes(err.statusCode)) throw err; });
  }
  return deleted;
}

module.exports = { loadHistory, saveExchange, deleteHistory, purgeExpired };
