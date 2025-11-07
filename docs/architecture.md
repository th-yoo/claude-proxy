# Architecture: Authentication Token Refresh System

## Document Information
- **Date:** 2025-01-07
- **Version:** 1.0
- **Status:** Draft
- **Priority:** P1 Implementation

## Design Philosophy

1. **Minimal new classes** - Enhance existing CredentialManager rather than creating new abstractions
2. **Clear separation of concerns** - Validation, refresh, and storage are distinct responsibilities
3. **Testable** - Each method can be unit tested independently
4. **Simple** - Avoid premature optimization and unnecessary complexity

---

## System Overview

### High-Level Architecture

```
Request Flow:
┌─────────────────────────────────────────────────────────────┐
│ HTTP Request → ClaudeAgentClient.sendMessage()             │
└─────────────────┬───────────────────────────────────────────┘
                  │
                  ↓
┌─────────────────────────────────────────────────────────────┐
│ CredentialManager.getValidToken()                           │
│  1. Load credentials from cache/disk                        │
│  2. Validate token (check expiration + buffer)              │
│  3. If needs refresh → performRefresh()                     │
│  4. Return valid access token                               │
└─────────────────┬───────────────────────────────────────────┘
                  │
                  ↓ (if refresh needed)
┌─────────────────────────────────────────────────────────────┐
│ CredentialManager.performRefresh()                          │
│  1. Check if refresh already in-flight → reuse promise      │
│  2. Double-check token still needs refresh                  │
│  3. Call Anthropic OAuth endpoint                           │
│  4. Save new token to disk                                  │
│  5. Return new access token                                 │
└─────────────────────────────────────────────────────────────┘
```

---

## Class Diagram

```mermaid
classDiagram
    class CredentialManager {
        -ClaudeCredentials cachedCredentials
        -number lastChecked
        -number CACHE_TTL
        -Promise~string~ refreshPromise
        -number REFRESH_BUFFER_MS

        +discoverCredentials() Promise~ClaudeCredentials~
        +getValidToken() Promise~string~
        +validateToken(token) TokenValidation
        +isAuthenticated() Promise~boolean~
        +clearCache() void

        -performRefresh(credentials) Promise~string~
        -refreshToken(refreshToken) Promise~Partial~OAuthToken~~
        -saveCredentials(credentials) Promise~void~
    }

    class TokenValidation {
        <<interface>>
        +boolean isValid
        +boolean isExpired
        +boolean needsRefresh
        +boolean shouldRefreshProactively
        +number expiresIn
    }

    class ClaudeCredentials {
        <<interface>>
        +OAuthToken claudeAiOauth
    }

    class OAuthToken {
        <<interface>>
        +string accessToken
        +string refreshToken
        +number expiresAt
        +string[] scopes
        +string subscriptionType
        +string tokenType
    }

    class AuthenticationError {
        <<Error>>
        +string message
        +Error cause
        +string name
    }

    class TokenExpiredError {
        <<Error>>
        +string message
        +Error cause
    }

    class TokenRefreshError {
        <<Error>>
        +string message
        +Error cause
    }

    class ClaudeAgentClient {
        -CredentialManager credentialManager
        +sendMessage(message, options) Promise~ClaudeResponse~
        +streamMessage(message, options) AsyncGenerator
        +isAuthenticated() Promise~boolean~
    }

    CredentialManager --> ClaudeCredentials : manages
    CredentialManager --> TokenValidation : returns
    CredentialManager --> AuthenticationError : throws
    ClaudeCredentials --> OAuthToken : contains
    CredentialManager --> TokenExpiredError : throws
    CredentialManager --> TokenRefreshError : throws
    TokenExpiredError --|> AuthenticationError : extends
    TokenRefreshError --|> AuthenticationError : extends
    ClaudeAgentClient --> CredentialManager : uses
```

---

## Class Responsibilities

### CredentialManager (Enhanced)

**Role:** Central orchestrator for credential lifecycle management

#### Public Methods

**`discoverCredentials(): Promise<ClaudeCredentials | null>`**
- Loads credentials from disk with 30-second caching
- Searches standard credential paths
- Validates credential format with Zod schema
- Returns null if no credentials found

**`getValidToken(): Promise<string>`**
- **Main entry point** for obtaining valid access tokens
- Checks token validity including buffer period
- Triggers proactive or reactive refresh as needed
- Reuses in-flight refresh promises for concurrency control
- Returns valid access token or throws error

**`validateToken(token: OAuthToken): TokenValidation`**
- Evaluates token expiration status
- Calculates time until expiration
- Determines if proactive refresh needed (within buffer)
- Handles tokens without expiration info (backward compat)
- Pure function - no side effects

**`isAuthenticated(): Promise<boolean>`**
- Health check for authentication status
- Attempts to get valid token
- Returns true if successful, false otherwise
- Used by server startup validation

**`clearCache(): void`**
- Forces credential reload from disk on next access
- Clears cached credentials and timestamp
- Useful for testing and manual refresh scenarios

#### Private Methods

**`performRefresh(credentials: ClaudeCredentials): Promise<string>`**
- Orchestrates token refresh with concurrency control
- Implements double-check pattern
- Handles errors with graceful degradation
- Saves updated credentials to disk
- Returns new access token

**`refreshToken(refreshToken: string): Promise<Partial<OAuthToken>>`**
- Makes direct OAuth API call to Anthropic
- Uses `fetch()` with proper headers
- Parses and validates response
- Returns new token data
- Throws on network/API errors

**`saveCredentials(credentials: ClaudeCredentials): Promise<void>`**
- Persists updated credentials to disk
- Updates cache after successful save
- Maintains file permissions (600)
- Handles directory creation

#### Key Properties

**`refreshPromise: Promise<string> | null`**
- Stores currently executing refresh operation
- Enables promise reuse for concurrency control
- Set to null after refresh completes
- Prevents duplicate OAuth API calls

**`REFRESH_BUFFER_MS: number` (constant)**
- Fixed at 300000ms (5 minutes)
- Defined once - no duplication
- Threshold for proactive refresh
- Matches ccproxy-api default

**`cachedCredentials: ClaudeCredentials | null`**
- In-memory cache of loaded credentials
- Reduces disk I/O
- Invalidated every 30 seconds (CACHE_TTL)

---

### TokenValidation (Interface)

**Role:** Structured return type for token validation logic

```typescript
interface TokenValidation {
  isValid: boolean;                    // False if token expired
  isExpired: boolean;                  // True if past expiration
  needsRefresh: boolean;               // True if expired AND has refresh token
  shouldRefreshProactively: boolean;   // NEW: True if within buffer window
  expiresIn?: number;                  // Seconds until expiration (0 if expired)
}
```

**Design Rationale:**
- Single source of truth for token status
- Avoids multiple separate validation checks
- Makes test assertions clear
- Self-documenting code

---

### Error Class Hierarchy

**Role:** Typed error hierarchy for proper error handling

```
AuthenticationError (Base)
├── TokenExpiredError      - Token expired and refresh failed
├── TokenRefreshError      - Refresh operation failed
├── CredentialsNotFoundError - No credentials file found
└── [existing errors...]
```

#### AuthenticationError (Base)
```typescript
export class AuthenticationError extends Error {
  constructor(message: string, public cause?: Error) {
    super(message);
    this.name = 'AuthenticationError';
  }
}
```

#### TokenExpiredError
```typescript
export class TokenExpiredError extends AuthenticationError {
  constructor(message = 'Authentication token has expired', cause?: Error) {
    super(message, cause);
    this.name = 'TokenExpiredError';
  }
}
```

**Use Case:** When token expired AND refresh fails

#### TokenRefreshError (NEW)
```typescript
export class TokenRefreshError extends AuthenticationError {
  constructor(message: string, cause?: Error) {
    super(message, cause);
    this.name = 'TokenRefreshError';
  }
}
```

**Use Case:** When refresh operation fails but might be transient

---

## Sequence Diagrams

### getValidToken() Flow

```mermaid
sequenceDiagram
    participant Client as ClaudeAgentClient
    participant CM as CredentialManager
    participant Disk as Credential File
    participant OAuth as Anthropic OAuth API

    Client->>CM: getValidToken()
    CM->>CM: discoverCredentials()
    CM->>Disk: Load credentials
    Disk-->>CM: ClaudeCredentials

    CM->>CM: validateToken(token)

    alt Token needs refresh (expired or within buffer)
        CM->>CM: Check refreshPromise exists?

        alt Refresh already in-flight
            CM-->>CM: Wait for existing refreshPromise
        else No refresh in-flight
            CM->>CM: Create new refreshPromise
            CM->>CM: performRefresh()
            CM->>CM: Double-check still needs refresh

            alt Still needs refresh
                CM->>OAuth: POST /v1/oauth/token
                OAuth-->>CM: New token
                CM->>Disk: Save new credentials
            end

            CM->>CM: Clear refreshPromise
        end
    end

    CM-->>Client: accessToken
```

---

### performRefresh() Flow with Error Recovery

```mermaid
flowchart TD
    Start([performRefresh called]) --> LoadCreds[Load latest credentials from disk]
    LoadCreds --> Validate[Validate token again - double-check]

    Validate --> StillNeedsRefresh{Still needs refresh?}
    StillNeedsRefresh -->|No| ReturnExisting[Return existing token]
    StillNeedsRefresh -->|Yes| CallOAuth[Call OAuth refresh endpoint]

    CallOAuth --> Success{Refresh successful?}

    Success -->|Yes| SaveCreds[Save new credentials to disk]
    SaveCreds --> LogSuccess[Log: Token refresh successful]
    LogSuccess --> ReturnNew[Return new access token]

    Success -->|No| CheckExpired{Is token expired?}
    CheckExpired -->|Yes| LogError[Log: ERROR - Token expired and refresh failed]
    LogError --> ThrowError[Throw TokenExpiredError]

    CheckExpired -->|No| LogWarning[Log: WARNING - Refresh failed but token still valid]
    LogWarning --> ReturnExisting2[Return existing token]

    ReturnNew --> End([End])
    ReturnExisting --> End
    ReturnExisting2 --> End
    ThrowError --> End
```

---

## State Diagram: Token Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Fresh: New token issued

    Fresh --> Valid: Time passes<br/>expiresIn > 5 min
    Valid --> WithinBuffer: Time passes<br/>expiresIn ≤ 5 min
    WithinBuffer --> Refreshing: Request arrives<br/>Proactive refresh triggered

    Refreshing --> Fresh: Refresh succeeds
    Refreshing --> Degraded: Refresh fails<br/>Token not yet expired
    Refreshing --> Expired: Refresh fails<br/>Token expired

    Degraded --> WithinBuffer: Still within buffer
    Degraded --> Expired: Time runs out

    Expired --> [*]: User must re-authenticate

    note right of WithinBuffer
        REFRESH_BUFFER_MS = 5 minutes
        Proactive refresh zone
    end note

    note right of Degraded
        Fallback state
        Service continues with warning
    end note
```

---

## Key Design Decisions

### Decision 1: Single Class Enhancement (Not Multiple Classes)

**Decision:** Enhance existing `CredentialManager` rather than creating separate classes

**Rationale:**
- User wants minimal complexity for prototype
- CredentialManager already handles credentials - keep related logic together
- Avoid premature abstraction
- Easier to test and maintain

**Alternative Considered:** Separate `TokenRefresher` class
**Rejected Because:** Adds unnecessary indirection for simple refresh logic

---

### Decision 2: Promise Reuse for Concurrency (Not Mutex/Lock)

**Decision:** Use Promise reuse pattern for concurrency control

**Rationale:**
- JavaScript is single-threaded - no true mutex needed
- Promise reuse is idiomatic TypeScript pattern
- Simpler than async-lock library
- Zero external dependencies

**Implementation:**
```typescript
if (this.refreshPromise) {
  return await this.refreshPromise; // Reuse in-flight refresh
}
```

**Alternative Considered:** async-lock npm package
**Rejected Because:** Adds dependency, overkill for single-threaded JS

---

### Decision 3: Double-Check Pattern After "Lock"

**Decision:** Re-validate token after acquiring refresh promise

**Rationale:**
- Prevents race condition: Token could have been refreshed while waiting
- Copied from ccproxy-api's proven pattern
- Minimal overhead (single validation call)
- Eliminates unnecessary OAuth API calls

**Implementation:**
```typescript
async performRefresh(credentials: ClaudeCredentials): Promise<string> {
  // DOUBLE-CHECK: reload from disk after "acquiring lock"
  const latestCreds = await this.discoverCredentials();
  const validation = this.validateToken(latestCreds.claudeAiOauth);

  if (!validation.shouldRefreshProactively && validation.isValid) {
    return latestCreds.claudeAiOauth.accessToken; // Another request refreshed
  }
  // ... proceed with refresh
}
```

---

### Decision 4: Graceful Degradation (Not Hard Fail)

**Decision:** Continue with existing token if refresh fails but token still valid

**Rationale:**
- Availability > strict consistency for prototype
- Better user experience during transient errors
- Matches ccproxy-api behavior
- OAuth endpoint outages don't cascade to service outage

**Trade-off:** Could use slightly stale token (seconds/minutes), but service stays up

**Implementation:**
```typescript
try {
  return await this.performRefresh(credentials);
} catch (error) {
  if (validation.isExpired) {
    throw new TokenExpiredError('Token expired and refresh failed');
  }

  console.warn(`⚠️  Token refresh failed but token still valid for ${validation.expiresIn}s`);
  return token.accessToken; // Fallback
}
```

---

### Decision 5: Hard-Coded Buffer (Not Configurable)

**Decision:** Hard-code 5-minute refresh buffer as constant

**Rationale:**
- User confirmed: "hard code is enough"
- Defined in single location (no duplication)
- Can be made configurable later if needed
- Matches industry standard (ccproxy-api default)

**Implementation:**
```typescript
// Defined ONCE at top of CredentialManager
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes
```

---

### Decision 6: Native Console Logging (Not Winston)

**Decision:** Use native `console.log/warn/error` methods

**Rationale:**
- User discouraged winston: "too heavy, performance degradation"
- No dependencies needed
- Sufficient for prototype phase
- Easy to replace with structured logger later

**Log Format:**
```typescript
const timestamp = new Date().toISOString();
console.log(`[${timestamp}] [Auth] Token refresh successful (newExpiresIn: 3600s)`);
```

---

## File Structure After Implementation

```
src/auth/
├── types.ts                    # Interfaces and error classes
│   ├── OAuthToken             # (existing)
│   ├── ClaudeCredentials      # (existing)
│   ├── TokenValidation        # (enhanced with shouldRefreshProactively)
│   ├── AuthenticationError    # (existing)
│   ├── TokenExpiredError      # (existing)
│   └── TokenRefreshError      # (NEW)
│
└── credential-manager.ts       # Main implementation
    └── CredentialManager      # (enhanced with refresh logic)
        ├── REFRESH_BUFFER_MS   # NEW constant
        ├── refreshPromise      # NEW property
        ├── getValidToken()     # MODIFIED (add proactive refresh)
        ├── validateToken()     # MODIFIED (add shouldRefreshProactively)
        └── performRefresh()    # NEW private method
```

---

## Testing Strategy

### Unit Tests (with Jest + Mocked fetch)

**Test File:** `tests/auth/credential-manager.test.ts`

#### Test Suite Structure

```typescript
describe('CredentialManager', () => {
  describe('validateToken', () => {
    it('should trigger proactive refresh at 5-minute threshold')
    it('should mark token as expired when past expiration')
    it('should handle tokens without expiration info')
  });

  describe('getValidToken concurrency', () => {
    it('should reuse refresh promise for concurrent requests')
    it('should not call OAuth endpoint twice for parallel calls')
  });

  describe('performRefresh error recovery', () => {
    it('should use existing token when refresh fails but token valid')
    it('should throw error when refresh fails and token expired')
    it('should log warning for fallback scenarios')
  });

  describe('double-check pattern', () => {
    it('should skip refresh if token refreshed while waiting')
  });
});
```

---

## Performance Considerations

### Refresh Overhead
- **Proactive refresh:** ~200-500ms for OAuth API call
- **Triggers:** Only when within 5-minute buffer
- **Frequency:** At most once per hour (typical token lifetime)

### Memory Usage
- **Cache:** Single credentials object (~1KB)
- **Promise:** Reference to in-flight promise (negligible)
- **Total overhead:** < 10KB

### Network Usage
- **OAuth API calls:** Reduced by 90% vs reactive-only (no duplicates)
- **Bandwidth:** ~1KB per refresh
- **Rate limiting:** Respects Anthropic limits (no spam)

---

## Security Considerations

### Token Storage
- Credentials saved with 600 permissions (owner-read-only)
- No tokens logged (only expiration times)
- Cache cleared on process exit

### Error Messages
- No sensitive data in error messages
- Detailed messages only logged to console (not sent to client)
- Stack traces not exposed to end users

### OAuth Flow
- Uses official Anthropic OAuth endpoint
- Refresh tokens never transmitted except to OAuth endpoint
- HTTPS only (enforced by fetch)

---

## Monitoring & Observability

### Logged Events

**INFO Level:**
- Token validation results
- Successful refresh operations
- Token lifetimes

**WARN Level:**
- Refresh failures with fallback
- Degraded mode operations
- Tokens without expiration info

**ERROR Level:**
- Critical authentication failures
- OAuth endpoint unreachable
- Token expired and refresh failed

### Log Format Example

```
[2025-01-07T12:00:00.123Z] [Auth] Token validation: expiresIn=240s, shouldRefreshProactively=true
[2025-01-07T12:00:01.456Z] [Auth] Starting token refresh (reason: proactive_refresh, expiresIn: 240s)
[2025-01-07T12:00:02.789Z] [Auth] Token refresh successful (newExpiresIn: 3600s)
```

---

## Future Enhancements (Out of Scope for P1)

### Phase 2 Additions
- Configuration file for buffer settings
- Retry logic with exponential backoff
- Structured logging with pino or similar
- Startup validation check

### Phase 3 Additions
- Background refresh worker (optional)
- Storage abstraction layer
- Metrics collection hooks
- Integration with monitoring systems

---

## Appendix: Comparison with ccproxy-api

| Aspect | ccproxy-api (Python) | claude-proxy (TypeScript) |
|--------|---------------------|--------------------------|
| **Refresh Strategy** | Proactive with buffer | Proactive with buffer ✅ |
| **Buffer Period** | 300s (configurable) | 300s (hard-coded) |
| **Concurrency Control** | asyncio.Lock | Promise reuse ✅ |
| **Double-Check** | Yes | Yes ✅ |
| **Error Recovery** | Graceful fallback | Graceful fallback ✅ |
| **Logging** | Structured (Python logging) | Native console.* |
| **Configuration** | File-based | Hard-coded |
| **Storage** | Multi-backend | File only |
| **Background Refresh** | No | No ✅ |

**Legend:** ✅ = Matches or exceeds ccproxy-api

---

## Document History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2025-01-07 | Initial | Architecture design with diagrams |
