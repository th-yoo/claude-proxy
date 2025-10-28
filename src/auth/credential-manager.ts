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
  AuthenticationError,
} from './types.js';
import { findCredentialFile, readJsonFile, writeJsonFile } from '../utils/file-utils.js';

export class CredentialManager {
  private cachedCredentials: ClaudeCredentials | null = null;
  private lastChecked = 0;
  private readonly CACHE_TTL = 30000; // 30 seconds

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

    if (!validation.isValid) {
      if (validation.needsRefresh) {
        // Token is expired but we have a refresh token
        const refreshedToken = await this.refreshToken(token.refreshToken);

        // Update credentials with new token
        credentials.claudeAiOauth = { ...token, ...refreshedToken };
        await this.saveCredentials(credentials);

        return refreshedToken.accessToken;
      } else {
        throw new TokenExpiredError('Token is expired and cannot be refreshed');
      }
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