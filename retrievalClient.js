// retrievalClient.js
const { Pinecone } = require('@pinecone-database/pinecone');
const { AzureOpenAI } = require('openai');
const { BlobServiceClient } = require('@azure/storage-blob');
require('dotenv').config();

// ———————— Pinecone setup ————————
const pinecone = new Pinecone({
  apiKey: process.env.PINECONE_API_KEY
});
const pineIndex = pinecone.Index(process.env.PINECONE_INDEX_NAME);

// ———————— OpenAI (for embeddings) ————————
const embeddingClient = new AzureOpenAI({
  endpoint:   process.env.AZURE_OPENAI_ENDPOINT,
  apiKey:     process.env.AZURE_OPENAI_KEY,
  apiVersion: process.env.AZURE_OPENAI_API_VERSION,
  deployment: process.env.AZURE_EMBEDDING_DEPLOYMENT_ID
});

async function embed(input) {
  const res = await embeddingClient.embeddings.create({ model: process.env.AZURE_EMBEDDING_DEPLOYMENT_ID, input });
  return res.data.map(e => e.embedding);
}

// ———————— Contexto de cada página ————————
// La ingesta guarda cada bloque de Notion por separado: "Contraseña: …" queda sin decir de qué es, y
// el título de una sección, sin su contenido. Las guías cortas se entregan enteras; de los documentos
// largos (políticas), los fragmentos encontrados con los que tienen alrededor.
const MAX_WHOLE_PAGE_RECORDS = 30;
const BEFORE = 1;
const AFTER = 3;
const MAX_PAGES = 7;
const PAGES_PER_QUERY = 2;
const CACHE_MS = 10 * 60 * 1000;
const orderCache = new Map(); // pageId → { ids, expires }

const rawContainer = BlobServiceClient
  .fromConnectionString(process.env.AZURE_STORAGE_CONNECTION_STRING)
  .getContainerClient(process.env.BLOB_RAW_NAME);

/** Ids de los fragmentos de la página, en el orden del documento (los guarda la ingesta). */
async function pageOrder(pageId) {
  const hit = orderCache.get(pageId);
  if (hit && hit.expires > Date.now()) return hit.ids;
  const buf = await rawContainer.getBlockBlobClient(`page-${pageId}.json`).downloadToBuffer();
  const ids = JSON.parse(buf.toString()).recordIds || [];
  orderCache.set(pageId, { ids, expires: Date.now() + CACHE_MS });
  return ids;
}

async function pageText(pageId, matches) {
  const found = () => matches.map(m => m.metadata.text).filter(Boolean).join('\n…\n');
  try {
    const order = await pageOrder(pageId);
    let wanted = order.map((_, i) => i);
    if (order.length > MAX_WHOLE_PAGE_RECORDS) {
      const near = new Set();
      for (const m of matches) {
        const i = order.indexOf(m.id);
        if (i < 0) continue;
        for (let j = Math.max(0, i - BEFORE); j <= Math.min(order.length - 1, i + AFTER); j++) near.add(j);
      }
      wanted = [...near].sort((x, y) => x - y);
    }
    if (!wanted.length) return found();
    const { records } = await pineIndex.namespace('notion').fetch(wanted.map(i => order[i]));
    let text = '';
    wanted.forEach((i, n) => {
      const piece = records[order[i]]?.metadata?.text;
      if (piece) text += (n && wanted[n - 1] !== i - 1 ? '\n…\n' : '\n') + piece;
    });
    return text.trim() || found();
  } catch (err) {
    console.warn(`⚠️ Página ${pageId} sin ampliar:`, err.message);
    return found();
  }
}

/**
 * Busca en Notion y devuelve las páginas relevantes, de mayor a menor puntaje.
 * Acepta varias formas de la misma pregunta. Cada una tiene lugar asegurado para sus mejores
 * páginas, para que las políticas (muchas y largas) no desplacen a las guías.
 * @returns {Promise<{ text: string, sourceTitle: string, sourceUrl: string, score: number }[]>}
 */
async function retrieveContext(questions, topK = 12) {
  const inputs = [...new Set([].concat(questions).filter(Boolean))];
  const vectors = await embed(inputs);
  const results = await Promise.all(vectors.map(vector =>
    pineIndex.namespace('notion').query({ vector, topK, includeMetadata: true })
  ));

  const best = new Map();
  for (const m of results.flatMap(r => r.matches)) {
    if (!best.has(m.id) || best.get(m.id).score < m.score) best.set(m.id, m);
  }
  const pages = new Map(); // en orden de puntaje
  for (const m of [...best.values()].sort((a, b) => b.score - a.score)) {
    const { pageId } = m.metadata;
    if (!pages.has(pageId)) pages.set(pageId, []);
    pages.get(pageId).push(m);
  }

  const chosen = new Set();
  for (const r of results) {
    [...new Set(r.matches.map(m => m.metadata.pageId))].slice(0, PAGES_PER_QUERY).forEach(id => chosen.add(id));
  }
  for (const id of pages.keys()) if (chosen.size < MAX_PAGES) chosen.add(id);

  return Promise.all([...pages].filter(([id]) => chosen.has(id)).map(async ([id, matches]) => ({
    text:        await pageText(id, matches),
    sourceTitle: matches[0].metadata.sourceTitle,
    sourceUrl:   matches[0].metadata.sourceUrl,
    score:       matches[0].score
  })));
}

module.exports = { retrieveContext, embed };
