// Bot Framework 4.23 (sin soporte) fija zod 3, que tiene una vulnerabilidad sin parche en 3.x.
// Con zod 4 lo único que le falta es `.nonstrict()`, equivalente a `.passthrough()`.
// Se borra al migrar el SDK. Falla a propósito si el SDK cambia: mejor romper el build que el bot.
const fs = require('fs');
const path = require('path');

const files = [
  'botbuilder/lib/teamsActivityHandler.js',
  'botbuilder/lib/setSpeakMiddleware.js',
  'botbuilder-core/lib/configurationBotFrameworkAuthentication.js',
  'botbuilder-core/lib/configurationServiceClientCredentialFactory.js',
];

for (const file of files) {
  const full = path.join(__dirname, '..', 'node_modules', file);
  const src = fs.readFileSync(full, 'utf8');
  if (src.includes('.nonstrict()')) {
    fs.writeFileSync(full, src.replaceAll('.nonstrict()', '.passthrough()'));
  } else if (!src.includes('.passthrough()')) {
    throw new Error(`${file} cambió: revisar scripts/patch-botframework.js`);
  }
}

require('botbuilder');
console.log('Bot Framework parchado para zod 4');
