/**
 * Claude Agent SDK client wrapper with credential management
 */

import { query, type Query, type Options } from '@anthropic-ai/claude-agent-sdk';
import { CredentialManager } from '../auth/credential-manager.js';
import { AuthenticationError } from '../auth/types.js';

export interface MessageOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  tools?: string[];
  abortController?: AbortController;
}

export interface ClaudeResponse {
  id: string;
  type: 'message';
  role: 'assistant';
  content: Array<{
    type: 'text';
    text: string;
  }>;
  model: string;
  stop_reason: string | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
  };
}

export class ClaudeAgentClient {
  private credentialManager: CredentialManager;

  constructor(credentialManager: CredentialManager) {
    this.credentialManager = credentialManager;
  }

  /**
   * Send a message to Claude and get a response
   */
  async sendMessage(
    message: string,
    options: MessageOptions = {}
  ): Promise<ClaudeResponse> {
    // Ensure we have valid authentication
    const isAuthenticated = await this.credentialManager.isAuthenticated();
    if (!isAuthenticated) {
      throw new AuthenticationError('No valid Claude Code credentials found');
    }

    try {
      // Create query options
      const queryOptions: Options = {
        model: options.model || 'claude-sonnet-4-5',
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        allowedTools: options.tools,
        abortController: options.abortController,
      };

      // Start the query
      const queryResult = query({
        prompt: message,
        options: queryOptions,
      });

      // Collect all messages
      const messages = [];
      let lastMessage: any = null;

      for await (const msg of queryResult) {
        messages.push(msg);
        lastMessage = msg;

        // Look for assistant responses
        if (msg.type === 'assistant') {
          break;
        }

        // Also check for any message that looks like a response
        if (msg.content && typeof msg.content === 'string') {
          break;
        }
      }

      // Find the assistant response - be more flexible
      let assistantMessage = messages.find(
        (msg) => msg.type === 'assistant'
      );

      // If no assistant message, look for any message with content
      if (!assistantMessage) {
        assistantMessage = messages.find(
          (msg) => msg.content && typeof msg.content === 'string'
        );
      }

      if (!assistantMessage) {
        throw new Error(`No assistant response received. Got ${messages.length} messages of types: ${messages.map(m => m.type).join(', ')}`);
      }

      // Convert to standard Claude API format
      return this.convertToClaudeResponse(assistantMessage, lastMessage);
    } catch (error) {
      if (error instanceof Error && error.message.includes('authentication')) {
        throw new AuthenticationError(`Claude Agent SDK authentication failed: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Stream a message to Claude
   */
  async *streamMessage(
    message: string,
    options: MessageOptions = {}
  ): AsyncGenerator<Partial<ClaudeResponse>, void, unknown> {
    // Ensure we have valid authentication
    const isAuthenticated = await this.credentialManager.isAuthenticated();
    if (!isAuthenticated) {
      throw new AuthenticationError('No valid Claude Code credentials found');
    }

    try {
      const queryOptions: Options = {
        model: options.model || 'claude-sonnet-4-5',
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        allowedTools: options.tools,
        abortController: options.abortController,
      };

      const queryResult = query({
        prompt: message,
        options: queryOptions,
      });

      let sessionId: string | undefined;
      let messageId: string | undefined;

      for await (const msg of queryResult) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          sessionId = msg.session_id;
          messageId = msg.uuid;
          continue;
        }

        if (msg.type === 'assistant') {
          // Convert to streaming format
          yield {
            id: messageId || 'unknown',
            type: 'message',
            role: 'assistant',
            content: msg.content ? [{ type: 'text', text: msg.content }] : [],
            model: msg.model || 'claude-sonnet-4-5',
            stop_reason: msg.stop_reason || null,
          };

          if (msg.stop_reason) {
            break;
          }
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('authentication')) {
        throw new AuthenticationError(`Claude Agent SDK authentication failed: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Create a new conversation session
   */
  async createSession(): Promise<string> {
    const isAuthenticated = await this.credentialManager.isAuthenticated();
    if (!isAuthenticated) {
      throw new AuthenticationError('No valid Claude Code credentials found');
    }

    // The Claude Agent SDK manages sessions internally
    // Return a generated session ID for API compatibility
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Check if the client is properly authenticated
   */
  async isAuthenticated(): Promise<boolean> {
    return await this.credentialManager.isAuthenticated();
  }

  /**
   * Get available models (production-ready Claude models as of October 2025)
   */
  async getModels(): Promise<string[]> {
    return [
      // Current production models (recommended)
      'claude-sonnet-4-5-20250929',  // Latest Sonnet 4.5
      'claude-sonnet-4-5',           // Alias for latest Sonnet 4.5
      'claude-haiku-4-5-20251001',   // Latest Haiku 4.5
      'claude-haiku-4-5',            // Alias for latest Haiku 4.5
      'claude-opus-4-1-20250805',    // Latest Opus 4.1
      'claude-opus-4-1',             // Alias for latest Opus 4.1

      // Legacy models (for compatibility)
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-20250219',
      'claude-opus-4-20250514',
      'claude-3-5-haiku-20241022',
      'claude-3-haiku-20240307',

      // Deprecated models (scheduled for retirement)
      'claude-3-5-sonnet-20241022',
      'claude-3-5-sonnet-20240620',
    ];
  }

  /**
   * Convert Claude Agent SDK message to standard Claude API format
   */
  private convertToClaudeResponse(assistantMessage: any, lastMessage: any): ClaudeResponse {
    // The Claude Agent SDK wraps the actual Claude API response in a "message" property
    const actualMessage = assistantMessage.message || assistantMessage;

    console.log('🔄 Converting assistant message:', JSON.stringify(actualMessage, null, 2));

    return {
      id: actualMessage.id || lastMessage?.uuid || `msg_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      content: actualMessage.content || [],
      model: actualMessage.model || 'claude-sonnet-4-5',
      stop_reason: actualMessage.stop_reason || 'end_turn',
      usage: {
        input_tokens: actualMessage.usage?.input_tokens || 0,
        output_tokens: actualMessage.usage?.output_tokens || 0,
      },
    };
  }
}