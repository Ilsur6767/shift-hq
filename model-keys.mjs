import { modelProviders } from './office-identity.mjs';
import { fail } from './agents.mjs';
import { openSecret, sealSecret } from './secret-box.mjs';

export { modelProviders };

export function requireModelProvider(provider) {
  if (!modelProviders.includes(provider)) fail(400, 'Выбери Claude или OpenAI.');
}

const keyFormat = /^[!-~]{20,512}$/;
function validateModelKey(input) {
  const key = typeof input === 'string' ? input.trim() : '';
  if (!keyFormat.test(key)) fail(400, 'Проверь API-ключ провайдера. Вставь его целиком, без пробелов.');
  return key;
}

const credentialContext = (roomId, provider) => 'SHIFT HQ model key v1:' + roomId + ':' + provider;

export function createModelKeys(getEncryptionKey) {
  function encryptionKey() {
    try {
      const key = getEncryptionKey();
      return key?.length === 32 ? key : null;
    } catch {
      return null;
    }
  }

  function protect(roomId, provider, input) {
    requireModelProvider(provider);
    const value = validateModelKey(input);
    const key = encryptionKey();
    if (!key) fail(503, 'На сервере офиса не настроено шифрование ключей.');
    return sealSecret(value, key, credentialContext(roomId, provider));
  }

  function read(roomId, room, provider) {
    const saved = room.modelKeys?.[provider];
    if (typeof saved !== 'string') return null;
    const key = encryptionKey();
    if (!key) return null;
    try {
      const value = openSecret(saved, key, credentialContext(roomId, provider));
      return keyFormat.test(value) ? value : null;
    } catch {
      return null;
    }
  }

  return { protect, read, available: () => Boolean(encryptionKey()) };
}
