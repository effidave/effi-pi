#!/usr/bin/env node

import { Octokit } from '@octokit/core';

// Parse arguments
const args = process.argv.slice(2);
let username = 'effidave'; // Default to current user
let month = new Date().getMonth() + 1;
let year = new Date().getFullYear();
let dayMode = false; // Flag for daily breakdown
let jsonMode = false; // Flag for raw JSON output

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--user') {
    username = args[++i];
  } else if (args[i] === '--month') {
    month = parseInt(args[++i], 10);
  } else if (args[i] === '--year') {
    year = parseInt(args[++i], 10);
  } else if (args[i] === '--daily') {
    dayMode = true;
  } else if (args[i] === '--json') {
    jsonMode = true;
  } else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Usage: usage.js [--user USERNAME] [--month N] [--year YYYY] [--daily] [--json]');
    console.log('');
    console.log('Options:');
    console.log('  --user USERNAME    GitHub username (default: effidave)');
    console.log('  --month N          Month 1-12 (default: current month)');
    console.log('  --year YYYY        Year (default: current year)');
    console.log('  --daily            Show daily breakdown for the month');
    console.log('  --json             Output raw JSON (no formatting)');
    console.log('  --help             Show help');
    process.exit(0);
  }
}

const token = process.env.GITHUB_PLAN_TOKEN;
if (!token) {
  console.error('Error: GITHUB_PLAN_TOKEN environment variable not set');
  console.error('');
  console.error('To set it, add your fine-grained personal access token:');
  console.error('  export GITHUB_PLAN_TOKEN="your-token-here"');
  process.exit(1);
}

const octokit = new Octokit({
  auth: token
});

// Helper: get number of days in a month
function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

async function getUsageForDay(day) {
  try {
    const response = await octokit.request(
      'GET /users/{username}/settings/billing/premium_request/usage',
      {
        username: username,
        month: month,
        year: year,
        day: day,
        headers: {
          'X-GitHub-Api-Version': '2026-03-10'
        }
      }
    );
    return response.data;
  } catch (error) {
    if (error.status === 404) {
      // No data for this day
      return null;
    }
    throw error;
  }
}

async function getMonthlyUsage() {
  try {
    const response = await octokit.request(
      'GET /users/{username}/settings/billing/premium_request/usage',
      {
        username: username,
        month: month,
        year: year,
        headers: {
          'X-GitHub-Api-Version': '2026-03-10'
        }
      }
    );
    return response.data;
  } catch (error) {
    if (error.status === 403) {
      console.error('Error: Access denied (403)');
      console.error('');
      console.error('Your GITHUB_PLAN_TOKEN may not have the required permissions.');
      console.error('You need a fine-grained personal access token with:');
      console.error('  - User permissions: "Plan" (read-only)');
      console.error('');
      console.error('To create one: https://github.com/settings/tokens?type=beta');
    } else if (error.status === 404) {
      console.error('Error: User or endpoint not found (404)');
      console.error('');
      console.error('Make sure the username is correct: ' + username);
    } else {
      console.error(`Error: ${error.message}`);
      if (error.status) {
        console.error(`Status: ${error.status}`);
      }
    }
    process.exit(1);
  }
}

async function getDailyUsage() {
  const daysInMonth = getDaysInMonth(year, month);
  const dailyData = [];
  
  console.log(`\nFetching daily usage for ${year}-${String(month).padStart(2, '0')}...`);
  
  for (let day = 1; day <= daysInMonth; day++) {
    process.stdout.write(`  Day ${String(day).padStart(2, '0')}: `);
    const data = await getUsageForDay(day);
    if (data && data.usageItems && data.usageItems.length > 0) {
      const dayTotal = data.usageItems.reduce((sum, item) => sum + (parseFloat(item.netAmount) || 0), 0);
      dailyData.push({ day, data, total: dayTotal });
      console.log(`$${dayTotal.toFixed(2)}`);
    } else {
      console.log('no data');
    }
  }
  
  displayDailyUsage(dailyData);
}

function displayDailyUsage(dailyData) {
  const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
  console.log(`\n\nCopilot Premium Request Usage - Daily Breakdown ${monthName} ${year} (@${username})\n`);
  
  if (dailyData.length === 0) {
    console.log('No usage data available for this period.\n');
    return;
  }
  
  // Show daily summary
  console.log('Daily Totals:');
  console.log('━'.repeat(50));
  console.log('Date'.padEnd(15) + 'Requests'.padEnd(15) + 'Billed Amount'.padEnd(20));
  console.log('━'.repeat(50));
  
  let totalRequests = 0;
  let totalBilled = 0;
  
  dailyData.forEach(({ day, data, total }) => {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const requests = data.usageItems.reduce((sum, item) => sum + (parseFloat(item.grossQuantity) || 0), 0);
    console.log(
      date.padEnd(15) +
      requests.toFixed(2).padEnd(15) +
      total.toFixed(2).padEnd(20)
    );
    totalRequests += requests;
    totalBilled += total;
  });
  
  console.log('━'.repeat(50));
  console.log(
    'TOTAL'.padEnd(15) +
    totalRequests.toFixed(2).padEnd(15) +
    totalBilled.toFixed(2).padEnd(20)
  );
  console.log('━'.repeat(50));
  console.log();
  
  // Show model breakdown across all days
  console.log('\nModel Usage Across All Days:');
  console.log('━'.repeat(130));
  console.log('Model'.padEnd(30) + 'SKU'.padEnd(30) + 'Requests'.padEnd(12) + 'Price/Req'.padEnd(12) + 'Gross Amount'.padEnd(15) + 'Discount'.padEnd(12) + 'Billed Amount');
  console.log('━'.repeat(130));
  
  const modelMap = new Map();
  
  // Aggregate by model
  dailyData.forEach(({ data }) => {
    data.usageItems.forEach(item => {
      const key = item.model || 'Unknown';
      if (!modelMap.has(key)) {
        modelMap.set(key, {
          sku: item.sku || item.product,
          grossQuantity: 0,
          pricePerUnit: item.pricePerUnit,
          grossAmount: 0,
          discountAmount: 0,
          netAmount: 0
        });
      }
      const entry = modelMap.get(key);
      entry.grossQuantity += parseFloat(item.grossQuantity || 0);
      entry.grossAmount += parseFloat(item.grossAmount || 0);
      entry.discountAmount += parseFloat(item.discountAmount || 0);
      entry.netAmount += parseFloat(item.netAmount || 0);
    });
  });
  
  // Sort by netAmount descending
  const sorted = Array.from(modelMap.entries()).sort((a, b) => b[1].netAmount - a[1].netAmount);
  
  let totalGross = 0;
  let totalDiscount = 0;
  let totalNet = 0;
  
  sorted.forEach(([model, data]) => {
    const modelName = model.substring(0, 28);
    const sku = data.sku.substring(0, 28);
    const requests = data.grossQuantity.toFixed(2);
    const price = `$${data.pricePerUnit.toFixed(4)}`;
    const gross = `$${data.grossAmount.toFixed(2)}`;
    const discount = `$${data.discountAmount.toFixed(2)}`;
    const billed = `$${data.netAmount.toFixed(2)}`;
    
    console.log(
      modelName.padEnd(30) +
      sku.padEnd(30) +
      requests.padEnd(12) +
      price.padEnd(12) +
      gross.padEnd(15) +
      discount.padEnd(12) +
      billed
    );
    
    totalGross += data.grossAmount;
    totalDiscount += data.discountAmount;
    totalNet += data.netAmount;
  });
  
  console.log('━'.repeat(130));
  console.log(
    'TOTAL'.padEnd(30) +
    ''.padEnd(30) +
    ''.padEnd(12) +
    ''.padEnd(12) +
    `$${totalGross.toFixed(2)}`.padEnd(15) +
    `-$${totalDiscount.toFixed(2)}`.padEnd(12) +
    `$${totalNet.toFixed(2)}`
  );
  console.log('━'.repeat(130));
  console.log();
}

function displayMonthlyUsage(data) {
  const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
  console.log(`\nCopilot Premium Request Usage - ${monthName} ${year} (@${username})\n`);
  
  if (!data.usageItems || data.usageItems.length === 0) {
    console.log('No usage data available for this period.\n');
    return;
  }
  
  // Print header
  console.log('━'.repeat(130));
  console.log('Model'.padEnd(30) + 'SKU'.padEnd(30) + 'Requests'.padEnd(12) + 'Price/Req'.padEnd(12) + 'Gross Amount'.padEnd(15) + 'Discount'.padEnd(12) + 'Billed Amount');
  console.log('━'.repeat(130));
  
  // Print rows sorted by grossQuantity descending
  const sorted = [...data.usageItems].sort((a, b) => parseFloat(b.grossQuantity || 0) - parseFloat(a.grossQuantity || 0));
  
  let totalGross = 0;
  let totalBilled = 0;
  let totalDiscount = 0;
  
  sorted.forEach(item => {
    const model = (item.model || 'Unknown').substring(0, 28);
    const sku = (item.sku || item.product || '').substring(0, 28);
    const units = parseFloat(item.grossQuantity || 0).toFixed(2);
    const price = `$${parseFloat(item.pricePerUnit || 0).toFixed(4)}`;
    const gross = `$${parseFloat(item.grossAmount || 0).toFixed(2)}`;
    const discount = `$${parseFloat(item.discountAmount || 0).toFixed(2)}`;
    const billed = `$${parseFloat(item.netAmount || 0).toFixed(2)}`;
    
    console.log(
      model.padEnd(30) +
      sku.padEnd(30) +
      units.padEnd(12) +
      price.padEnd(12) +
      gross.padEnd(15) +
      discount.padEnd(12) +
      billed
    );
    
    totalGross += parseFloat(item.grossAmount || 0);
    totalBilled += parseFloat(item.netAmount || 0);
    totalDiscount += parseFloat(item.discountAmount || 0);
  });
  
  console.log('━'.repeat(130));
  console.log(
    'TOTAL'.padEnd(30) +
    ''.padEnd(30) +
    ''.padEnd(12) +
    ''.padEnd(12) +
    `$${totalGross.toFixed(2)}`.padEnd(15) +
    `-$${totalDiscount.toFixed(2)}`.padEnd(12) +
    `$${totalBilled.toFixed(2)}`
  );
  console.log('━'.repeat(130));
  console.log();
}

async function main() {
  if (jsonMode) {
    // Just output raw JSON, no formatting
    const data = await getMonthlyUsage();
    console.log(JSON.stringify(data, null, 2));
  } else if (dayMode) {
    await getDailyUsage();
  } else {
    const data = await getMonthlyUsage();
    displayMonthlyUsage(data);
  }
}

main();
