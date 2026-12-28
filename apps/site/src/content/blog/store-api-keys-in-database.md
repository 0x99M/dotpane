---
title: 'How to store API keys in a database: hash or encrypt'
description: 'Keys you issue: hash them. Keys you must send on: encrypt them, with envelope encryption and AES-256-GCM. Both, with Node code and the mistakes to avoid.'
date: 2026-11-22
updated: 2026-12-08
summary: Two different problems with two different answers. Hashing the keys you issue, and envelope encryption for the keys you hold for someone else.
tag: Engineering
related:
  - /blog/hide-api-key-frontend-javascript
  - /docs/keys
  - /security
---

“How should I store API keys?” has two answers, because it is two questions.

- **Keys you issue.** Your users call your API with them. You only ever need to check that a key someone presents is one you issued. **Hash them.**
- **Keys you hold for someone else.** A user gives you their Stripe, OpenAI or GitHub key so your server can call that service for them. You have to send the real value, so you must be able to read it back. **Encrypt them**, and keep the encryption key somewhere other than the database.

Storing either kind in plain text means one database leak, one stray backup or one over-broad admin query gives every key away.

## Keys you issue: store a hash

Treat an API key like a password you generated yourself. Make it from a cryptographically secure random source, show it to the user once, and store only a hash.

A fast hash such as SHA-256 is enough here, unlike for passwords. Password hashes like bcrypt and Argon2 are slow on purpose, because people pick passwords an attacker can guess. Nobody can guess 32 random bytes, so there is nothing for a slow hash to protect against, and a fast one lets you look the key up directly by its hash on every request.

```js
import { createHash, randomBytes } from 'node:crypto';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function newApiKey() {
  // A prefix makes your keys recognisable in logs and to secret scanners.
  const key = `acme_${randomBytes(32).toString('base64url')}`;
  return {
    key, // show this once, never store it
    hash: sha256(key), // store this, with a unique index
    prefix: key.slice(0, 12), // store this too, to show in a list of keys
  };
}

// On each request: find the row whose hash is sha256(presentedKey).
```

Store the prefix so the user can tell their keys apart in a list, and a name and a last-used date so they know which one to revoke. If someone loses a key, they make a new one: you can’t show it again, and that is the point. Dotpane stores the tokens AI agents use this way: as SHA-256 hashes, never the tokens themselves.

## Keys you hold for someone else: encrypt them

Here you need the plaintext back, so a hash won’t do. The common first attempt is one AES key in an environment variable that encrypts every value. It is better than plain text, but weak in three ways:

- **The key sits next to the data.** Whatever can read your app’s environment, such as a leaked deploy log, a debug endpoint or a compromised server, usually has database access as well.
- **Rotation means re-encrypting everything.** Changing that key touches every row at once, so in practice nobody changes it.
- **Deletion is only as good as your backups.** A deleted row is still readable in every backup made before it.

Envelope encryption fixes all three.

## Envelope encryption

AWS’s definition is a good one: encrypt the data with a data key, then encrypt the data key under another key. That other key, the key-encryption key, lives in a key management service (KMS) and never leaves it. Your server sends the KMS a data key and gets back a wrapped (encrypted) copy, and later sends the wrapped copy and gets the data key back.

Why not send every value to the KMS? A KMS is a network call away, it limits each request (AWS KMS encrypts at most 4,096 bytes at a time), and it is often billed per request. With envelope encryption the KMS only ever sees the small data keys. The values themselves are encrypted on your own server.

What you store:

<div class="table">
<table>
<thead><tr><th scope="col">Where</th><th scope="col">What</th></tr></thead>
<tbody>
<tr><th scope="row">With the user (or tenant)</th><td>The wrapped data key, and the id of the KMS key that wrapped it.</td></tr>
<tr><th scope="row">With each secret</th><td>The ciphertext, its random IV and its authentication tag.</td></tr>
<tr><th scope="row">In the KMS only</th><td>The key-encryption key.</td></tr>
</tbody>
</table>
</div>

A copy of your database alone is now useless: every data key in it is wrapped, and unwrapping one needs the KMS, with its own credentials, access rules and audit log.

You can run this with a cloud KMS (AWS KMS, Google Cloud KMS, Azure Key Vault) or self-host one: HashiCorp Vault and OpenBao have a transit engine for exactly this, and Infisical has a KMS API. Dotpane runs its own key service, apart from its database.

## One data key per user, or per value

Either works. One data key per value means one KMS call for each value you read, unless you cache. One per user means one KMS call per user, and lets you delete a user’s keys in one step, below. Dotpane gives each user one data key, made from 32 random bytes when they save their first secret.

Don’t share one data key across all users. Apart from losing the per-user deletion, there is a hard limit: with random 96-bit IVs, NIST’s rules for AES-GCM (SP 800-38D, section 8.3) allow at most 2³² encryptions under one key. A key per user never comes near it.

## Encrypting a value with AES-256-GCM

AES-256-GCM encrypts and authenticates: a changed byte in the ciphertext, IV or tag makes decryption fail instead of returning garbage. Two rules matter:

- **A new random 12-byte IV for every encryption.** Reusing an IV with the same key in GCM is catastrophic: it leaks how the two plaintexts differ and lets an attacker forge messages that pass authentication.
- **Bind the ciphertext to its row with additional authenticated data (AAD).** Otherwise someone with write access to the database can copy one user’s encrypted key into another user’s row, and your server will decrypt it and use it for the wrong person. The AAD is not stored in the ciphertext; it has to match exactly when decrypting.

```js
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Ties a ciphertext to one user and one secret. Changing either makes decryption fail.
const aadFor = (userId, secretId) => Buffer.from(`myapp:secret:v1:${userId}:${secretId}`);

export function seal(dataKey, plaintext, userId, secretId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(aadFor(userId, secretId));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { iv, ciphertext, tag: cipher.getAuthTag() };
}

export function open(dataKey, { iv, ciphertext, tag }, userId, secretId) {
  // authTagLength makes a shortened tag fail instead of being accepted.
  const decipher = createDecipheriv('aes-256-gcm', dataKey, iv, { authTagLength: 16 });
  decipher.setAAD(aadFor(userId, secretId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
```

`dataKey` is the 32-byte key you got back from the KMS. Generate the secret’s id before encrypting, since it is part of the AAD. The `v1` lets you change the format later without guessing which rows use which.

## Caching, rotation and deletion

**Caching.** Unwrapping on every request adds a KMS round trip to each one. Keep unwrapped data keys in memory for a short time, never in Redis or on disk. Dotpane keeps up to 1,000 of them for at most five minutes, and clears a user’s entry when their secrets change or their account is deleted.

**Rotation.** Rotate the key-encryption key in the KMS; KMSs keep the old versions, so existing wrapped keys still unwrap. Then rewrap: unwrap each data key and wrap it again under the new version. Only the small wrapped keys change, never the encrypted values. Unwrap each new wrapped key once more and compare it with the original before saving it, so a bad rewrap can’t lose anyone’s secrets.

**Deletion.** Delete a user’s wrapped data key and every value encrypted under it becomes unreadable, wherever copies of the ciphertext remain. Be honest about backups, though: a backup taken before the deletion still holds the wrapped key, and someone with that backup and access to the KMS could still read it. The values are only truly gone when those backups expire.

## Around the storage

Encryption at rest is one layer. The others decide whether it matters:

- **Write-only.** Once saved, no API returns the value. Show a hint instead, such as the first and last four characters for a long key.
- **Never in logs or errors.** Redact request headers and bodies in your logger, and never put a value in an exception message.
- **Decrypted only where it is used,** on the server, for the call that needs it, and never sent to the browser. [How to hide an API key in frontend JavaScript](/blog/hide-api-key-frontend-javascript) covers why.
- **Limited to its own host.** If a key is for `api.stripe.com`, refuse to send it anywhere else, so a bug or a malicious request can’t send it to an attacker’s server.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

The keys you store in Dotpane are kept this way. Each is encrypted with AES-256-GCM under a data key of your own, and a separate key service wraps that data key. Each value is bound to its row. It is decrypted only on the server, for the call that uses it, and sent only to the hosts you allowed.

[How Dotpane stores your keys](/docs/keys) · [How Dotpane is secured](/security)

</aside>
