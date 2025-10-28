/**
 * Main entry point for Claude Proxy Server
 */

import { HttpServer } from './server/http-server.js';
import { CredentialManager } from './auth/credential-manager.js';

async function main() {
  console.log('🔍 Claude Proxy Server Starting...');

  // Check for Claude Code credentials
  const credentialManager = new CredentialManager();

  try {
    const credentials = await credentialManager.discoverCredentials();
    if (!credentials) {
      console.warn('⚠️  No Claude Code credentials found!');
      console.warn('   Please ensure Claude Code is installed and authenticated:');
      console.warn('   1. Install Claude Code: npm install -g @anthropic-ai/claude-code');
      console.warn('   2. Authenticate: claude /login');
      console.warn('   3. Or place credentials in: ~/.claude/.credentials.json');
      console.warn('');
      console.warn('   Server will start but API requests will fail until authenticated.');
    } else {
      console.log('✅ Found Claude Code credentials');
      const isAuthenticated = await credentialManager.isAuthenticated();
      if (isAuthenticated) {
        console.log('✅ Authentication verified');
      } else {
        console.warn('⚠️  Credentials found but authentication failed');
      }
    }
  } catch (error) {
    console.error('❌ Error checking credentials:', error.message);
  }

  // Start the server
  const server = new HttpServer();
  const port = parseInt(process.env.PORT || '3000');
  const host = process.env.HOST || 'localhost';

  try {
    await server.listen(port, host);
    console.log('');
    console.log('🎯 Available endpoints:');
    console.log(`   GET  http://${host}:${port}/health`);
    console.log(`   GET  http://${host}:${port}/v1/models`);
    console.log(`   POST http://${host}:${port}/v1/messages`);
    console.log(`   POST http://${host}:${port}/v1/chat/completions`);
    console.log(`   GET  http://${host}:${port}/docs`);
    console.log('');
    console.log('📖 Usage examples:');
    console.log('   curl -X POST http://localhost:3000/v1/messages \\');
    console.log('     -H "Content-Type: application/json" \\');
    console.log('     -d \'{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Hello!"}]}\'');
    console.log('');
    console.log('Press Ctrl+C to stop the server');
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }

  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('\n🛑 Shutting down server...');
    await server.close();
    console.log('✅ Server stopped');
    process.exit(0);
  });
}

// Run the server
main().catch((error) => {
  console.error('❌ Fatal error:', error);
  process.exit(1);
});