/**
 * Authentication types and schemas for Claude Code credential discovery
 */

import { z } from 'zod';

// OAuth token schema from Claude Code credentials
export const OAuthTokenSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresAt: z.number().optional(),
  scopes: z.array(z.string()).default([]),
  subscriptionType: z.string().optional(),
  tokenType: z.string().default('Bearer'),
});

export type OAuthToken = z.infer<typeof OAuthTokenSchema>;

// Claude credentials schema (matches ccproxy format)
export const ClaudeCredentialsSchema = z.object({
  claudeAiOauth: OAuthTokenSchema,
});

export type ClaudeCredentials = z.infer<typeof ClaudeCredentialsSchema>;

// OAuth configuration from research
export interface OAuthConfig {
  baseUrl: string;
  tokenUrl: string;
  authorizeUrl: string;
  profileUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
}

// Default OAuth configuration (from ccproxy research)
export const DEFAULT_OAUTH_CONFIG: OAuthConfig = {
  baseUrl: 'https://console.anthropic.com',
  tokenUrl: 'https://console.anthropic.com/v1/oauth/token',
  authorizeUrl: 'https://claude.ai/oauth/authorize',
  profileUrl: 'https://api.anthropic.com/api/oauth/profile',
  clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e',
  redirectUri: 'http://localhost:54545/callback',
  scopes: ['claude'],
};

// User profile information
export const UserProfileSchema = z.object({
  account: z.object({
    uuid: z.string(),
    email: z.string(),
    full_name: z.string().optional(),
    display_name: z.string().optional(),
    has_claude_max: z.boolean().optional(),
    has_claude_pro: z.boolean().optional(),
  }).optional(),
  organization: z.object({
    uuid: z.string(),
    name: z.string(),
    organization_type: z.string().optional(),
    billing_type: z.string().optional(),
    rate_limit_tier: z.string().optional(),
  }).optional(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

// Token validation result
export interface TokenValidation {
  isValid: boolean;
  isExpired: boolean;
  needsRefresh: boolean;
  shouldRefreshProactively: boolean;
  expiresIn?: number;
}

// Authentication errors
export class AuthenticationError extends Error {
  constructor(message: string, public cause?: Error) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class CredentialsNotFoundError extends AuthenticationError {
  constructor(message = 'No Claude Code credentials found') {
    super(message);
    this.name = 'CredentialsNotFoundError';
  }
}

export class TokenExpiredError extends AuthenticationError {
  constructor(message = 'Authentication token has expired', cause?: Error) {
    super(message, cause);
    this.name = 'TokenExpiredError';
  }
}

export class TokenRefreshError extends AuthenticationError {
  constructor(message: string, cause?: Error) {
    super(message, cause);
    this.name = 'TokenRefreshError';
  }
}