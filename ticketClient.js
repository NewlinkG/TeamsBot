// ticketClient.js
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const axiosRaw = require('axios'); // raw axios for form upload (if needed)
require('dotenv').config();

const HELP_DESK_URL      = process.env.HELPDESK_API_URL;
const HELP_DESK_TOKEN    = process.env.HELPDESK_TOKEN;
const HELP_DESK_GROUP_ID = process.env.HELPDESK_DEFAULT_GROUP || '1';

if (!HELP_DESK_URL || !HELP_DESK_TOKEN) {
  throw new Error(
    'Falta configurar HELP_DESK_API_URL y HELP_DESK_TOKEN en las env vars'
  );
}

const BASE_URL = HELP_DESK_URL.replace(/\/+$/, '');

// Con el token de administrador, sin From: buscar usuarios exige permisos que un cliente no tiene
// (Zammad responde 403 si se busca en su nombre).
const adminHeaders = {
  Authorization: `Token token=${HELP_DESK_TOKEN}`,
  'Content-Type': 'application/json'
};

/** Usuario de Zammad con exactamente ese email, o null. */
async function findUserByEmail(email) {
  const wanted = email.toLowerCase();
  const res = await axios.get(`${BASE_URL}/users/search`, {
    headers: adminHeaders,
    params: { query: `email:"${wanted}"` }
  });
  // La búsqueda es por texto y puede traer parecidos: solo vale la coincidencia exacta.
  return (Array.isArray(res.data) ? res.data : [])
    .find(u => u.email?.toLowerCase() === wanted) || null;
}

async function ensureCustomerExists(userEmail, firstName, lastName) {
  const headers = adminHeaders;
  const existing = await findUserByEmail(userEmail);
  if (existing) return existing;

  // Auto-create user
  const payload = {
    firstname: firstName,
    lastname: lastName || '—',
    email: userEmail,
    login: userEmail,
    role_ids: [3] // Customer role ID
  };

  try {
    const createRes = await axios.post(`${HELP_DESK_URL.replace(/\/+$/, '')}/users`, payload, { headers });
    console.log(`👤 Created Zammad customer: ${userEmail}`);
    return createRes.data;
  } catch (err) {
    console.error(`❌ User creation failed for ${userEmail}:`, err.response?.data || err.message);
    throw err;
  }
}

async function createTicket({ title, description, userName, userEmail }) {
  const parts = userName.trim().split(/\s+/);
  const firstName = parts.shift();
  const lastName = parts.join(' ');

  // Ensure customer exists
  await ensureCustomerExists(userEmail, firstName, lastName);

  const payload = {
    title,
    group_id: Number(HELP_DESK_GROUP_ID),
    customer: {
      firstname: firstName,
      lastname: lastName,
      login: userEmail,
      email: userEmail
    },
    article: {
      subject: title,
      body: description
    }
  };

  const headers = {
    Authorization: `Token token=${HELP_DESK_TOKEN}`,
    'Content-Type': 'application/json',
    From: userEmail // now safe to impersonate
  };

  const resp = await axios.post(`${HELP_DESK_URL.replace(/\/+$/, '')}/tickets`, payload, { headers });
  return resp.data;
}


async function listTickets(email, { openOnly = true } = {}) {
  const headers = {
    Authorization: `Token token=${HELP_DESK_TOKEN}`,
    'Content-Type': 'application/json',
    From: email
  };

  // Step 1: Lookup user ID by email
  const user = await findUserByEmail(email);
  if (!user) return [];
  const customerId = user.id;

  // Step 2: Build query using customer_id
  const baseUrl = `${HELP_DESK_URL.replace(/\/+$/, '')}/tickets/search`;
  const query = openOnly
    ? `customer_id:${customerId} AND (state.name:new OR state.name:open OR state.name:"pending close" OR state.name:"pending reminder")`
    : `customer_id:${customerId}`;

  // Step 3: Fetch tickets (with pagination)
  let page = 1;
  let allTickets = [];
  let hasMore = true;

  while (hasMore) {
    const url = `${baseUrl}?query=${encodeURIComponent(query)}&expand=true&page=${page}`;
    const res = await axios.get(url, { headers });
    const batch = Array.isArray(res.data) ? res.data : [];
    allTickets = allTickets.concat(batch);
    hasMore = batch.length > 0;
    page++;
  }

  // Step 4: Fetch owner names (optional)
  const ownerIds = [...new Set(allTickets.map(t => t.owner_id).filter(Boolean))];
  let owners = {};

  for (const ownerId of ownerIds) {
    try {
      const userUrl = `${HELP_DESK_URL.replace(/\/+$/, '')}/users/${ownerId}`;
      const userResp = await axios.get(userUrl, { headers: adminHeaders });
      const u = userResp.data;
      if (u && u.firstname) {
        owners[ownerId] = {
          firstname: u.firstname,
          lastname: u.lastname
        };
      }
    } catch (err) {
      console.warn(`⚠️ Failed to fetch user ${ownerId}:`, err.message);
    }
  }

  // Step 5: Attach owner data
  for (const t of allTickets) {
    t.owner = owners[t.owner_id] || null;
  }

  // Sort by newest first (optional)
  allTickets.sort((a, b) => b.number - a.number);

  return allTickets;
}


async function getTicketById(ticketId, userEmail) {
    const headers = {
        Authorization: `Token token=${HELP_DESK_TOKEN}`,
        'Content-Type': 'application/json',
        From: userEmail
    };
    const baseUrl = HELP_DESK_URL.replace(/\/+$/, '');

    // 1) Fetch ticket (wrapped or flat)
    const ticketRes = await axios.get(
        `${baseUrl}/tickets/${ticketId}?expand=true`,
        { headers }
    );
    const payload = ticketRes.data;
    const ticket  = payload.ticket || payload;

    // 2) Fetch owner details by owner_id
    if (ticket.owner_id) {
        try {
            const ownerRes = await axios.get(
                `${baseUrl}/users/${ticket.owner_id}`,
                { headers: adminHeaders }
            );
            const u = ownerRes.data;
            ticket.owner = {
                firstname: u.firstname,
                lastname: u.lastname,
                email: u.email,
            };
        } catch (err) {
            console.warn(`Could not fetch owner ${ticket.owner_id}:`, err.message);
            ticket.owner = null;
        }
    }

    // 3) If there was an article block, attach it
    if (payload.article) {
        ticket.article = payload.article;
    }

    return ticket;
}



async function uploadAttachment(file, userEmail) {
  const form = new FormData();
  form.append('file', file.buffer, file.originalname);

  const headers = {
    Authorization: `Token token=${HELP_DESK_TOKEN}`,
    ...form.getHeaders(),
    From: userEmail
  };

  const res = await axios.post(`${HELP_DESK_URL}/uploads`, form, { headers });
  console.log("✅ Upload result:", res.data);
  return res.data[0]?.token;
}


async function addCommentToTicket(ticketId, comment, userEmail, attachmentTokens = []) {
  const headers = {
    Authorization: `Token token=${HELP_DESK_TOKEN}`,
    'Content-Type': 'application/json',
    From: userEmail
  };

  const payload = {
    state: "open",
    article: {
      subject: "Comment from Teams",
      body: comment,
      internal: false,
    }
  };

  if (attachmentTokens.length > 0) {
    payload.article.attachments = attachmentTokens;
  }

  const url = `${HELP_DESK_URL.replace(/\/+$/, '')}/tickets/${ticketId}`;
  //console.log('📎 Tokens:', attachmentTokens);
  //console.log('Posting comment to Zammad:', ticketId, JSON.stringify(payload, null, 2));
  const resp = await axios.put(url, payload, { headers });
  return resp.data;
}


async function closeTicket(ticketId, userEmail, lang = 'es') {
  const headers = {
    Authorization: `Token token=${HELP_DESK_TOKEN}`,
    'Content-Type': 'application/json',
    From: userEmail
  };

  const closeMessages = {
  es: "Este ticket ha sido cerrado por el usuario desde Teams.",
  en: "This ticket has been closed by the user from Teams.",
  pt: "Este chamado foi encerrado pelo usuário via Teams."
};

const localizedBody = closeMessages[lang] || closeMessages['es'];

  const payload = {
  state: "closed",
  article: {
    subject: "Closed from Teams",
    body: localizedBody,
    type: "note",
    internal: false
  }
};


  const url = `${HELP_DESK_URL.replace(/\/+$/, '')}/tickets/${ticketId}`;
  const resp = await axios.put(url, payload, { headers });
  return resp.data;
}



const AGENT_ROLE_ID = 2;
const UNASSIGNED_OWNER_ID = 1; // usuario "-" de Zammad

/**
 * Asigna el ticket al agente.
 * @returns {Promise<{ result: 'claimed' | 'already' | 'taken' | 'notAgent', owner?: string }>}
 */
async function claimTicket(ticketId, userEmail) {
  const agent = await findUserByEmail(userEmail);
  if (!agent?.role_ids?.includes(AGENT_ROLE_ID)) return { result: 'notAgent' };

  const headers = { ...adminHeaders, From: userEmail };
  const { data: ticket } = await axios.get(`${BASE_URL}/tickets/${ticketId}`, { headers });
  if (ticket.owner_id === agent.id) return { result: 'already' };
  if (ticket.owner_id && ticket.owner_id !== UNASSIGNED_OWNER_ID) {
    const { data: owner } = await axios.get(`${BASE_URL}/users/${ticket.owner_id}`, { headers: adminHeaders });
    return { result: 'taken', owner: `${owner.firstname || ''} ${owner.lastname || ''}`.trim() };
  }

  const { data: updated } = await axios.put(`${BASE_URL}/tickets/${ticketId}`, { owner_id: agent.id }, { headers });
  // Zammad ignora en silencio el cambio si el agente no puede asignarse tickets de ese grupo.
  if (updated.owner_id !== agent.id) return { result: 'notAgent' };
  return { result: 'claimed' };
}

module.exports = {
  findUserByEmail,
  claimTicket,
  createTicket,
  listTickets,
  getTicketById,
  addCommentToTicket,
  uploadAttachment,
  closeTicket
};
