/**
 * Credential manager for discovering and managing Claude Code authentication
 */

import {
  ClaudeCredentials,
  ClaudeCredentialsSchema,
  OAuthToken,
  TokenValidation,
  CredentialsNotFoundError,
  TokenExpiredError,
  TokenRefreshError,
  AuthenticationError,
} from './types.js';
import { findCredentialFile, readJsonFile, writeJsonFile } from '../utils/file-utils.js';

// Proactive refresh buffer: refresh tokens 5 minutes before expiration
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes

export class CredentialManager {
  private cachedCredentials: ClaudeCredentials | null = null;
  private lastChecked = 0;
  private readonly CACHE_TTL = 30000; // 30 seconds
  private refreshPromise: Promise<string> | null = null;

  /**
   * Discover Claude Code credentials from standard locations
   */
  async discoverCredentials(): Promise<ClaudeCredentials | null> {
    // Use cache if still valid
    if (this.cachedCredentials && Date.now() - this.lastChecked < this.CACHE_TTL) {
      return this.cachedCredentials;
    }

    const credentialFile = await findCredentialFile();
    if (!credentialFile) {
      this.cachedCredentials = null;
      return null;
    }

    console.log(`Found credential file: ${credentialFile}`);

    try {
      const rawData = await readJsonFile(credentialFile);
      if (!rawData) {
        throw new Error('Credential file is empty or unreadable');
      }

      // Validate and parse credentials
      const credentials = ClaudeCredentialsSchema.parse(rawData);

      this.cachedCredentials = credentials;
      this.lastChecked = Date.now();

      return credentials;
    } catch (error) {
      throw new AuthenticationError(
        `Failed to parse credentials from ${credentialFile}: ${error}`,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * Get a valid access token, refreshing if needed
   */
  async getValidToken(): Promise<string> {
    const credentials = await this.discoverCredentials();
    if (!credentials) {
      throw new CredentialsNotFoundError();
    }

    const token = credentials.claudeAiOauth;
    const validation = this.validateToken(token);

    // Check if proactive or reactive refresh needed
    if (validation.shouldRefreshProactively || !validation.isValid) {
      // Reuse in-flight refresh if one exists (concurrency control)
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

  /**
   * Validate a token's status
   */
  validateToken(token: OAuthToken): TokenValidation {
    const now = Date.now();

    // If no expiration info, assume it's valid (for backward compatibility)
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

    // Check if within refresh buffer (proactive refresh)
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

  /**
   * Perform token refresh with double-check pattern and error handling
   * @private
   */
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
    const reason = latestValidation.isExpired ? 'expired' : 'proactive_refresh';
    console.log(`[${timestamp}] [Auth] Starting token refresh (reason: ${reason}, expiresIn: ${latestValidation.expiresIn}s)`);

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

  /**
   * Refresh an expired token using the refresh token
   */
  async refreshToken(refreshToken: string): Promise<Partial<OAuthToken>> {
    try {
      const response = await fetch('https://console.anthropic.com/v1/oauth/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-beta': 'oauth-2025-04-20',
        },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
      });

      if (!response.ok) {
        throw new Error(`Token refresh failed: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken, // Keep old refresh token if new one not provided
        expiresAt: data.expires_in ? Date.now() + (data.expires_in * 1000) : undefined,
        subscriptionType: data.subscription_type,
      };
    } catch (error) {
      throw new AuthenticationError(
        `Failed to refresh token: ${error}`,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * Save updated credentials back to the file
   */
  async saveCredentials(credentials: ClaudeCredentials): Promise<void> {
    const credentialFile = await findCredentialFile();
    if (!credentialFile) {
      // Save to the first default location if no existing file
      const defaultPath = '~/.claude/.credentials.json';
      await writeJsonFile(defaultPath, credentials);
      console.log(`Saved credentials to: ${defaultPath}`);
    } else {
      await writeJsonFile(credentialFile, credentials);
      console.log(`Updated credentials in: ${credentialFile}`);
    }

    // Update cache
    this.cachedCredentials = credentials;
    this.lastChecked = Date.now();
  }

  /**
   * Check if we have valid authentication
   */
  async isAuthenticated(): Promise<boolean> {
    try {
      await this.getValidToken();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get user profile information
   */
  async getUserProfile(): Promise<any> {
    const token = await this.getValidToken();

    try {
      const response = await fetch('https://api.anthropic.com/api/oauth/profile', {
        headers: {
          'Authorization': `Bearer ${token}`,
          'anthropic-beta': 'oauth-2025-04-20',
        },
      });

      if (!response.ok) {
        throw new Error(`Profile fetch failed: ${response.status} ${response.statusText}`);
      }

      return await response.json();
    } catch (error) {
      throw new AuthenticationError(
        `Failed to fetch user profile: ${error}`,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * Clear cached credentials (force re-discovery)
   */
  clearCache(): void {
    this.cachedCredentials = null;
    this.lastChecked = 0;
  }
}