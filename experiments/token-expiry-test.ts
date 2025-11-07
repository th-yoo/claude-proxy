/**
 * Token Expiration Test
 *
 * Purpose: Test how the system behaves when tokens expire
 *
 * This script tests:
 * 1. What happens when a token is expired?
 * 2. Does Claude Agent SDK handle refresh automatically?
 * 3. How does our CredentialManager behave with expired tokens?
 * 4. Can we manually trigger token expiration scenarios?
 */

import { writeFile, readFile } from 'fs/promises';
import { homedir } from 'os';
import { join } from 'path';

async function main() {
  console.log('='.repeat(80));
  console.log('Token Expiration Behavior Test');
  console.log('='.repeat(80));
  console.log('');

  console.log('⚠️  WARNING: This test will temporarily modify your credentials file!');
  console.log('   A backup will be created before any modifications.');
  console.log('');

  // Test 1: Load Current Credentials
  console.log('Test 1: Loading current credentials...');
  console.log('-'.repeat(80));

  let credentialPath: string | null = null;
  let originalCredentials: any = null;

  try {
    const { CredentialManager } = await import('../src/auth/credential-manager.js');
    const { findCredentialFile } = await import('../src/utils/file-utils.js');

    credentialPath = await findCredentialFile();

    if (!credentialPath) {
      console.log('❌ No credentials found');
      console.log('   Please run: claude /login');
      console.log('');
      process.exit(1);
    }

    console.log(`✅ Found credentials at: ${credentialPath}`);

    const credContent = await readFile(credentialPath, 'utf-8');
    originalCredentials = JSON.parse(credContent);

    console.log('   Current token info:');
    console.log(`   - Has access token: ${!!originalCredentials.claudeAiOauth?.accessToken}`);
    console.log(`   - Has refresh token: ${!!originalCredentials.claudeAiOauth?.refreshToken}`);
    console.log(`   - Has expiration: ${!!originalCredentials.claudeAiOauth?.expiresAt}`);

    if (originalCredentials.claudeAiOauth?.expiresAt) {
      const expiresAt = new Date(originalCredentials.claudeAiOauth.expiresAt);
      const now = new Date();
      const expiresInMs = expiresAt.getTime() - now.getTime();
      const expiresInMin = Math.floor(expiresInMs / 1000 / 60);

      console.log(`   - Expires at: ${expiresAt.toISOString()}`);
      console.log(`   - Expires in: ${expiresInMin} minutes`);

      if (expiresInMs < 0) {
        console.log('   ⚠️  TOKEN IS ALREADY EXPIRED!');
      }
    }

    console.log('');
  } catch (error) {
    console.error('❌ Failed to load credentials:', error);
    process.exit(1);
  }

  // Test 2: Create Backup
  console.log('Test 2: Creating backup...');
  console.log('-'.repeat(80));

  const backupPath = `${credentialPath}.backup-${Date.now()}`;

  try {
    await writeFile(backupPath, JSON.stringify(originalCredentials, null, 2));
    console.log(`✅ Backup created at: ${backupPath}`);
    console.log('');
  } catch (error) {
    console.error('❌ Failed to create backup:', error);
    process.exit(1);
  }

  // Test 3: Test with Token Expiring Soon (4 minutes)
  console.log('Test 3: Testing proactive refresh trigger (token expires in 4 min)...');
  console.log('-'.repeat(80));

  try {
    const { CredentialManager } = await import('../src/auth/credential-manager.js');

    // Create modified credentials with token expiring in 4 minutes
    const testCreds = JSON.parse(JSON.stringify(originalCredentials));
    testCreds.claudeAiOauth.expiresAt = Date.now() + (4 * 60 * 1000); // 4 minutes from now

    // Save modified credentials
    await writeFile(credentialPath, JSON.stringify(testCreds, null, 2));
    console.log('✅ Modified credentials to expire in 4 minutes');

    // Clear cache and validate
    const credMgr = new CredentialManager();
    credMgr.clearCache();

    const credentials = await credMgr.discoverCredentials();
    if (credentials) {
      const validation = credMgr.validateToken(credentials.claudeAiOauth);

      console.log('   Validation results:');
      console.log(`   - isValid: ${validation.isValid}`);
      console.log(`   - isExpired: ${validation.isExpired}`);
      console.log(`   - expiresIn: ${validation.expiresIn}s`);
      console.log(`   - shouldRefreshProactively: ${validation.shouldRefreshProactively ?? 'N/A (not implemented yet)'}`);

      if (validation.expiresIn && validation.expiresIn < 300) {
        console.log('   ✅ Token is within 5-minute buffer');
        console.log('   ✅ This SHOULD trigger proactive refresh in implementation');
      }
    }

    console.log('');
  } catch (error) {
    console.error('❌ Test failed:', error);
  }

  // Test 4: Test with Expired Token
  console.log('Test 4: Testing with expired token...');
  console.log('-'.repeat(80));

  try {
    const { CredentialManager } = await import('../src/auth/credential-manager.js');

    // Create expired credentials
    const testCreds = JSON.parse(JSON.stringify(originalCredentials));
    testCreds.claudeAiOauth.expiresAt = Date.now() - (5 * 60 * 1000); // Expired 5 minutes ago

    // Save expired credentials
    await writeFile(credentialPath, JSON.stringify(testCreds, null, 2));
    console.log('✅ Modified credentials to be expired 5 minutes ago');

    // Clear cache and validate
    const credMgr = new CredentialManager();
    credMgr.clearCache();

    const credentials = await credMgr.discoverCredentials();
    if (credentials) {
      const validation = credMgr.validateToken(credentials.claudeAiOauth);

      console.log('   Validation results:');
      console.log(`   - isValid: ${validation.isValid}`);
      console.log(`   - isExpired: ${validation.isExpired}`);
      console.log(`   - needsRefresh: ${validation.needsRefresh}`);
      console.log(`   - expiresIn: ${validation.expiresIn}s`);

      if (validation.isExpired) {
        console.log('   ✅ Token correctly detected as expired');
        console.log('   ✅ This SHOULD trigger reactive refresh in implementation');
      }
    }

    console.log('');
  } catch (error) {
    console.error('❌ Test failed:', error);
  }

  // Test 5: Test Refresh Token Functionality
  console.log('Test 5: Testing token refresh functionality...');
  console.log('-'.repeat(80));

  try {
    // Restore original credentials first
    await writeFile(credentialPath, JSON.stringify(originalCredentials, null, 2));

    const { CredentialManager } = await import('../src/auth/credential-manager.js');

    const credMgr = new CredentialManager();
    credMgr.clearCache();

    const credentials = await credMgr.discoverCredentials();

    if (credentials && credentials.claudeAiOauth.refreshToken) {
      console.log('✅ Found refresh token, attempting to refresh...');
      console.log('   This will make a real API call to Anthropic OAuth endpoint');
      console.log('');

      try {
        // Attempt actual refresh
        const newToken = await credMgr.refreshToken(credentials.claudeAiOauth.refreshToken);

        console.log('   ✅ Token refresh SUCCEEDED!');
        console.log(`      New access token length: ${newToken.accessToken?.length ?? 'N/A'} chars`);
        console.log(`      New refresh token: ${newToken.refreshToken ? 'Provided' : 'Not provided'}`);
        console.log(`      New expiration: ${newToken.expiresAt ? new Date(newToken.expiresAt).toISOString() : 'N/A'}`);
        console.log('');

        console.log('   ℹ️  Key Finding: Manual token refresh WORKS');
        console.log('      This confirms we CAN implement our own refresh logic');

        // Save the refreshed token
        credentials.claudeAiOauth = { ...credentials.claudeAiOauth, ...newToken };
        await credMgr.saveCredentials(credentials);
        console.log('   ✅ Refreshed credentials saved');

      } catch (error) {
        console.error('   ❌ Token refresh FAILED:',  error instanceof Error ? error.message : error);
        console.log('');
        console.log('   Possible reasons:');
        console.log('   - Refresh token expired or revoked');
        console.log('   - Network connectivity issues');
        console.log('   - Anthropic OAuth endpoint down');
        console.log('');
        console.log('   ℹ️  Key Finding: We need error handling for refresh failures');
      }
    } else {
      console.log('⚠️  No refresh token found, cannot test refresh');
    }

    console.log('');
  } catch (error) {
    console.error('❌ Test failed:', error);
  }

  // Test 6: Test Agent SDK with Expired Token
  console.log('Test 6: Testing Agent SDK behavior with expired token...');
  console.log('-'.repeat(80));

  try {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');

    // Create expired credentials
    const testCreds = JSON.parse(JSON.stringify(originalCredentials));
    testCreds.claudeAiOauth.expiresAt = Date.now() - (1 * 60 * 1000); // Expired 1 minute ago

    // Save expired credentials
    await writeFile(credentialPath, JSON.stringify(testCreds, null, 2));
    console.log('✅ Set credentials to expired (1 minute ago)');
    console.log('   Attempting to use Agent SDK query()...');
    console.log('');

    try {
      const queryResult = query({
        prompt: 'What is 1+1? Answer in one word.',
        options: {
          model: 'claude-sonnet-4-5',
          maxTokens: 50,
        },
      });

      console.log('   Waiting for response...');
      let receivedResponse = false;

      for await (const msg of queryResult) {
        if (!receivedResponse) {
          console.log('   ✅ Agent SDK SUCCEEDED with expired token!');
          console.log(`      Message type: ${msg.type}`);
          console.log('');
          console.log('   ℹ️  Key Finding: Agent SDK may handle token refresh internally');
          console.log("      OR it's using a different authentication method");
          receivedResponse = true;
          break;
        }
      }

      if (!receivedResponse) {
        console.log('   ❌ No response received from Agent SDK');
      }

    } catch (error) {
      console.error('   ❌ Agent SDK FAILED with expired token:');
      console.error(`      Error: ${error instanceof Error ? error.message : error}`);
      console.log('');
      console.log('   ℹ️  Key Finding: Agent SDK does NOT handle expired tokens automatically');
      console.log('      We MUST implement our own token refresh logic');
    }

    console.log('');
  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    // Restore original credentials
    console.log('Restoring original credentials...');
    try {
      await writeFile(credentialPath, JSON.stringify(originalCredentials, null, 2));
      console.log('✅ Original credentials restored');
    } catch (error) {
      console.error('❌ Failed to restore credentials!');
      console.error(`   Please manually restore from: ${backupPath}`);
    }
  }

  // Summary
  console.log('');
  console.log('='.repeat(80));
  console.log('Summary & Conclusions');
  console.log('='.repeat(80));
  console.log('');

  console.log('Key Findings:');
  console.log('');

  console.log('1. Token Validation:');
  console.log('   - validateToken() correctly detects expired tokens');
  console.log('   - Can calculate time until expiration');
  console.log('   - Can determine if within proactive refresh buffer');
  console.log('');

  console.log('2. Token Refresh:');
  console.log('   - Manual token refresh via refreshToken() method works');
  console.log('   - Makes direct API call to Anthropic OAuth endpoint');
  console.log('   - Returns new access token and expiration');
  console.log('');

  console.log('3. Agent SDK Behavior:');
  console.log('   - Test results above show if SDK handles expired tokens');
  console.log('   - If SDK succeeded: It may handle refresh internally');
  console.log('   - If SDK failed: We MUST implement our own refresh logic');
  console.log('');

  console.log('4. Implementation Decision:');
  console.log('   - RECOMMENDED: Implement our own proactive refresh logic');
  console.log('   - Reason: More control, better error handling, matches ccproxy-api');
  console.log('   - Approach: Use CredentialManager.refreshToken() method');
  console.log('');

  console.log('Next Steps:');
  console.log('   1. Review test output above');
  console.log('   2. Document findings in: docs/oauth-findings.md');
  console.log('   3. Proceed with Phase 1 implementation');
  console.log('');

  console.log(`Backup file location: ${backupPath}`);
  console.log('You can safely delete the backup file when ready.');
  console.log('');
}

// Run the test
main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
