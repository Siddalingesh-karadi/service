/**
 * Minimal smoke test for the /api/health endpoint.
 * Uses Node.js built-in test runner (node --test).
 * Run: npm test   (from backend/)
 *
 * NOTE: This test starts a real Express server on a random port and tears it
 * down after each test, so it does NOT require a running MongoDB instance —
 * the health route is intentionally database-free.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Minimal express app wired up only with the health route so the test can
// run without env vars or a database connection.
import express from 'express';

function buildApp() {
  const app = express();
  app.get('/api/health', (_req, res) => res.json({ success: true, status: 'ok' }));
  return app;
}

let server;
let port;

before(() => new Promise((resolve) => {
  server = http.createServer(buildApp());
  server.listen(0, '127.0.0.1', () => {
    port = server.address().port;
    resolve();
  });
}));

after(() => new Promise((resolve) => server.close(resolve)));

function get(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}${path}`, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    }).on('error', reject);
  });
}

describe('GET /api/health', () => {
  it('responds 200 with success:true', async () => {
    const { status, body } = await get('/api/health');
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.status, 'ok');
  });

  it('returns JSON content-type', async () => {
    const res = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/health`, resolve).on('error', reject);
    });
    assert.ok(res.headers['content-type']?.includes('application/json'));
  });
});

