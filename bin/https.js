const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const forge = require('node-forge');

const CERT_DIR = path.join(os.homedir(), '.proxy', 'certs');
const KEY_PATH = path.join(CERT_DIR, 'localhost-key.pem');
const CERT_PATH = path.join(CERT_DIR, 'localhost.pem');
const EXPIRY_BUFFER_DAYS = 7;

function checkMkcert() {
  try {
    execSync('which mkcert', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function isCertExpiringSoon(certPem) {
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    const expires = cert.validity.notAfter;
    const now = new Date();
    const diffMs = expires.getTime() - now.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    return diffDays < EXPIRY_BUFFER_DAYS;
  } catch {
    return true;
  }
}

function generateWithMkcert() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  try {
    execSync('mkcert -install', { stdio: 'pipe' });
  } catch {
    // mkcert -install may fail due to permissions, but cert generation still works
  }
  execSync(
    `mkcert -key-file "${KEY_PATH}" -cert-file "${CERT_PATH}" localhost 127.0.0.1 ::1`,
    { stdio: 'pipe' }
  );
}

function generateSelfSigned() {
  fs.mkdirSync(CERT_DIR, { recursive: true });

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();

  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + Date.now().toString(16);
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

  const attrs = [{ name: 'commonName', value: 'localhost' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);

  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: 'localhost' },
        { type: 7, ip: '127.0.0.1' },
        { type: 7, ip: '::1' },
      ],
    },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

  fs.writeFileSync(CERT_PATH, certPem);
  fs.writeFileSync(KEY_PATH, keyPem);
}

function ensureCertificates() {
  const certExists = fs.existsSync(CERT_PATH) && fs.existsSync(KEY_PATH);

  if (certExists) {
    const certPem = fs.readFileSync(CERT_PATH, 'utf8');
    if (!isCertExpiringSoon(certPem)) {
      return {
        key: fs.readFileSync(KEY_PATH, 'utf8'),
        cert: certPem,
      };
    }
  }

  if (checkMkcert()) {
    generateWithMkcert();
  } else {
    console.log('  [HTTPS] mkcert not found, using self-signed certificate (untrusted)');
    generateSelfSigned();
  }

  return {
    key: fs.readFileSync(KEY_PATH, 'utf8'),
    cert: fs.readFileSync(CERT_PATH, 'utf8'),
  };
}

module.exports = { ensureCertificates };
