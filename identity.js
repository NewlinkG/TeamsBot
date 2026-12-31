// identity.js
// Resuelve qué usuario de Zammad es la persona que habla con el bot o usa la pestaña.
// El email sale de Teams o del token SSO; nunca se arma a partir del nombre visible.
const { TeamsInfo } = require('botbuilder');
const { findUserByEmail } = require('./ticketClient');

const TTL_MS = 30 * 60 * 1000;
const cache = new Map(); // clave → { value, expires }

// Solo estos dominios son la misma persona que en newlink-group.com. Las demás empresas del
// grupo no se convierten: un mismo alias puede ser otra persona.
const SAME_PERSON_DOMAINS = /@(newlinkcorp\.com|newlinkgroup\.onmicrosoft\.com)$/;

class IdentityError extends Error {}

function candidateEmails(...addresses) {
  const out = [];
  for (const raw of addresses) {
    const email = String(raw || '').trim().toLowerCase();
    if (!/^[^\s@"]+@[^\s@"]+$/.test(email)) continue;
    out.push(email);
    if (SAME_PERSON_DOMAINS.test(email)) out.push(email.replace(SAME_PERSON_DOMAINS, '@newlink-group.com'));
  }
  return [...new Set(out)];
}

/**
 * Primer candidato que ya existe en Zammad. Si ninguno existe, el email corporativo
 * (con ese se creará el usuario al abrir su primer ticket).
 */
async function resolveZammadEmail(...addresses) {
  const candidates = candidateEmails(...addresses);
  if (!candidates.length) throw new IdentityError('Sin email ni UPN');

  const key = candidates.join('|');
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  for (const email of candidates) {
    if (await findUserByEmail(email)) {
      cache.set(key, { value: email, expires: Date.now() + TTL_MS });
      return email;
    }
  }
  return candidates.find(e => e.endsWith('@newlink-group.com')) || candidates[0];
}

/** @returns {Promise<{ email: string, upn: string, name: string }>} */
async function getTeamsIdentity(context) {
  const { from } = context.activity;
  const key = `teams:${from.id}`;
  let member = cache.get(key);
  if (!member || member.expires <= Date.now()) {
    let details;
    try {
      details = await TeamsInfo.getMember(context, from.id);
    } catch (err) {
      throw new IdentityError(`TeamsInfo.getMember: ${err.message}`);
    }
    member = {
      value: {
        mail: details.email || details.mail,
        upn: details.userPrincipalName,
        name: details.name || from.name || ''
      },
      expires: Date.now() + TTL_MS
    };
    cache.set(key, member);
  }
  const { mail, upn, name } = member.value;
  return { email: await resolveZammadEmail(mail, upn), upn, name };
}

module.exports = { getTeamsIdentity, resolveZammadEmail, candidateEmails, IdentityError };
