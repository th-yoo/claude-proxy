# Use Case Scenarios: Authentication Token Refresh

## Document Information
- **Date:** 2025-01-07
- **Version:** 1.0
- **Status:** Approved
- **Purpose:** Demonstrate expected behavior for different token scenarios

---

## Use Case 1: Happy Path - Proactive Refresh

### Scenario
User makes API request when token expires in 4 minutes (within 5-minute buffer)

### Preconditions
- Valid credentials in `~/.claude/.credentials.json`
- Current token expires at 12:04:00
- Current time is 12:00:00

### Timeline

| Time | Event | Actor | Details |
|------|-------|-------|---------|
| 12:00:00 | User sends request to `/v1/messages` | User | Request: "Hello!" |
| 12:00:01 | System checks token | CredentialManager | Expires at 12:04:00 (4 minutes = 240s) |
| 12:00:01 | System detects within buffer | validateToken() | 240s < 300s buffer → proactive refresh needed |
| 12:00:01 | Proactive refresh triggered | getValidToken() | No in-flight refresh detected |
| 12:00:02 | OAuth API call made | performRefresh() | POST https://console.anthropic.com/v1/oauth/token |
| 12:00:03 | New token received | performRefresh() | New expiration: 13:00:00 (1 hour) |
| 12:00:03 | Credentials saved to disk | saveCredentials() | File updated with new token |
| 12:00:03 | Request proceeds | ClaudeAgentClient | Using fresh token |
| 12:00:05 | Response returned | HTTP Server | Success |

### Expected Logs

```
[2025-01-07T12:00:01.000Z] [Auth] Token validation: expiresIn=240s, shouldRefreshProactively=true
[2025-01-07T12:00:01.100Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 240s)
[2025-01-07T12:00:03.200Z] [Auth] Token refresh successful (newExpiresIn: 3600s)
```

### Postconditions
- ✅ Request succeeds
- ✅ Token refreshed transparently
- ✅ Credentials file updated
- ✅ Cache updated with new token
- ✅ No user intervention required

### Success Criteria
- Request completes without authentication errors
- Only 1 OAuth API call made
- Total latency increase < 500ms

---

## Use Case 2: Concurrent Requests During Refresh

### Scenario
10 API requests arrive simultaneously when token needs refresh

### Preconditions
- Valid credentials with token expiring in 3 minutes
- No ongoing refresh operations
- Simulated load test with 10 parallel requests

### Timeline

| Time | Event | Requests | Details |
|------|-------|----------|---------|
| 12:00:00.000 | Request #1 arrives | #1 | First request checks token |
| 12:00:00.010 | Request #1 detects refresh needed | #1 | Within 5-minute buffer |
| 12:00:00.020 | Request #1 starts refresh | #1 | Creates refreshPromise, calls OAuth |
| 12:00:00.100 | Requests #2-10 arrive | #2-10 | All check token simultaneously |
| 12:00:00.110 | Requests #2-10 see refreshPromise | #2-10 | Promise reuse pattern activated |
| 12:00:00.120 | Requests #2-10 await same promise | #2-10 | NO additional OAuth calls made |
| 12:00:02.000 | OAuth API responds | #1 | New token received |
| 12:00:02.100 | refreshPromise resolves | #1 | Returns new access token |
| 12:00:02.110 | All 10 requests proceed | #1-10 | Using same new token |

### Expected Logs

```
[2025-01-07T12:00:00.020Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 180s)
[2025-01-07T12:00:02.100Z] [Auth] Token refresh successful (newExpiresIn: 3600s)
```

**Note:** Only ONE refresh log entry despite 10 requests

### Postconditions
- ✅ All 10 requests succeed
- ✅ Exactly 1 OAuth API call made
- ✅ No duplicate refresh operations
- ✅ No race conditions
- ✅ Promise reuse pattern effective

### Success Criteria
- Network trace shows single OAuth POST
- All requests complete within 3 seconds
- No "duplicate refresh" warnings in logs

### Test Implementation

```typescript
// Load test scenario
const promises = Array(10).fill(null).map((_, i) =>
  fetch('http://localhost:3000/v1/messages', {
    method: 'POST',
    body: JSON.stringify({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: `Request ${i}` }]
    })
  })
);

const results = await Promise.all(promises);
// Assert: All 200 OK, OAuth endpoint called once
```

---

## Use Case 3: Refresh Fails, Token Still Valid

### Scenario
Network issue during OAuth refresh, but token still valid for 3 more minutes

### Preconditions
- Valid credentials with token expiring at 12:03:00
- Current time: 12:00:00
- OAuth endpoint returns 503 Service Unavailable (simulated outage)

### Timeline

| Time | Event | Component | Details |
|------|-------|-----------|---------|
| 12:00:00 | User sends request | User | Normal API call |
| 12:00:01 | System detects within buffer | validateToken() | Expires in 180s (3 minutes) |
| 12:00:01 | Proactive refresh triggered | getValidToken() | Attempts refresh despite 3 min remaining |
| 12:00:02 | OAuth API call fails | performRefresh() | Network error: 503 Service Unavailable |
| 12:00:02 | System checks token status | performRefresh() | Token not expired yet (178s remaining) |
| 12:00:02 | System enters degraded mode | getValidToken() | Uses existing token + logs warning |
| 12:00:03 | Request proceeds | ClaudeAgentClient | Using existing token (still valid) |
| 12:00:05 | Response returned | HTTP Server | Success |

### Expected Logs

```
[2025-01-07T12:00:01.000Z] [Auth] Token validation: expiresIn=180s, shouldRefreshProactively=true
[2025-01-07T12:00:01.100Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 180s)
[2025-01-07T12:00:02.500Z] [Auth] Token refresh failed (error: fetch failed: 503 Service Unavailable)
[2025-01-07T12:00:02.510Z] [Auth] ⚠️  Token refresh failed but token still valid for 178s. Using existing token. Error: fetch failed: 503 Service Unavailable
```

### Postconditions
- ⚠️ Service continues in degraded mode
- ⚠️ Warning logged for monitoring
- ✅ Request succeeds with existing token
- ✅ No user-facing error
- ✅ Next request will retry refresh

### Success Criteria
- Request completes successfully
- Warning appears in logs (not error)
- Service remains available
- Automatic retry on next request

### Monitoring Alert

**Trigger:** Multiple refresh failures within 5 minutes
**Action:** Check OAuth endpoint health, review network connectivity

---

## Use Case 4: Refresh Fails, Token Expired

### Scenario
Token already expired, OAuth refresh attempt fails (refresh token invalid)

### Preconditions
- Credentials exist but token expired at 11:55:00
- Current time: 12:00:00
- Refresh token invalid (user revoked access or expired)

### Timeline

| Time | Event | Component | Details |
|------|-------|-----------|---------|
| 12:00:00 | User sends request | User | API call attempt |
| 12:00:01 | System detects expired token | validateToken() | Expired 5 minutes ago |
| 12:00:01 | System attempts refresh | getValidToken() | Must refresh (no fallback) |
| 12:00:02 | OAuth API returns error | performRefresh() | 401 Unauthorized: invalid_grant |
| 12:00:02 | System checks token status | performRefresh() | Token IS expired (no fallback possible) |
| 12:00:02 | TokenExpiredError thrown | getValidToken() | Critical failure |
| 12:00:02 | Request fails | HTTP Server | 401 Unauthorized returned to user |

### Expected Logs

```
[2025-01-07T12:00:01.000Z] [Auth] Token validation: expiresIn=0s, isExpired=true, needsRefresh=true
[2025-01-07T12:00:01.100Z] [Auth] Starting token refresh (reason: expired, expiresIn: 0s)
[2025-01-07T12:00:02.500Z] [Auth] Token refresh failed (error: 401 Unauthorized - invalid_grant)
[2025-01-07T12:00:02.510Z] [Auth] ❌ Token expired and refresh failed. Please re-authenticate. Error details: 401 Unauthorized - invalid_grant, Token expired at: 2025-01-07T11:55:00.000Z
```

### HTTP Response

```json
{
  "error": {
    "type": "authentication_error",
    "message": "Token expired at 2025-01-07T11:55:00.000Z and refresh failed: 401 Unauthorized - invalid_grant. Please re-authenticate using: claude /login"
  }
}
```

### Postconditions
- ❌ Request fails with 401
- ❌ User must re-authenticate
- ✅ Clear error message provided
- ✅ Actionable instructions given

### User Recovery Steps

```bash
# User sees error in response, runs:
claude /login

# Or manually update credentials:
# 1. Open browser to https://claude.ai/oauth/authorize
# 2. Complete OAuth flow
# 3. Update ~/.claude/.credentials.json
```

### Success Criteria
- Request fails gracefully (no crash)
- Error message includes:
  - Expiration timestamp
  - Failure reason
  - Recovery instructions
- Logs contain full error details for debugging

---

## Use Case 5: No Expiration Info (Legacy Credentials)

### Scenario
Old credential file without `expiresAt` field (backward compatibility)

### Preconditions
- Credentials file exists at `~/.claude/.credentials.json`
- Token missing `expiresAt` field (legacy format)
- Token may or may not be valid

### Credential File Example

```json
{
  "claudeAiOauth": {
    "accessToken": "token-xyz-123",
    "refreshToken": "refresh-abc-456",
    "scopes": ["claude"],
    "subscriptionType": "pro"
    // NOTE: No expiresAt field
  }
}
```

### Timeline

| Time | Event | Component | Details |
|------|-------|-----------|---------|
| 12:00:00 | User sends request | User | Normal API call |
| 12:00:01 | System loads credentials | discoverCredentials() | Credentials parsed successfully |
| 12:00:01 | System validates token | validateToken() | No `expiresAt` field detected |
| 12:00:01 | System assumes token valid | validateToken() | Backward compatibility mode |
| 12:00:02 | Request proceeds | ClaudeAgentClient | Using token without validation |
| 12:00:03 | Claude API response | Anthropic | Either succeeds or returns 401 |

### Expected Logs

```
[2025-01-07T12:00:01.000Z] [Auth] Token validation: no expiration info, assuming valid (backward compatibility)
```

### Postconditions - If Token Valid
- ✅ Request succeeds
- ✅ No refresh attempted
- ⚠️ Warning logged about missing expiration

### Postconditions - If Token Invalid
- ❌ Request fails at Claude API
- ❌ User gets 401 from Claude (not proxy)
- ✅ User can re-authenticate to get new format

### Success Criteria
- No crashes with legacy credentials
- System doesn't force refresh without expiration info
- Graceful degradation to "best effort" mode

### Migration Path

**Automatic Migration (Next Refresh):**
When token is eventually refreshed, new format includes `expiresAt`:

```json
{
  "claudeAiOauth": {
    "accessToken": "new-token-xyz",
    "refreshToken": "new-refresh-abc",
    "expiresAt": 1704645600000,  // Added by refresh
    "scopes": ["claude"],
    "subscriptionType": "pro"
  }
}
```

---

## Comparison Matrix

| Scenario | Token Status | Refresh Outcome | Request Result | User Action |
|----------|--------------|-----------------|----------------|-------------|
| Use Case 1 | Valid (4 min left) | Success | ✅ Success | None |
| Use Case 2 | Valid (3 min left) | Success (1 call) | ✅ Success (all 10) | None |
| Use Case 3 | Valid (3 min left) | Failure (503) | ✅ Success (fallback) | None |
| Use Case 4 | Expired (5 min ago) | Failure (401) | ❌ 401 Error | Re-auth required |
| Use Case 5 | Unknown (no expiry) | Not attempted | ✅/❌ Depends on token | None (or re-auth if fails) |

---

## Testing Checklist

### Manual Testing

- [ ] Test Case 1: Trigger proactive refresh at 4-minute threshold
- [ ] Test Case 2: Run load test with 10 concurrent requests
- [ ] Test Case 3: Simulate OAuth endpoint failure (use mock)
- [ ] Test Case 4: Test with expired token and invalid refresh token
- [ ] Test Case 5: Test with legacy credentials (no expiresAt)

### Automated Testing

- [ ] Unit test: validateToken() returns shouldRefreshProactively=true at threshold
- [ ] Unit test: getValidToken() reuses refreshPromise for concurrent calls
- [ ] Unit test: performRefresh() returns existing token on OAuth failure
- [ ] Unit test: performRefresh() throws TokenExpiredError when needed
- [ ] Integration test: End-to-end flow with mocked OAuth endpoint

### Edge Cases

- [ ] Token expires exactly at buffer threshold (300s remaining)
- [ ] Token expires during OAuth API call
- [ ] Credentials file deleted during operation
- [ ] Credentials file corrupted/invalid JSON
- [ ] OAuth endpoint returns unexpected response format
- [ ] Network timeout during refresh
- [ ] Multiple sequential requests with different timing

---

## Success Metrics

### Service Reliability
- **Target:** 99.9% request success rate
- **Measurement:** Authentication failures / Total requests
- **Alert Threshold:** < 99% success

### Refresh Performance
- **Target:** < 500ms overhead for proactive refresh
- **Measurement:** Request latency with vs without refresh
- **Alert Threshold:** > 1000ms overhead

### Concurrency Efficiency
- **Target:** 1 OAuth call per refresh need
- **Measurement:** OAuth calls / Refresh triggers
- **Alert Threshold:** > 1.1 ratio (10% duplicates)

### Error Recovery Rate
- **Target:** 90% of refresh failures gracefully recovered
- **Measurement:** Fallback successes / Refresh failures
- **Alert Threshold:** < 80% recovery

---

## Document History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2025-01-07 | Initial | 5 use case scenarios defined and approved |
