// Autenticador de mentira para os testes das passkeys: faz o papel do celular (chave P-256, contador, digital
// sempre "conferida") e monta as respostas como o navegador entrega, sem aparelho nem navegador.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoBase64URL, isoCBOR } from '@simplewebauthn/server/helpers';

const sha = (data) => createHash('sha256').update(data).digest();
const b64 = (buf) => isoBase64URL.fromBuffer(new Uint8Array(buf));
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

export function fakeAuthenticator({ rpId, origin }) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = randomBytes(16);
  let counter = 0;
  let userHandle = null;
  const flags = (extra) => 0x01 | 0x04 | extra; // presença e verificação (digital/PIN)
  const clientData = (type, challenge, at = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: at, crossOrigin: false }));

  return {
    id: b64(credId),
    /** Resposta ao navigator.credentials.create() */
    register(options, { at = origin } = {}) {
      userHandle = options.user.id;
      const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, isoBase64URL.toBuffer(jwk.x)], [-3, isoBase64URL.toBuffer(jwk.y)]]);
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([
        sha(rpId), Buffer.from([flags(0x40)]), u32(counter), Buffer.alloc(16), len, credId, Buffer.from(isoCBOR.encode(cose)),
      ]);
      const attestation = isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]));
      return JSON.stringify({
        id: b64(credId),
        rawId: b64(credId),
        type: 'public-key',
        response: { clientDataJSON: b64(clientData('webauthn.create', options.challenge, at)), attestationObject: b64(attestation), transports: ['internal'] },
        clientExtensionResults: {},
      });
    },
    /** Resposta ao navigator.credentials.get() */
    assert(options, { at = origin, replayCounter = false } = {}) {
      if (!replayCounter) counter += 1;
      const authData = Buffer.concat([sha(rpId), Buffer.from([flags(0)]), u32(counter)]);
      const cd = clientData('webauthn.get', options.challenge, at);
      const signature = sign('sha256', Buffer.concat([authData, sha(cd)]), privateKey);
      return JSON.stringify({
        id: b64(credId),
        rawId: b64(credId),
        type: 'public-key',
        response: { clientDataJSON: b64(cd), authenticatorData: b64(authData), signature: b64(signature), userHandle },
        clientExtensionResults: {},
      });
    },
  };
}
