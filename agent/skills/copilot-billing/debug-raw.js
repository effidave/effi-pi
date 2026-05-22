import { Octokit } from '@octokit/core';

const token = process.env.GITHUB_PLAN_TOKEN;
if (!token) {
  console.error('Error: GITHUB_PLAN_TOKEN not set');
  process.exit(1);
}

const octokit = new Octokit({ auth: token });

async function getUsage() {
  try {
    const response = await octokit.request(
      'GET /users/{username}/settings/billing/premium_request/usage',
      {
        username: 'effidave',
        month: new Date().getMonth() + 1,
        year: new Date().getFullYear(),
        headers: {
          'X-GitHub-Api-Version': '2026-03-10'
        }
      }
    );
    
    console.log('Raw API Response:\n');
    console.log(JSON.stringify(response.data, null, 2));
    
    // Show first item in detail
    if (response.data.usageItems && response.data.usageItems.length > 0) {
      console.log('\n\nFirst item keys:');
      console.log(Object.keys(response.data.usageItems[0]));
    }
  } catch (error) {
    console.error('Error:', error.message);
    if (error.response?.data) {
      console.error(JSON.stringify(error.response.data, null, 2));
    }
  }
}

getUsage();
