const { listTickets, addCommentToTicket, closeTicket } = require('../ticketClient');
const { authenticate, AuthError } = require('../teamsSso');
const { resolveZammadEmail } = require('../identity');

// API de la pestaña "Mis tickets". La identidad sale del token SSO de Teams;
// Zammad aplica los permisos del usuario a través del header From.
module.exports = async function (context, req) {
  let user;
  try {
    user = await authenticate(req);
  } catch (err) {
    if (err instanceof AuthError) {
      context.log.warn(`api-tickets: 401 — ${err.message}`);
      context.res = { status: 401, body: 'Unauthorized' };
      return;
    }
    context.log.error('api-tickets: error de configuración de auth:', err.message);
    context.res = { status: 500, body: 'Auth misconfigured' };
    return;
  }

  const method = req.method.toLowerCase();
  const action = req.params.action;
  const ticketId = req.params.id;

  if (method === 'get' && !ticketId) {
    const openOnly = req.query.openOnly !== 'false';
    try {
      const tickets = await listTickets(await resolveZammadEmail(user.upn), { openOnly });
      context.res = { status: 200, body: tickets };
    } catch (err) {
      context.log.error('Error listing tickets:', err.message);
      context.res = { status: 500, body: 'Error fetching tickets' };
    }
    return;
  }

  if (method === 'post' && /^\d+$/.test(ticketId || '') && (action === 'comment' || action === 'close')) {
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 10000) : '';
    try {
      const email = await resolveZammadEmail(user.upn);
      if (action === 'comment') {
        if (!comment) {
          context.res = { status: 400, body: 'Missing comment' };
          return;
        }
        await addCommentToTicket(ticketId, comment, email, []);
        context.res = { status: 200, body: 'Comment added' };
      } else {
        if (comment) await addCommentToTicket(ticketId, comment, email, []);
        await closeTicket(ticketId, email);
        context.res = { status: 200, body: 'Ticket closed' };
      }
    } catch (err) {
      const status = err.response?.status;
      context.log.error(`api-tickets ${action} #${ticketId} falló (${status || 'sin status'}):`, err.message);
      context.res = (status === 403 || status === 404)
        ? { status: 404, body: 'Ticket not found' }
        : { status: 500, body: `Failed to ${action} ticket` };
    }
    return;
  }

  context.res = { status: 400, body: 'Invalid request' };
};
