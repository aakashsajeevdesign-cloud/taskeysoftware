const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createSecureStore } = require('./secure-store.cjs')

test('secure storage encrypts workspace data and requires the password', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plana-secure-store-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))

  const filePath = path.join(directory, 'secure-data.enc')
  const store = createSecureStore(filePath)
  const original = { tasks: [{ title: 'Private task' }], transactions: [] }

  assert.equal((await store.status()).configured, false)
  await assert.rejects(store.initialize('short', original), /12 characters/)
  await store.initialize('correct horse battery staple', original)
  assert.equal((await store.status()).configured, true)

  const encryptedFile = await fs.readFile(filePath, 'utf8')
  assert.equal(encryptedFile.includes('Private task'), false)
  await assert.rejects(store.unlock('incorrect password'), /Incorrect password/)
  assert.deepEqual(await store.unlock('correct horse battery staple'), original)

  const updated = { tasks: [{ title: 'Updated private task' }], transactions: [] }
  await store.save('correct horse battery staple', updated)
  assert.deepEqual(await store.unlock('correct horse battery staple'), updated)
})
