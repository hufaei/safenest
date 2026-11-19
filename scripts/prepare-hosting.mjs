import { readFileSync, writeFileSync } from 'node:fs';

const site = process.argv[2];
if (!site || !/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/.test(site)) {
  throw new Error('Provide a Firebase Hosting site ID.');
}
const appOrigin = `https://${site}.web.app`;
const attestationOrigin = `https://${site}.firebaseapp.com`;
const config = JSON.parse(readFileSync('firebase.json', 'utf8'));
config.hosting.site = site;
config.hosting.headers.find(rule => rule.source === '/attestation.html').headers[0].value = `frame-ancestors ${appOrigin}`;
writeFileSync('.firebase.hosting.generated.json', JSON.stringify(config, null, 2) + '\n');
process.stdout.write(`VITE_SAFENEST_APP_ORIGIN=${appOrigin}\nVITE_APPCHECK_ATTESTATION_ORIGIN=${attestationOrigin}\n`);
