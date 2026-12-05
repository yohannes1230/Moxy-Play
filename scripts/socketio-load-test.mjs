#!/usr/bin/env node
/**
 * Repeatable Socket.IO Load & Concurrency Probe (Staged Pre-Hosting Harness)
 * Usage: node scripts/socketio-load-test.mjs --url http://127.0.0.1:3000 --clients 20
 * Note: Never run large load tests against production.
 */
import { io } from 'socket.io-client';

function parseArg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const targetUrl = parseArg('url', process.env.LOAD_TEST_URL || 'http://127.0.0.1:3000');
const clientCount = Math.max(1, Number(parseArg('clients', '20')) || 20);
const timeoutMs = Math.max(1000, Number(parseArg('timeoutMs', '10000')) || 10000);
const token = process.env.LOAD_TEST_JWT || '';

if (!token) {
  console.log(
    JSON.stringify({
      status: 'READY_FOR_TARGET',
      message:
        'Provide LOAD_TEST_JWT and --url <staging-api-url> to execute live Socket.IO concurrency probe.',
      targetUrl,
      clientCount,
      timeoutMs,
    })
  );
  process.exit(0);
}

const latencies = [];
let connected = 0;
let failed = 0;

await Promise.all(
  Array.from({ length: clientCount }, (_, i) => {
    return new Promise((resolve) => {
      const start = Date.now();
      const socket = io(targetUrl, {
        auth: { token },
        transports: ['websocket'],
        timeout: timeoutMs,
      });
      const timer = setTimeout(() => {
        failed++;
        socket.disconnect();
        resolve();
      }, timeoutMs);

      socket.on('connect', () => {
        clearTimeout(timer);
        connected++;
        latencies.push(Date.now() - start);
        socket.disconnect();
        resolve();
      });

      socket.on('connect_error', () => {
        clearTimeout(timer);
        failed++;
        socket.disconnect();
        resolve();
      });

      if (i < 0) resolve();
    });
  })
);

latencies.sort((a, b) => a - b);
const pct = (p) =>
  latencies.length === 0 ? 0 : latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))];

console.log(
  JSON.stringify({
    targetUrl,
    clientsRequested: clientCount,
    connected,
    failed,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    p99Ms: pct(0.99),
  })
);
process.exit(failed > 0 ? 1 : 0);
