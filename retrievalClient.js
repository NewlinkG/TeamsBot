// retrievalClient.js
const { Pinecone } = require('@pinecone-database/pinecone');
const { AzureOpenAI } = require('openai');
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

/**
 * Retrieve the top-K relevant documents for a question.
 * Accepts several phrasings (e.g. the original and its English translation): each one is
 * searched and every record keeps its best score.
 * Each record’s metadata.sourceTitle & sourceUrl point back to Notion.
 */
async function retrieveContext(questions, topK = 5) {
  const inputs = [...new Set([].concat(questions).filter(Boolean))];
  // 1) embed the question
  const embRes = await embeddingClient.embeddings.create({
    model: process.env.AZURE_EMBEDDING_DEPLOYMENT_ID,
    input: inputs
  });

  // 2) query Pinecone namespace 'notion'
  const results = await Promise.all(embRes.data.map(e =>
    pineIndex.namespace('notion').query({ vector: e.embedding, topK, includeMetadata: true })
  ));
  const best = new Map();
  for (const m of results.flatMap(r => r.matches)) {
    if (!best.has(m.id) || best.get(m.id).score < m.score) best.set(m.id, m);
  }
  const matches = [...best.values()].sort((a, b) => b.score - a.score).slice(0, topK);

  // 3) return array of { text, sourceTitle, sourceUrl }
  return matches.map(m => ({
    text:        m.metadata.text || m.metadata.pageId,    // your ingestion uses block text
    sourceTitle: m.metadata.sourceTitle,
    sourceUrl:   m.metadata.sourceUrl,
    score:       m.score
  }));
}

module.exports = { retrieveContext };