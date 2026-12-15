// teamsSso.js
// Valida el token SSO que la pestaña de Teams obtiene con authentication.getAuthToken()
// y devuelve la identidad del usuario. El email nunca se toma de la petición.
const jwt = require('jsonwebtoken');
const jwksClient = require('jwks-rsa');

const CLIENT_ID = process.env.TAB_SSO_CLIENT_ID;   // app registration "OrbIT" (la misma del bot)
const TENANT_ID = process.env.TenantId;            // tenant de Newlink
const RESOURCE  = process.env.TAB_SSO_RESOURCE;    // api://<dominio>/<CLIENT_ID>
const SCOPE     = 'access_as_user';

const jwks = jwksClient({
  jwksUri: `https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`,
  cache: true,
  cacheMaxAge: 12 * 60 * 60 * 1000,
  rateLimit: true,
  jwksRequestsPerMinute: 10
});

function getKey(header, cb) {
  jwks.getSigningKey(header.kid, (err, key) => cb(err, key && key.getPublicKey()));
}

class AuthError extends Error {}

/**
 * @returns {Promise<{ upn: string, email: string, oid: string }>}
 * @throws {AuthError} si falta el token o no es válido.
 */
async function authenticate(req) {
  if (!CLIENT_ID || !TENANT_ID) throw new Error('Faltan TAB_SSO_CLIENT_ID o TenantId');

  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) throw new AuthError('Sin token');

  const claims = await new Promise((resolve, reject) => {
    jwt.verify(match[1], getKey, {
      algorithms: ['RS256'],
      // v2 trae aud = client id; v1 trae aud = Application ID URI.
      audience: [CLIENT_ID, RESOURCE].filter(Boolean),
      issuer: [
        `https://login.microsoftonline.com/${TENANT_ID}/v2.0`,
        `https://sts.windows.net/${TENANT_ID}/`
      ],
      clockTolerance: 60
    }, (err, decoded) => err ? reject(new AuthError(err.message)) : resolve(decoded));
  });

  if (claims.tid !== TENANT_ID) throw new AuthError('Tenant no permitido');
  const scopes = String(claims.scp || '').split(' ');
  if (!scopes.includes(SCOPE)) throw new AuthError('Falta el scope access_as_user');

  const upn = claims.preferred_username || claims.upn;
  if (!upn) throw new AuthError('El token no trae UPN');

  // Misma conversión que hacía la pestaña: Zammad usa el dominio newlink-group.com.
  const email = upn.replace(/@.*$/, '@newlink-group.com').toLowerCase();
  return { upn, email, oid: claims.oid };
}

module.exports = { authenticate, AuthError };
