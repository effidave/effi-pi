#!/usr/bin/env node
/**
 * billing-test.js - Test helper for pi billing tests
 *
 * Usage:
 *   billing-test.js snapshot <label>          - Save current billing state
 *   billing-test.js diff <label1> <label2>    - Compare two snapshots and display result
 *   billing-test.js check <label>             - Snapshot + diff against previous in one step
 *   billing-test.js list                      - List all snapshots
 */

import fs from 'fs';
import path from 'path';
import { Octokit } from '@octokit/core';

const SNAPSHOT_DIR = path.join(
  process.env.HOME || process.env.USERPROFILE,
  '.pi/agent/skills/copilot-billing/snapshots'
);

const token = process.env.GITHUB_PLAN_TOKEN;
const username = 'effidave';
const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();
const day = now.getDate();

const args = process.argv.slice(2);
const cmd = args[0];

function snapshotPath(label) {
  return path.join(SNAPSHOT_DIR, `${label}.json`);
}

async function fetchBilling() {
  if (!token) {
    console.error('Error: GITHUB_PLAN_TOKEN not set');
    process.exit(1);
  }
  const octokit = new Octokit({ auth: token });
  const response = await octokit.request(
    'GET /users/{username}/settings/billing/premium_request/usage',
    {
      username,
      month,
      year,
      day,
      headers: { 'X-GitHub-Api-Version': '2026-03-10' }
    }
  );
  return response.data;
}

function saveSnapshot(label, data) {
  const filepath = snapshotPath(label);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
  console.log(`✓ Snapshot saved: ${label}.json`);
  return filepath;
}

function loadSnapshot(label) {
  const filepath = snapshotPath(label);
  if (!fs.existsSync(filepath)) {
    console.error(`Error: snapshot "${label}" not found at ${filepath}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(filepath, 'utf-8'));
}

function showFullTable(data, label) {
  const sorted = [...data.usageItems]
    .filter(item => parseFloat(item.grossQuantity) > 0)
    .sort((a, b) => parseFloat(b.grossQuantity) - parseFloat(a.grossQuantity));

  const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
  console.log(`\n${label} - ${String(day).padStart(2,'0')} ${monthName} ${year} (@${username})`);

  let totalRequests = 0, totalBilled = 0;
  sorted.forEach(item => {
    const qty = parseFloat(item.grossQuantity);
    const net = parseFloat(item.netAmount);
    totalRequests += qty;
    totalBilled += net;
    console.log(`  ${item.model}: ${qty} requests, $${net.toFixed(2)}`);
  });
  console.log(`  TOTAL: ${totalRequests.toFixed(2)} requests, $${totalBilled.toFixed(2)}`);
}

function showDiff(label1, label2) {
  const before = loadSnapshot(label1);
  const after = loadSnapshot(label2);
  console.log(`\n── BEFORE (${label1}) ──`);
  showFullTable(before, 'BEFORE');
  console.log(`\n── AFTER (${label2}) ──`);
  showFullTable(after, 'AFTER');
  const models1 = {};
  const models2 = {};

  before.usageItems.forEach(item => {
    models1[item.model] = parseFloat(item.grossQuantity);
  });
  after.usageItems.forEach(item => {
    models2[item.model] = parseFloat(item.grossQuantity);
  });

  const allModels = new Set([...Object.keys(models1), ...Object.keys(models2)]);
  const changes = [];

  allModels.forEach(model => {
    const b = models1[model] || 0;
    const a = models2[model] || 0;
    const delta = a - b;
    if (delta !== 0) changes.push({ model, before: b, after: a, delta });
  });

  changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  console.log(`\nBilling diff: ${label1} → ${label2}`);
  console.log('━'.repeat(80));

  if (changes.length === 0) {
    console.log('No changes detected.');
  } else {
    console.log('Model'.padEnd(35) + 'Before'.padEnd(15) + 'After'.padEnd(15) + 'Δ');
    console.log('━'.repeat(80));
    changes.forEach(({ model, before, after, delta }) => {
      const sign = delta > 0 ? '+' : '';
      console.log(
        model.substring(0, 33).padEnd(35) +
        before.toFixed(2).padEnd(15) +
        after.toFixed(2).padEnd(15) +
        sign + delta.toFixed(2)
      );
    });
  }

  console.log('━'.repeat(80));
  console.log('');
}

function listSnapshots() {
  const files = fs.readdirSync(SNAPSHOT_DIR).filter(f => f.endsWith('.json')).sort();
  if (files.length === 0) {
    console.log('No snapshots found.');
  } else {
    console.log('\nSnapshots:');
    files.forEach(f => {
      const stat = fs.statSync(path.join(SNAPSHOT_DIR, f));
      console.log(`  ${f.replace('.json', '').padEnd(30)} ${stat.mtime.toISOString()}`);
    });
    console.log('');
  }
}

// --- Commands ---

if (cmd === 'snapshot') {
  const label = args[1];
  if (!label) { console.error('Usage: billing-test.js snapshot <label>'); process.exit(1); }
  const data = await fetchBilling();
  saveSnapshot(label, data);

} else if (cmd === 'diff') {
  const [, label1, label2] = args;
  if (!label1 || !label2) { console.error('Usage: billing-test.js diff <label1> <label2>'); process.exit(1); }
  showDiff(label1, label2);

} else if (cmd === 'check') {
  // Snapshot current state, diff against previous, display result here in session
  const label = args[1];
  if (!label) { console.error('Usage: billing-test.js check <label>'); process.exit(1); }

  // Find the most recent existing snapshot to diff against
  const files = fs.readdirSync(SNAPSHOT_DIR).filter(f => f.endsWith('.json')).sort();
  const prevFile = files.length > 0 ? files[files.length - 1].replace('.json', '') : null;

  const data = await fetchBilling();
  saveSnapshot(label, data);

  if (prevFile && prevFile !== label) {
    showDiff(prevFile, label);
  } else {
    showFullTable(data, 'CURRENT');
    console.log('(No previous snapshot to compare against)');
  }

} else if (cmd === 'list') {
  listSnapshots();

} else {
  console.log('Usage:');
  console.log('  billing-test.js snapshot <label>            - Save current billing state');
  console.log('  billing-test.js diff <label1> <label2>      - Show full table + diff between two snapshots');
  console.log('  billing-test.js check <label>               - Snapshot + auto-diff against previous');
  console.log('  billing-test.js list                        - List all snapshots');
  console.log('');
  console.log('Test workflow:');
  console.log('  billing-test.js snapshot test-1-before');
  console.log('  pi --model claude-opus-4.7 "..."');
  console.log('  billing-test.js diff test-1-before test-1-after   # after snapshotting manually');
}
