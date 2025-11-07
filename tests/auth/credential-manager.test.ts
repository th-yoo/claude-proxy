/**
 * Unit tests for CredentialManager token refresh functionality
 * Using Bun's native test framework
 */

import { describe, it, expect, beforeEach, afterEach, mock, spyOn } from "bun:test";
import { CredentialManager } from '../../src/auth/credential-manager';
import type { OAuthToken } from '../../src/auth/types';
import { TokenExpiredError } from '../../src/auth/types';
import * as fileUtils from '../../src/utils/file-utils';

describe('CredentialManager', () => {
  let credentialManager: CredentialManager;
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    credentialManager = new CredentialManager();
    originalFetch = global.fetch;

    // Suppress console output for cleaner test output
    spyOn(console, 'log').mockImplementation(() => {});
    spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('validateToken()', () => {
    it('should return shouldRefreshProactively=true when token expires in 4 minutes', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + (4 * 60 * 1000), // 4 minutes from now
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.isValid).toBe(true);
      expect(validation.isExpired).toBe(false);
      expect(validation.shouldRefreshProactively).toBe(true);
      expect(validation.expiresIn).toBeGreaterThan(230);
      expect(validation.expiresIn).toBeLessThan(250);
    });

    it('should return shouldRefreshProactively=false when token expires in 6 minutes', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + (6 * 60 * 1000), // 6 minutes from now
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.isValid).toBe(true);
      expect(validation.isExpired).toBe(false);
      expect(validation.shouldRefreshProactively).toBe(false);
      expect(validation.expiresIn).toBeGreaterThan(350);
    });

    it('should detect expired tokens correctly', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() - (5 * 60 * 1000), // Expired 5 minutes ago
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.isValid).toBe(false);
      expect(validation.isExpired).toBe(true);
      expect(validation.needsRefresh).toBe(true);
      expect(validation.shouldRefreshProactively).toBe(false);
      expect(validation.expiresIn).toBe(0);
    });

    it('should handle tokens without expiration info (backward compatibility)', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        scopes: ['claude'],
        tokenType: 'Bearer',
        // No expiresAt field
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.isValid).toBe(true);
      expect(validation.isExpired).toBe(false);
      expect(validation.needsRefresh).toBe(false);
      expect(validation.shouldRefreshProactively).toBe(false);
    });

    it('should correctly calculate expiresIn seconds', () => {
      const futureTime = Date.now() + (10 * 60 * 1000); // 10 minutes from now
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: futureTime,
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.expiresIn).toBeGreaterThan(590);
      expect(validation.expiresIn).toBeLessThan(610);
    });

    it('should handle token expiring exactly at buffer threshold (300s)', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + (5 * 60 * 1000), // Exactly 5 minutes
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      // At exactly 5 minutes, should trigger proactive refresh
      expect(validation.shouldRefreshProactively).toBe(true);
    });
  });

  describe('getValidToken() - Concurrency Control', () => {
    beforeEach(() => {
      // Mock credential file discovery
      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue('/mock/path/credentials.json');
      spyOn(fileUtils, 'readJsonFile').mockResolvedValue({
        claudeAiOauth: {
          accessToken: 'old-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() + (4 * 60 * 1000), // Within buffer
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      });
      spyOn(fileUtils, 'writeJsonFile').mockResolvedValue();

      // Mock successful OAuth refresh
      global.fetch = mock(async () => ({
        ok: true,
        json: async () => ({
          access_token: 'new-token',
          refresh_token: 'new-refresh',
          expires_in: 3600,
        }),
      })) as typeof global.fetch;
    });

    it('should reuse refresh promise for concurrent requests', async () => {
      // Clear cache to force refresh
      credentialManager.clearCache();

      // Fire 10 concurrent requests
      const promises = Array(10).fill(null).map(() =>
        credentialManager.getValidToken()
      );

      const tokens = await Promise.all(promises);

      // All tokens should be the same
      expect(tokens.every(t => t === tokens[0])).toBe(true);

      // Should only call OAuth endpoint ONCE
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('should not duplicate refresh operations', async () => {
      credentialManager.clearCache();

      // First request triggers refresh
      const promise1 = credentialManager.getValidToken();

      // Second request should reuse the same refresh promise
      const promise2 = credentialManager.getValidToken();

      const [token1, token2] = await Promise.all([promise1, promise2]);

      expect(token1).toBe(token2);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('getValidToken() - Error Recovery', () => {
    it('should use existing token when refresh fails but token still valid', async () => {
      const validTokenExpiresIn3Min = {
        claudeAiOauth: {
          accessToken: 'valid-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() + (3 * 60 * 1000), // Valid for 3 more minutes
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      };

      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue('/mock/path/credentials.json');
      spyOn(fileUtils, 'readJsonFile').mockResolvedValue(validTokenExpiresIn3Min);

      // Mock refresh failure
      global.fetch = mock(async () => {
        throw new Error('Network error');
      }) as typeof global.fetch;

      credentialManager.clearCache();

      // Should fallback to existing token
      const token = await credentialManager.getValidToken();

      expect(token).toBe('valid-token');
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('Token refresh failed but token still valid')
      );
    });

    it('should throw error when refresh fails and token expired', async () => {
      const expiredToken = {
        claudeAiOauth: {
          accessToken: 'expired-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() - (5 * 60 * 1000), // Expired 5 minutes ago
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      };

      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue('/mock/path/credentials.json');
      spyOn(fileUtils, 'readJsonFile').mockResolvedValue(expiredToken);

      // Mock refresh failure
      global.fetch = mock(async () => {
        throw new Error('Invalid refresh token');
      }) as typeof global.fetch;

      credentialManager.clearCache();

      await expect(credentialManager.getValidToken()).rejects.toThrow(TokenExpiredError);
      await expect(credentialManager.getValidToken()).rejects.toThrow('Token expired');
      await expect(credentialManager.getValidToken()).rejects.toThrow('claude /login');
    });
  });

  describe('performRefresh() - Double-Check Pattern', () => {
    beforeEach(() => {
      // Mock OAuth endpoint (should NOT be called in double-check scenario)
      global.fetch = mock(async () => ({
        ok: true,
        json: async () => ({
          access_token: 'new-token',
          refresh_token: 'new-refresh',
          expires_in: 3600,
        }),
      })) as typeof global.fetch;
    });

    it('should skip refresh if token already refreshed by another request', async () => {
      // Setup: Token initially within buffer
      const initialCreds = {
        claudeAiOauth: {
          accessToken: 'old-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() + (4 * 60 * 1000),
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      };

      // After "acquiring lock", token is now fresh (someone else refreshed it)
      const refreshedCreds = {
        claudeAiOauth: {
          accessToken: 'already-refreshed-token',
          refreshToken: 'new-refresh',
          expiresAt: Date.now() + (60 * 60 * 1000), // 1 hour
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      };

      let discoverCallCount = 0;
      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue('/mock/path/credentials.json');

      // Mock to bypass cache by creating new CredentialManager for second call
      const originalDiscoverCredentials = credentialManager.discoverCredentials.bind(credentialManager);
      spyOn(credentialManager, 'discoverCredentials' as any).mockImplementation(async () => {
        discoverCallCount++;
        if (discoverCallCount === 1) {
          // First call: return initial credentials via actual implementation
          spyOn(fileUtils, 'readJsonFile').mockResolvedValue(initialCreds);
          return originalDiscoverCredentials();
        } else {
          // Second call (double-check): return already-refreshed credentials
          spyOn(fileUtils, 'readJsonFile').mockResolvedValue(refreshedCreds);
          return refreshedCreds;
        }
      });

      credentialManager.clearCache();

      const token = await credentialManager.getValidToken();

      // Should use the already-refreshed token
      expect(token).toBe('already-refreshed-token');

      // Should NOT call OAuth endpoint (double-check prevented it)
      expect(global.fetch).not.toHaveBeenCalled();

      // Should log that refresh was skipped
      expect(console.log).toHaveBeenCalledWith(
        expect.stringContaining('Token already refreshed by another request')
      );
    });
  });

  describe('refreshToken()', () => {
    it('should make correct OAuth API call', async () => {
      const mockFetchFn = mock(async () => ({
        ok: true,
        json: async () => ({
          access_token: 'new-token',
          refresh_token: 'new-refresh',
          expires_in: 3600,
        }),
      }));

      global.fetch = mockFetchFn as typeof global.fetch;

      const result = await credentialManager.refreshToken('test-refresh-token');

      expect(mockFetchFn).toHaveBeenCalledWith(
        'https://console.anthropic.com/v1/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'anthropic-beta': 'oauth-2025-04-20',
          },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: 'test-refresh-token',
          }),
        }
      );

      expect(result.accessToken).toBe('new-token');
      expect(result.refreshToken).toBe('new-refresh');
    });

    it('should throw error on OAuth API failure', async () => {
      global.fetch = mock(async () => ({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
      })) as typeof global.fetch;

      await expect(
        credentialManager.refreshToken('invalid-token')
      ).rejects.toThrow('Token refresh failed: 401 Unauthorized');
    });
  });

  describe('isAuthenticated()', () => {
    it('should return true when credentials are valid', async () => {
      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue('/mock/path/credentials.json');
      spyOn(fileUtils, 'readJsonFile').mockResolvedValue({
        claudeAiOauth: {
          accessToken: 'valid-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() + (60 * 60 * 1000),
          scopes: ['claude'],
          tokenType: 'Bearer',
        },
      });

      credentialManager.clearCache();

      const result = await credentialManager.isAuthenticated();

      expect(result).toBe(true);
    });

    it('should return false when credentials are not found', async () => {
      spyOn(fileUtils, 'findCredentialFile').mockResolvedValue(null);

      credentialManager.clearCache();

      const result = await credentialManager.isAuthenticated();

      expect(result).toBe(false);
    });
  });

  describe('Edge Cases', () => {
    it('should handle missing refresh token in expired token', () => {
      const token: OAuthToken = {
        accessToken: 'test-token',
        refreshToken: '',
        expiresAt: Date.now() - (5 * 60 * 1000),
        scopes: ['claude'],
        tokenType: 'Bearer',
      };

      const validation = credentialManager.validateToken(token);

      expect(validation.isExpired).toBe(true);
      expect(validation.needsRefresh).toBe(false); // No refresh token available
    });
  });
});
