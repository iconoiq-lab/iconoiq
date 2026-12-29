import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Firestore refuses a transaction that reads after it wrote. createOrder read
// and updated product by product, so every order with two different products
// was sent to manual review with its stock untouched (found 2026-12-29).
test('createOrder reads every product before its first write', () => {
  const src = readFileSync('src/services/orderService.ts', 'utf8');
  const from = src.indexOf('await runTransaction(db, async (transaction) => {');
  assert.ok(from > 0, 'the order transaction is still here');
  const body = src.slice(from, src.indexOf('transaction.set(docRef', from));
  const lastRead = body.lastIndexOf('transaction.get(');
  const firstWrite = body.indexOf('transaction.update(');
  assert.ok(lastRead > 0 && firstWrite > 0);
  assert.ok(lastRead < firstWrite, 'a read comes after a write');
  // The read is not inside the loop that writes.
  assert.ok(body.lastIndexOf('for (', firstWrite) > lastRead, 'products are read inside the writing loop');
});
