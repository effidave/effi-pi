#!/usr/bin/env node

import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);

if (args.length < 2) {
  console.log('Usage: compare.js <before.json> <after.json>');
  console.log('');
  console.log('Compares two billing snapshots and shows request changes by model.');
  process.exit(1);
}

try {
  const before = JSON.parse(fs.readFileSync(args[0], 'utf-8'));
  const after = JSON.parse(fs.readFileSync(args[1], 'utf-8'));
  
  const models1 = {};
  const models2 = {};
  
  before.usageItems.forEach(item => {
    models1[item.model] = parseFloat(item.grossQuantity);
  });
  
  after.usageItems.forEach(item => {
    models2[item.model] = parseFloat(item.grossQuantity);
  });
  
  console.log('\nModel Request Changes:');
  console.log('━'.repeat(80));
  console.log('Model'.padEnd(35) + 'Before'.padEnd(15) + 'After'.padEnd(15) + 'Δ');
  console.log('━'.repeat(80));
  
  const allModels = new Set([...Object.keys(models1), ...Object.keys(models2)]);
  const changes = [];
  
  allModels.forEach(model => {
    const before_val = models1[model] || 0;
    const after_val = models2[model] || 0;
    const delta = after_val - before_val;
    
    if (delta !== 0) {
      changes.push({ model, before: before_val, after: after_val, delta });
    }
  });
  
  changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  
  changes.forEach(({ model, before, after, delta }) => {
    const sign = delta > 0 ? '+' : '';
    const modelName = model.substring(0, 33);
    console.log(
      modelName.padEnd(35) +
      before.toFixed(2).padEnd(15) +
      after.toFixed(2).padEnd(15) +
      sign + delta.toFixed(2)
    );
  });
  
  console.log('━'.repeat(80));
  console.log('');
  
} catch (err) {
  console.error('Error:', err.message);
  process.exit(1);
}
