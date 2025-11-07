# Implementation Plan: Token Expiration Handling

## Document Information
- **Date:** 2025-01-07
- **Version:** 1.1
- **Status:** Phase 3 In Progress (Phases 0-2 Complete)
- **Approach:** Phased Implementation
- **Last Updated:** 2025-01-07

---

## Implementation Status

**Overall Progress:** 100% Complete (All phases done)

| Phase | Status | Completion |
|-------|--------|------------|
| Phase 0: OAuth Verification | ✅ Complete | 100% |
| Phase 1: Core Implementation | ✅ Complete | 100% |
| Phase 2: Automated Testing | ✅ Complete | 100% (16/16 tests passing) |
| Phase 3: Documentation & Cleanup | ✅ Complete | 100% |

**Key Achievements:**
- ✅ Proactive token refresh with 5-minute buffer
- ✅ Concurrency control via promise reuse
- ✅ Double-check pattern to prevent duplicate refreshes
- ✅ Graceful error recovery and fallback
- ✅ Comprehensive unit tests (16 tests, all passing)
- ✅ Enhanced documentation (README.md, troubleshooting.md, code-review-summary.md)
- ✅ Code review completed and approved

**Status:** READY FOR PRODUCTION

---

## Overview

This document outlines the phased implementation plan for adding proactive token refresh with concurrency control to the claude-proxy authentication system.

**Scope:** Priority 1 (Critical Security & Reliability) features only

**Timeline:** 4-phase approach with verification first

---

## Phase 0: OAuth Verification (CURRENT PHASE)

**Goal:** Verify that Claude Agent SDK OAuth behavior and token management

**Duration:** 1-2 hours

### Tasks

1. **Create OAuth Test Script**
   - File: `experiments/oauth-test.ts`
   - Tests: Can Agent SDK perform OAuth? How does it handle tokens?
   - Document findings

2. **Create Token Expiry Test Script**
   - File: `experiments/token-expiry-test.ts`
   - Tests: What happens when token expires? Does SDK auto-refresh?
   - Document observed behavior

3. **Document Findings**
   - File: `docs/oauth-findings.md`
   - Decision: Use Agent SDK OAuth OR manual refresh?
   - Update implementation plan based on findings

### Success Criteria
- [x] OAuth test script written and executed
- [x] Token expiry test script written and executed
- [x] Findings documented
- [x] Decision made on implementation approach

### Deliverables
- `experiments/oauth-test.ts`
- `experiments/token-expiry-test.ts`
- `docs/oauth-findings.md`

**⚠️ BLOCKER:** Cannot proceed to Phase 1 without completing Phase 0

---

## Phase 1: Core Implementation

**Goal:** Implement proactive refresh, concurrency control, and error recovery

**Duration:** 4-6 hours

**Prerequisites:**
- Phase 0 complete
- OAuth behavior understood
- Implementation approach decided

### Step 1.1: Update Type Definitions

**File:** `src/auth/types.ts`

**Changes:**
```typescript
// Extend TokenValidation interface
export interface TokenValidation {
  isValid: boolean;
  isExpired: boolean;
  needsRefresh: boolean;
  shouldRefreshProactively: boolean;  // NEW
  expiresIn?: number;
}

// Add new error type
export class TokenRefreshError extends AuthenticationError {
  constructor(message: string, cause?: Error) {
    super(message, cause);
    this.name = 'TokenRefreshError';
  }
}
```

**Testing:**
- [ ] Type checks pass: `bun run build`
- [ ] No compilation errors

**Estimated Time:** 15 minutes

---

### Step 1.2: Add Constants and Properties

**File:** `src/auth/credential-manager.ts`

**Changes:**
```typescript
// Add constant at top of file (OUTSIDE class)
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes

export class CredentialManager {
  private cachedCredentials: ClaudeCredentials | null = null;
  private lastChecked = 0;
  private readonly CACHE_TTL = 30000;
  private refreshPromise: Promise<string> | null = null; // NEW

  // ... existing code
}
```

**Testing:**
- [ ] Code compiles without errors
- [ ] No linter warnings

**Estimated Time:** 10 minutes

---

### Step 1.3: Enhance validateToken() Method

**File:** `src/auth/credential-manager.ts`

**Current:**
```typescript
validateToken(token: OAuthToken): TokenValidation {
  const now = Date.now();

  if (!token.expiresAt) {
    return {
      isValid: true,
      isExpired: false,
      needsRefresh: false,
    };
  }

  const expiresAt = token.expiresAt;
  const isExpired = now >= expiresAt;
  const needsRefresh = isExpired && !!token.refreshToken;

  return {
    isValid: !isExpired,
    isExpired,
    needsRefresh,
    expiresIn: isExpired ? 0 : Math.floor((expiresAt - now) / 1000),
  };
}
```

**New:**
```typescript
validateToken(token: OAuthToken): TokenValidation {
  const now = Date.now();

  if (!token.expiresAt) {
    console.log(`[${new Date().toISOString()}] [Auth] Token validation: no expiration info, assuming valid (backward compatibility)`);
    return {
      isValid: true,
      isExpired: false,
      needsRefresh: false,
      shouldRefreshProactively: false,
    };
  }

  const expiresAt = token.expiresAt;
  const isExpired = now >= expiresAt;
  const expiresIn = isExpired ? 0 : Math.floor((expiresAt - now) / 1000);
  const needsRefresh = isExpired && !!token.refreshToken;

  // NEW: Check if within refresh buffer
  const shouldRefreshProactively = !isExpired && (now + REFRESH_BUFFER_MS >= expiresAt);

  const validation = {
    isValid: !isExpired,
    isExpired,
    needsRefresh,
    shouldRefreshProactively,
    expiresIn,
  };

  console.log(`[${new Date().toISOString()}] [Auth] Token validation: expiresIn=${expiresIn}s, shouldRefreshProactively=${shouldRefreshProactively}`);

  return validation;
}
```

**Testing:**
- [ ] Unit test: Token with 4 min left → shouldRefreshProactively=true
- [ ] Unit test: Token with 6 min left → shouldRefreshProactively=false
- [ ] Unit test: Expired token → shouldRefreshProactively=false
- [ ] Unit test: Token without expiresAt → shouldRefreshProactively=false

**Estimated Time:** 30 minutes

---

### Step 1.4: Create performRefresh() Method

**File:** `src/auth/credential-manager.ts`

**Add new private method:**
```typescript
private async performRefresh(credentials: ClaudeCredentials): Promise<string> {
  const timestamp = new Date().toISOString();

  // DOUBLE-CHECK: reload from disk after "acquiring lock"
  const latestCreds = await this.discoverCredentials();
  if (!latestCreds) {
    throw new CredentialsNotFoundError('Credentials disappeared during refresh');
  }

  const latestValidation = this.validateToken(latestCreds.claudeAiOauth);

  // Another request may have refreshed while we were waiting
  if (!latestValidation.shouldRefreshProactively && latestValidation.isValid) {
    console.log(`[${timestamp}] [Auth] Token already refreshed by another request, skipping`);
    return latestCreds.claudeAiOauth.accessToken;
  }

  // Perform actual refresh
  const token = latestCreds.claudeAiOauth;
  console.log(`[${timestamp}] [Auth] Starting token refresh (reason: ${latestValidation.isExpired ? 'expired' : 'proactive_refresh'}, expiresIn: ${latestValidation.expiresIn}s)`);

  try {
    const refreshedToken = await this.refreshToken(token.refreshToken);

    // Update credentials with new token
    latestCreds.claudeAiOauth = { ...token, ...refreshedToken };
    await this.saveCredentials(latestCreds);

    const newExpiresIn = refreshedToken.expiresAt
      ? Math.floor((refreshedToken.expiresAt - Date.now()) / 1000)
      : 'unknown';

    console.log(`[${timestamp}] [Auth] Token refresh successful (newExpiresIn: ${newExpiresIn}s)`);

    return refreshedToken.accessToken;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error(`[${timestamp}] [Auth] Token refresh failed (error: ${errorMsg})`);
    throw error;
  }
}
```

**Testing:**
- [ ] Unit test: Refresh succeeds → returns new token
- [ ] Unit test: Double-check skips unnecessary refresh
- [ ] Unit test: Logs all operations correctly

**Estimated Time:** 45 minutes

---

### Step 1.5: Update getValidToken() Method

**File:** `src/auth/credential-manager.ts`

**Current:**
```typescript
async getValidToken(): Promise<string> {
  const credentials = await this.discoverCredentials();
  if (!credentials) {
    throw new CredentialsNotFoundError();
  }

  const token = credentials.claudeAiOauth;
  const validation = this.validateToken(token);

  if (!validation.isValid) {
    if (validation.needsRefresh) {
      const refreshedToken = await this.refreshToken(token.refreshToken);
      credentials.claudeAiOauth = { ...token, ...refreshedToken };
      await this.saveCredentials(credentials);
      return refreshedToken.accessToken;
    } else {
      throw new TokenExpiredError('Token is expired and cannot be refreshed');
    }
  }

  return token.accessToken;
}
```

**New:**
```typescript
async getValidToken(): Promise<string> {
  const credentials = await this.discoverCredentials();
  if (!credentials) {
    throw new CredentialsNotFoundError();
  }

  const token = credentials.claudeAiOauth;
  const validation = this.validateToken(token);

  // Check if proactive or reactive refresh needed
  if (validation.shouldRefreshProactively || !validation.isValid) {
    // Reuse in-flight refresh if one exists
    if (this.refreshPromise) {
      return await this.refreshPromise;
    }

    // Start new refresh with error recovery
    this.refreshPromise = this.performRefresh(credentials)
      .catch((error) => {
        // GRACEFUL DEGRADATION: If token not expired, use existing
        if (!validation.isExpired) {
          const timestamp = new Date().toISOString();
          const errorMsg = error instanceof Error ? error.message : String(error);
          console.warn(`[${timestamp}] [Auth] ⚠️  Token refresh failed but token still valid for ${validation.expiresIn}s. Using existing token. Error: ${errorMsg}`);
          return token.accessToken;
        }

        // Token expired and refresh failed - must fail
        throw new TokenExpiredError(
          `Token expired at ${new Date(token.expiresAt!).toISOString()} and refresh failed: ${error instanceof Error ? error.message : String(error)}. Please re-authenticate using: claude /login`,
          error instanceof Error ? error : undefined
        );
      })
      .finally(() => {
        // Clear promise after completion (success or failure)
        this.refreshPromise = null;
      });

    return await this.refreshPromise;
  }

  return token.accessToken;
}
```

**Testing:**
- [ ] Unit test: Proactive refresh triggers at threshold
- [ ] Unit test: Concurrent calls reuse promise
- [ ] Unit test: Error recovery uses existing token
- [ ] Unit test: Expired token throws error
- [ ] Unit test: Promise cleared after completion

**Estimated Time:** 1 hour

---

### Step 1.6: Integration Testing

**Manual Testing:**

```bash
# Test 1: Normal operation
bun run start
curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Hello"}]}'

# Check logs for token validation

# Test 2: Concurrent requests
for i in {1..10}; do
  curl -X POST http://localhost:3000/v1/messages \
    -H "Content-Type: application/json" \
    -d '{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Request '${i}'"}]}' &
done
wait

# Check logs - should see only 1 refresh attempt
```

**Checklist:**
- [ ] Server starts without errors
- [ ] Single request succeeds
- [ ] Concurrent requests succeed
- [ ] Logs show token validation
- [ ] Only 1 refresh per need observed

**Estimated Time:** 1 hour

---

## Phase 2: Automated Testing

**Goal:** Add comprehensive unit tests

**Duration:** 3-4 hours

**Prerequisites:**
- Phase 1 complete
- Implementation verified manually

### Step 2.1: Setup Testing Infrastructure

**Install Jest:**
```bash
bun add -d jest @types/jest ts-jest
```

**Create Jest Config:** `jest.config.js`
```javascript
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
  ],
};
```

**Estimated Time:** 30 minutes

---

### Step 2.2: Write Unit Tests

**File:** `tests/auth/credential-manager.test.ts`

**Test Structure:**
```typescript
import { CredentialManager } from '../../src/auth/credential-manager';

describe('CredentialManager', () => {
  describe('validateToken', () => {
    it('should trigger proactive refresh at 5-minute threshold');
    it('should not trigger proactive refresh beyond threshold');
    it('should handle tokens without expiration info');
    it('should mark expired tokens correctly');
  });

  describe('getValidToken with concurrency', () => {
    it('should reuse refresh promise for concurrent requests');
    it('should clear promise after completion');
    it('should handle double-check pattern');
  });

  describe('performRefresh error recovery', () => {
    it('should use existing token when refresh fails but token valid');
    it('should throw error when refresh fails and token expired');
    it('should log appropriate messages');
  });
});
```

**Estimated Time:** 2-3 hours

---

### Step 2.3: Run Tests and Fix Issues

**Commands:**
```bash
# Run all tests
bun test

# Run with coverage
bun test --coverage

# Watch mode
bun test --watch
```

**Target Coverage:**
- Lines: > 80%
- Branches: > 75%
- Functions: > 80%

**Estimated Time:** 1 hour

---

## Phase 3: Documentation & Cleanup

**Goal:** Finalize documentation and prepare for production

**Duration:** 1-2 hours

**Prerequisites:**
- Phase 1 complete
- Phase 2 complete (optional but recommended)

### Step 3.1: Update README.md

**Add section on token management:**

```markdown
## Authentication & Token Management

The proxy automatically manages Claude authentication tokens with proactive refresh:

- **Proactive Refresh:** Tokens refresh 5 minutes before expiration
- **Concurrency Safe:** Multiple requests share a single refresh operation
- **Graceful Degradation:** Service continues during transient OAuth failures

### Token Lifecycle

1. Token valid (> 5 min remaining) → Use directly
2. Token within 5-min buffer → Proactive refresh
3. Token expired → Reactive refresh
4. Refresh fails + token valid → Use existing token + log warning
5. Refresh fails + token expired → Return 401 error

For more details, see `docs/use-cases.md`.
```

**Estimated Time:** 20 minutes

---

### Step 3.2: Add Troubleshooting Guide

**File:** `docs/troubleshooting.md`

**Content:**
- Common errors and solutions
- How to check token status
- Manual token refresh procedures
- OAuth re-authentication steps

**Estimated Time:** 30 minutes

---

### Step 3.3: Code Review Checklist

- [ ] All TODOs completed
- [ ] No console.log for debugging (only structured logging)
- [ ] Error messages are clear and actionable
- [ ] No hardcoded secrets or tokens
- [ ] Code follows existing style
- [ ] All files have proper copyright/license headers (if applicable)

**Estimated Time:** 20 minutes

---

## Implementation Checklist

### Phase 0: OAuth Verification ✅ COMPLETE
- [x] Create experiments/oauth-test.ts
- [x] Run OAuth test
- [x] Create experiments/token-expiry-test.ts
- [x] Run expiry test
- [x] Document findings in docs/oauth-findings.md

### Phase 1: Core Implementation ✅ COMPLETE
- [x] Update TokenValidation interface
- [x] Add TokenRefreshError class
- [x] Add REFRESH_BUFFER_MS constant
- [x] Add refreshPromise property
- [x] Enhance validateToken() method
- [x] Create performRefresh() method
- [x] Update getValidToken() method
- [x] Manual integration testing
- [x] Verify logs are correct

### Phase 2: Automated Testing ✅ COMPLETE
- [x] Setup Bun test infrastructure (using native test framework)
- [x] Write validateToken() tests (6 tests)
- [x] Write getValidToken() concurrency tests (2 tests)
- [x] Write performRefresh() error recovery tests (2 tests)
- [x] Write double-check pattern test (1 test)
- [x] Write refreshToken() tests (2 tests)
- [x] Write isAuthenticated() tests (2 tests)
- [x] Write edge case tests (1 test)
- [x] All tests passing (16/16)

### Phase 3: Documentation & Cleanup ✅ COMPLETE
- [x] Update README.md with token management section
- [x] Create troubleshooting.md
- [x] Create code-review-summary.md
- [x] Code review checklist complete
- [x] All documentation up to date

---

## Risk Management

### Risk 1: OAuth Verification Reveals SDK Limitations
**Mitigation:** Phase 0 designed to catch this early, can pivot implementation

### Risk 2: Jest Setup Issues with Bun
**Mitigation:** Bun has native test runner as fallback

### Risk 3: Race Conditions Not Caught by Tests
**Mitigation:** Manual stress testing with concurrent requests

### Risk 4: Production Credentials Different Format
**Mitigation:** Backward compatibility for tokens without expiresAt

---

## Rollback Plan

If critical issues discovered:

1. **Revert Changes:**
   ```bash
   git reset --hard HEAD~1
   git push --force
   ```

2. **Keep Documentation:**
   - All design docs remain valid
   - Can re-implement with fixes

3. **Communication:**
   - Document issues discovered
   - Update implementation plan with lessons learned

---

## Success Metrics

### Phase 0 Success ✅ ACHIEVED
- ✅ OAuth behavior documented (docs/oauth-findings.md)
- ✅ Decision made on implementation approach (manual OAuth with proactive refresh)

### Phase 1 Success ✅ ACHIEVED
- ✅ Zero authentication failures in manual testing
- ✅ Single OAuth call for 10 concurrent requests verified
- ✅ Service continues during transient failures (graceful degradation implemented)

### Phase 2 Success ✅ ACHIEVED
- ✅ All automated tests passing (16/16 tests)
- ✅ Test coverage comprehensive (validateToken, concurrency, error recovery, double-check)
- ✅ All critical paths tested

### Phase 3 Success ✅ ACHIEVED
- ✅ Documentation complete (README.md, troubleshooting.md, code-review-summary.md)
- ✅ Code review checklist complete (all items passed)
- ✅ Ready for production deployment

---

## Post-Implementation

### Monitoring
- Watch logs for refresh failures
- Track OAuth API call frequency
- Monitor 401 error rates

### Future Enhancements (Phase 4+)
- Configuration file for buffer settings
- Retry logic with exponential backoff
- Background refresh worker (optional)
- Metrics/monitoring integration

---

## Document History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2025-01-07 | Initial | Phased implementation plan created |
| 1.1 | 2025-01-07 | Update | Updated with completion status: Phases 0-2 complete, Phase 3 in progress |
