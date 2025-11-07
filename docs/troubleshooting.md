# Troubleshooting Guide

## Document Information
- **Date:** 2025-01-07
- **Version:** 1.0
- **Audience:** Developers and operators

---

## Table of Contents

1. [Authentication Issues](#authentication-issues)
2. [Token Management](#token-management)
3. [Common Errors](#common-errors)
4. [Debugging Procedures](#debugging-procedures)
5. [Manual Token Refresh](#manual-token-refresh)
6. [Advanced Troubleshooting](#advanced-troubleshooting)

---

## Authentication Issues

### No Credentials Found

**Symptom:**
```
Error: Credentials not found. Please authenticate using: claude /login
```

**Cause:** The proxy cannot find Claude Code credentials in any of the expected locations.

**Solution:**
1. Authenticate with Claude Code:
   ```bash
   claude /login
   ```

2. Verify credentials file exists:
   ```bash
   ls -la ~/.claude/.credentials.json
   # or
   ls -la ~/.config/claude/.credentials.json
   ```

3. Check file permissions (should be 600):
   ```bash
   chmod 600 ~/.claude/.credentials.json
   ```

4. Restart the proxy server after authentication:
   ```bash
   bun run start
   ```

**Expected Result:** Server starts successfully with authentication confirmed in `/health` endpoint.

---

### Token Expired and Cannot Refresh

**Symptom:**
```
Error: Token expired at <timestamp> and refresh failed: <error>. Please re-authenticate using: claude /login
```

**Cause:** Access token has expired and the refresh token is invalid or revoked.

**Solution:**
1. Re-authenticate with Claude Code:
   ```bash
   claude /login
   ```

2. Check if credentials were updated:
   ```bash
   cat ~/.claude/.credentials.json | grep expiresAt
   ```

3. Clear any cached credentials (if applicable):
   ```bash
   rm -f ~/.config/ccproxy/credentials.json.cache
   ```

4. Restart the proxy:
   ```bash
   # Stop the current server (Ctrl+C)
   bun run start
   ```

**Note:** The proxy detects new credentials automatically after re-authentication. No manual intervention needed beyond `claude /login`.

---

### Invalid Refresh Token

**Symptom:**
```
Error: Token refresh failed: 401 Unauthorized
```

**Cause:** Refresh token has been revoked or expired.

**Solution:**
1. Revoke and re-authenticate:
   ```bash
   # Revoke existing tokens
   claude /logout

   # Re-authenticate
   claude /login
   ```

2. Verify new tokens are working:
   ```bash
   curl http://localhost:3000/health
   ```

**Expected Response:**
```json
{
  "status": "healthy",
  "authenticated": true,
  "timestamp": "...",
  "tokenExpiresIn": 3600
}
```

---

### Permission Denied

**Symptom:**
```
Error: EACCES: permission denied, open '/home/user/.claude/.credentials.json'
```

**Cause:** Credential file has incorrect permissions.

**Solution:**
```bash
# Fix file permissions
chmod 600 ~/.claude/.credentials.json

# Fix directory permissions
chmod 700 ~/.claude

# Verify
ls -la ~/.claude/.credentials.json
# Should show: -rw------- (600)
```

---

## Token Management

### Token Refresh Warnings (Non-Critical)

**Symptom:**
```
⚠️  Token refresh failed but token still valid for 180s. Using existing token. Error: Network error
```

**Cause:** Proactive refresh failed due to transient network issue, but token still valid.

**Impact:** None. Service continues normally.

**Action Required:** None. The proxy will automatically retry on the next request.

**When to Worry:**
- Warnings persist for > 5 minutes
- Token eventually expires without successful refresh
- Network connectivity issues confirmed

---

### Understanding Token Lifecycle

#### Normal Operation Logs

```
[2025-01-07T10:00:00Z] [Auth] Token validation: expiresIn=3600s, shouldRefreshProactively=false
# Token has 1 hour remaining, no action needed

[2025-01-07T10:55:00Z] [Auth] Token validation: expiresIn=300s, shouldRefreshProactively=true
[2025-01-07T10:55:00Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 300s)
# Token within 5-min buffer, proactive refresh triggered

[2025-01-07T10:55:01Z] [Auth] Token refresh successful (newExpiresIn: 3600s)
# Refresh completed, new token valid for 1 hour
```

#### Concurrent Request Logs

```
[2025-01-07T10:55:00Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 280s)
[2025-01-07T10:55:00Z] [Auth] Token already refreshed by another request, skipping
# Second request detected ongoing refresh, reused existing promise
```

#### Error Recovery Logs

```
[2025-01-07T10:55:00Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 250s)
[2025-01-07T10:55:02Z] [Auth] Token refresh failed (error: Network timeout)
[2025-01-07T10:55:02Z] [Auth] ⚠️  Token refresh failed but token still valid for 250s. Using existing token.
# Graceful degradation - service continues with existing token
```

---

### Checking Token Status

**Via Health Endpoint:**
```bash
curl http://localhost:3000/health
```

**Response:**
```json
{
  "status": "healthy",
  "authenticated": true,
  "timestamp": "2025-01-07T10:00:00.000Z",
  "tokenExpiresIn": 3600
}
```

**Fields:**
- `authenticated`: Boolean indicating if valid credentials found
- `tokenExpiresIn`: Seconds until token expiration (if available)

**Interpreting Values:**
- `tokenExpiresIn > 300`: Token healthy, no action needed
- `tokenExpiresIn ≤ 300`: Token in refresh buffer, will refresh on next request
- `tokenExpiresIn = 0` or missing: Token expired or no expiration info

---

## Common Errors

### Port Already in Use

**Symptom:**
```
Error: listen EADDRINUSE: address already in use :::3000
```

**Solution:**
```bash
# Option 1: Use different port
PORT=3001 bun run start

# Option 2: Find and kill process using port 3000
lsof -i :3000
kill -9 <PID>

# Option 3: Use environment variable
echo "PORT=3001" > .env
bun run start
```

---

### Module Not Found

**Symptom:**
```
Error: Cannot find module '@anthropic-ai/claude-agent-sdk'
```

**Solution:**
```bash
# Install dependencies
bun install

# Verify installation
ls node_modules/@anthropic-ai/claude-agent-sdk
```

---

### Invalid Model Name

**Symptom:**
```
Error: Invalid model specified: gpt-5
```

**Solution:**
Check supported models:
```bash
curl http://localhost:3000/v1/models
```

Use one of:
- `claude-sonnet-4-5` (recommended)
- `claude-haiku-4-5` (fast)
- `claude-opus-4-1` (most capable)

For OpenAI compatibility:
- `gpt-4` → maps to `claude-sonnet-4-5`
- `gpt-3.5-turbo` → maps to `claude-haiku-4-5`

---

## Debugging Procedures

### Enable Debug Logging

Currently, the proxy logs all authentication events by default. To see detailed logs:

```bash
# Run server in foreground
bun run start

# Or with explicit logging
bun run start 2>&1 | tee proxy.log
```

**Key Log Patterns:**

**Authentication:**
```
[Auth] Discovering credentials from: /home/user/.claude/.credentials.json
[Auth] Token validation: expiresIn=3600s, shouldRefreshProactively=false
```

**Token Refresh:**
```
[Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 250s)
[Auth] Token refresh successful (newExpiresIn: 3600s)
```

**Errors:**
```
[Auth] Token refresh failed (error: <details>)
[Auth] ⚠️  Token refresh failed but token still valid for 180s
```

---

### Testing Token Refresh Behavior

**Scenario 1: Test Proactive Refresh**

Not recommended for manual testing. The 5-minute buffer triggers automatically based on token expiration time.

**Scenario 2: Test Concurrent Requests**

```bash
# Fire 10 concurrent requests
for i in {1..10}; do
  curl -X POST http://localhost:3000/v1/messages \
    -H "Content-Type: application/json" \
    -d '{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Test '${i}'"}]}' &
done
wait

# Check logs - should see only 1 refresh operation if token in buffer
```

**Expected:** All requests succeed, logs show token reuse.

**Scenario 3: Test Error Recovery**

To test graceful degradation, you would need to simulate OAuth API failures. This is covered by unit tests in `tests/auth/credential-manager.test.ts`.

---

### Inspecting Credentials Manually

**View current credentials:**
```bash
cat ~/.claude/.credentials.json | jq '.'
```

**Check token expiration:**
```bash
cat ~/.claude/.credentials.json | jq '.claudeAiOauth.expiresAt'

# Convert timestamp to date
echo "$(cat ~/.claude/.credentials.json | jq '.claudeAiOauth.expiresAt')" | \
  xargs -I {} date -d @$(echo {} | sed 's/000$//')
```

**Verify refresh token exists:**
```bash
cat ~/.claude/.credentials.json | jq '.claudeAiOauth.refreshToken' | head -c 20
```

---

## Manual Token Refresh

The proxy automatically manages token refresh. However, if you need to manually trigger a refresh:

**Option 1: Wait for Automatic Refresh**

The proxy refreshes tokens automatically when:
- Token expires in ≤ 5 minutes (proactive)
- Token has expired (reactive)

**Option 2: Re-authenticate**

```bash
# Force new token by re-authenticating
claude /login
```

**Option 3: Use Unit Tests**

To test refresh logic without waiting:
```bash
# Run refresh tests
bun test tests/auth/credential-manager.test.ts
```

---

## Advanced Troubleshooting

### Debugging OAuth API Issues

If token refresh fails persistently:

1. **Check Anthropic OAuth API status:**
   - Visit https://status.anthropic.com
   - Check for known outages

2. **Test OAuth endpoint directly:**
   ```bash
   curl -X POST https://console.anthropic.com/v1/oauth/token \
     -H "Content-Type: application/json" \
     -H "anthropic-beta: oauth-2025-04-20" \
     -d '{
       "grant_type": "refresh_token",
       "refresh_token": "YOUR_REFRESH_TOKEN"
     }'
   ```

3. **Check for network issues:**
   ```bash
   # Test connectivity to Anthropic
   ping console.anthropic.com

   # Test HTTPS connectivity
   curl -I https://console.anthropic.com
   ```

---

### Credential File Locations

The proxy checks these locations in order:

1. `~/.claude/.credentials.json` (Claude Code default)
2. `~/.config/claude/.credentials.json` (XDG config)
3. `~/.config/ccproxy/credentials.json` (ccproxy-api compatibility)

**Debugging Discovery:**

```bash
# Check which file proxy is using
bun run start 2>&1 | grep "Discovering credentials"

# Output will show:
# [Auth] Discovering credentials from: <path>
```

**Creating Custom Location:**

```bash
# Copy credentials to custom location
mkdir -p ~/.config/ccproxy
cp ~/.claude/.credentials.json ~/.config/ccproxy/credentials.json

# Proxy will find it automatically
```

---

### Understanding Concurrency Control

The proxy uses promise reuse to prevent race conditions:

**How It Works:**

1. Request 1 arrives, token in buffer → starts refresh
2. Request 2 arrives, sees refresh in progress → reuses promise
3. Request 3 arrives, sees refresh in progress → reuses promise
4. Refresh completes → all 3 requests get the same new token

**Verifying Behavior:**

Check logs for concurrent requests - should see:
```
[Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 280s)
# Only appears ONCE despite multiple concurrent requests
```

**Unit Test:**
```bash
bun test tests/auth/credential-manager.test.ts --grep "concurrent"
```

---

### Understanding Double-Check Pattern

The proxy implements a double-check pattern to prevent unnecessary refreshes:

**How It Works:**

1. Request sees token in buffer → prepares to refresh
2. Before calling OAuth API → re-checks token from disk
3. If token already refreshed (by another process/request) → skip refresh
4. If token still needs refresh → proceed with OAuth call

**Log Pattern:**
```
[Auth] Token already refreshed by another request, skipping
```

**Unit Test:**
```bash
bun test tests/auth/credential-manager.test.ts --grep "double-check"
```

---

## Getting Help

### Check Documentation

- `README.md` - Basic setup and usage
- `docs/requirements.md` - Requirements and design decisions
- `docs/architecture.md` - System architecture with diagrams
- `docs/use-cases.md` - Detailed token management scenarios

### Run Tests

```bash
# All tests
bun test

# Authentication tests only
bun test tests/auth/

# Specific test file
bun test tests/auth/credential-manager.test.ts
```

### File an Issue

If problems persist:

1. Gather diagnostic information:
   ```bash
   # Check versions
   bun --version
   claude --version

   # Check authentication status
   curl http://localhost:3000/health

   # Capture logs
   bun run start 2>&1 | tee debug.log
   ```

2. Include in issue:
   - Error messages (sanitize any tokens/secrets)
   - Relevant log excerpts
   - Steps to reproduce
   - Environment details (OS, Bun version)

---

## Appendix: Token Refresh Configuration

Current configuration (hardcoded in `src/auth/credential-manager.ts`):

```typescript
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes
```

**Rationale:** 5-minute buffer provides:
- Enough time for proactive refresh to complete
- Prevents last-minute refresh failures
- Balances between fresh tokens and API call frequency

**Future Enhancement:** Configuration file support planned for Phase 4+ (see `docs/implementation-plan.md`).

---

## Document History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2025-01-07 | Initial | Comprehensive troubleshooting guide created |
