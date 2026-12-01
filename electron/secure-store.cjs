const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')

const scrypt = promisify(crypto.scrypt)
const FORMAT_VERSION = 1
const KEY_LENGTH = 32
const MAX_DATA_BYTES = 32 * 1024 * 1024

function assertPassword(password, requireLength = false) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 1024) {
    throw new Error('Enter a valid password.')
  }
  if (requireLength && password.length < 12) {
    throw new Error('Choose a password with at least 12 characters.')
  }
}

function assertPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Workspace data must be an object.')
  }
  const serialized = JSON.stringify(payload)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_DATA_BYTES) {
    throw new Error('Workspace data exceeds the local storage limit.')
  }
  return serialized
}

async function deriveKey(password, salt) {
  return scrypt(password, salt, KEY_LENGTH, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 128 * 1024 * 1024,
  })
}

function encrypt(serialized, key, salt) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(serialized, 'utf8'), cipher.final()])
  return {
    version: FORMAT_VERSION,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
}

function parseEnvelope(raw) {
  let envelope
  try {
    envelope = JSON.parse(raw)
  } catch {
    throw new Error('The encrypted data file is damaged or unreadable.')
  }
  if (
    envelope?.version !== FORMAT_VERSION ||
    typeof envelope.salt !== 'string' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.tag !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('The encrypted data file has an unsupported format.')
  }
  return envelope
}

async function decryptEnvelope(envelope, password) {
  const salt = Buffer.from(envelope.salt, 'base64')
  const iv = Buffer.from(envelope.iv, 'base64')
  const tag = Buffer.from(envelope.tag, 'base64')
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64')
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length > MAX_DATA_BYTES) {
    throw new Error('The encrypted data file has invalid contents.')
  }

  const key = await deriveKey(password, salt)
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    return { key, plaintext }
  } catch {
    throw new Error('Incorrect password or encrypted data is damaged.')
  }
}

function createSecureStore(filePath) {
  async function readEnvelope() {
    let raw
    try {
      raw = await fs.readFile(filePath, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('No encrypted data file exists yet.')
      throw error
    }
    return parseEnvelope(raw)
  }

  async function writeEnvelope(envelope) {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`
    try {
      await fs.writeFile(temporaryPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporaryPath, filePath)
    } catch (error) {
      await fs.rm(temporaryPath, { force: true })
      throw error
    }
  }

  return {
    async status() {
      try {
        await fs.access(filePath)
        return { configured: true, location: filePath }
      } catch (error) {
        if (error.code === 'ENOENT') return { configured: false, location: filePath }
        throw error
      }
    },

    async initialize(password, payload) {
      assertPassword(password, true)
      const { configured } = await this.status()
      if (configured) throw new Error('Encrypted storage is already initialized.')
      const serialized = assertPayload(payload)
      const salt = crypto.randomBytes(16)
      const key = await deriveKey(password, salt)
      await writeEnvelope(encrypt(serialized, key, salt))
    },

    async unlock(password) {
      assertPassword(password)
      const envelope = await readEnvelope()
      const { plaintext } = await decryptEnvelope(envelope, password)
      let payload
      try {
        payload = JSON.parse(plaintext)
      } catch {
        throw new Error('Decrypted workspace data is damaged.')
      }
      assertPayload(payload)
      return payload
    },

    async save(password, payload) {
      assertPassword(password)
      const envelope = await readEnvelope()
      const { key } = await decryptEnvelope(envelope, password)
      const serialized = assertPayload(payload)
      await writeEnvelope(encrypt(serialized, key, Buffer.from(envelope.salt, 'base64')))
    },
  }
}

module.exports = { createSecureStore }
