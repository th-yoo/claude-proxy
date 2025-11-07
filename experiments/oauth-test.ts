/**
 * OAuth Verification Test
 *
 * Purpose: Verify if Claude Agent SDK can perform OAuth authentication
 *
 * This script tests:
 * 1. Can we inspect Agent SDK exports for OAuth functionality?
 * 2. Does the SDK automatically handle token refresh?
 * 3. How does the SDK use credentials from disk?
 */

import { inspect } from 'util';

async function main() {
  console.log('='.repeat(80));
  console.log('OAuth Verification Test for Claude Agent SDK');
  console.log('='.repeat(80));
  console.log('');

  // Test 1: Inspect Agent SDK Exports
  console.log('Test 1: Inspecting Claude Agent SDK exports...');
  console.log('-'.repeat(80));

  try {
    const sdk = await import('@anthropic-ai/claude-agent-sdk');

    console.log('Available exports from @anthropic-ai/claude-agent-sdk:');
    console.log(Object.keys(sdk));
    console.log('');

    // Check for OAuth-related exports
    const oauthExports = Object.keys(sdk).filter(key =>
      key.toLowerCase().includes('oauth') ||
      key.toLowerCase().includes('auth') ||
      key.toLowerCase().includes('credential') ||
      key.toLowerCase().includes('token')
    );

    if (oauthExports.length > 0) {
      console.log('✅ Found potential OAuth-related exports:');
      oauthExports.forEach(exp => {
        console.log(`   - ${exp}`);
        const exportedItem = sdk[exp];
        if (typeof exportedItem === 'function') {
          console.log(`     Type: Function`);
          console.log(`     Signature: ${exportedItem.toString().split('\n')[0]}`);
        } else if (typeof exportedItem === 'object') {
          console.log(`     Type: Object`);
          console.log(`     Properties: ${Object.keys(exportedItem).join(', ')}`);
        } else {
          console.log(`     Type: ${typeof exportedItem}`);
        }
      });
    } else {
      console.log('❌ No OAuth-related exports found in SDK');
      console.log('   This suggests Agent SDK does NOT expose OAuth functionality');
    }
    console.log('');

    // Check the main query function
    if (sdk.query) {
      console.log('✅ Found query() function');
      console.log(`   Function signature: ${sdk.query.toString().split('\n').slice(0, 5).join('\n   ')}`);
      console.log('');
    }

    // Check the Options type
    if (sdk.Options) {
      console.log('Found Options type/interface:');
      console.log(inspect(sdk.Options, { depth: 2 }));
      console.log('');
    }

  } catch (error) {
    console.error('❌ Failed to import Claude Agent SDK:', error);
    process.exit(1);
  }

  // Test 2: Check How SDK Uses Credentials
  console.log('Test 2: How does SDK access credentials?');
  console.log('-'.repeat(80));

  try {
    const { CredentialManager } = await import('../src/auth/credential-manager.js');

    const credMgr = new CredentialManager();
    const credentials = await credMgr.discoverCredentials();

    if (!credentials) {
      console.log('⚠️  No credentials found on disk');
      console.log('   Run: claude /login');
      console.log('');
    } else {
      console.log('✅ Found credentials on disk');
      console.log(`   Access token length: ${credentials.claudeAiOauth.accessToken.length} chars`);
      console.log(`   Has refresh token: ${!!credentials.claudeAiOauth.refreshToken}`);
      console.log(`   Has expiration: ${!!credentials.claudeAiOauth.expiresAt}`);

      if (credentials.claudeAiOauth.expiresAt) {
        const expiresAt = new Date(credentials.claudeAiOauth.expiresAt);
        const now = new Date();
        const expiresInMs = expiresAt.getTime() - now.getTime();
        const expiresInMin = Math.floor(expiresInMs / 1000 / 60);

        console.log(`   Expires at: ${expiresAt.toISOString()}`);
        console.log(`   Expires in: ${expiresInMin} minutes`);

        if (expiresInMs < 0) {
          console.log('   ⚠️  TOKEN IS EXPIRED!');
        } else if (expiresInMin < 5) {
          console.log('   ⚠️  TOKEN EXPIRES SOON (< 5 minutes)');
        }
      }
      console.log('');
    }
  } catch (error) {
    console.error('❌ Failed to load credentials:', error);
  }

  // Test 3: Test Agent SDK Query with Current Token
  console.log('Test 3: Testing Agent SDK query() function...');
  console.log('-'.repeat(80));

  try {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const { CredentialManager } = await import('../src/auth/credential-manager.js');

    const credMgr = new CredentialManager();
    const isAuthenticated = await credMgr.isAuthenticated();

    if (!isAuthenticated) {
      console.log('❌ Not authenticated. Cannot test query() function.');
      console.log('   Run: claude /login');
      console.log('');
    } else {
      console.log('✅ Authenticated. Testing query()...');
      console.log('   Sending test message: "What is 2+2?"');
      console.log('');

      const queryResult = query({
        prompt: 'What is 2+2? Answer in one word.',
        options: {
          model: 'claude-sonnet-4-5',
          maxTokens: 50,
        },
      });

      console.log('   Waiting for response...');
      let responseReceived = false;

      for await (const msg of queryResult) {
        if (!responseReceived) {
          console.log(`   ✅ Received response from Claude Agent SDK`);
          console.log(`      Message type: ${msg.type}`);
          if (msg.content) {
            console.log(`      Content: ${JSON.stringify(msg.content).substring(0, 100)}...`);
          }
          responseReceived = true;
        }
      }

      if (responseReceived) {
        console.log('   ✅ Agent SDK successfully used credentials');
        console.log('   ℹ️  This suggests SDK handles token management internally');
      }
      console.log('');
    }
  } catch (error) {
    console.error('❌ Failed to test query() function:', error);
    console.log('');
  }

  // Test 4: Check if SDK Handles Token Expiration
  console.log('Test 4: Does SDK handle token expiration automatically?');
  console.log('-'.repeat(80));

  console.log('ℹ️  To test this properly, we would need to:');
  console.log('   1. Wait for token to expire (or manually set expiration)');
  console.log('   2. Make a request with expired token');
  console.log('   3. Observe if SDK refreshes automatically or throws error');
  console.log('');
  console.log('⚠️  This test requires the token-expiry-test.ts script');
  console.log('');

  // Summary
  console.log('='.repeat(80));
  console.log('Summary & Conclusions');
  console.log('='.repeat(80));

  console.log('');
  console.log('Based on the tests above:');
  console.log('');

  console.log('1. Agent SDK OAuth Capability:');
  console.log('   - Check if OAuth exports were found above');
  console.log('   - If NO: SDK does not expose OAuth functionality');
  console.log('   - If YES: SDK may handle OAuth internally');
  console.log('');

  console.log('2. Credential Usage:');
  console.log('   - SDK likely reads credentials from disk automatically');
  console.log('   - Credentials are in format: { claudeAiOauth: { accessToken, refreshToken, ... } }');
  console.log('');

  console.log('3. Token Refresh:');
  console.log('   - UNKNOWN: Need to test with expired token (see token-expiry-test.ts)');
  console.log('   - Hypothesis: SDK may NOT handle refresh (based on no OAuth exports)');
  console.log('   - If true: We MUST implement our own refresh logic');
  console.log('');

  console.log('Next Steps:');
  console.log('   1. Run: bun experiments/token-expiry-test.ts');
  console.log('   2. Document findings in: docs/oauth-findings.md');
  console.log('   3. Decide: Use SDK OAuth OR manual refresh');
  console.log('');
}

// Run the test
main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
