/**
 * HTTP server implementation using standard Node.js modules
 */

import { createServer, IncomingMessage, ServerResponse } from 'http';
import { URL } from 'url';
import { ClaudeAgentClient } from '../claude/agent-client.js';
import { CredentialManager } from '../auth/credential-manager.js';

export interface ServerConfig {
  port?: number;
  host?: string;
}

export class HttpServer {
  private server = createServer(this.handleRequest.bind(this));
  private claudeClient: ClaudeAgentClient;
  private credentialManager: CredentialManager;

  constructor(config: ServerConfig = {}) {
    this.credentialManager = new CredentialManager();
    this.claudeClient = new ClaudeAgentClient(this.credentialManager);
  }

  /**
   * Start the server
   */
  async listen(port: number = 3000, host: string = 'localhost'): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.listen(port, host, () => {
        console.log(`🚀 Claude Proxy Server running on http://${host}:${port}`);
        console.log(`📚 API Documentation: http://${host}:${port}/docs`);
        resolve();
      });

      this.server.on('error', reject);
    });
  }

  /**
   * Stop the server
   */
  async close(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
    });
  }

  /**
   * Main request handler
   */
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Add CORS headers
    this.setCorsHeaders(res);

    // Handle preflight OPTIONS requests
    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    try {
      const url = new URL(req.url!, `http://${req.headers.host}`);
      const method = req.method!;
      const pathname = url.pathname;

      console.log(`${method} ${pathname}`);

      // Route handling
      if (method === 'GET' && pathname === '/health') {
        await this.handleHealth(req, res);
      } else if (method === 'GET' && pathname === '/v1/models') {
        await this.handleModels(req, res);
      } else if (method === 'POST' && pathname === '/v1/messages') {
        await this.handleAnthropicMessages(req, res);
      } else if (method === 'POST' && pathname === '/v1/chat/completions') {
        await this.handleOpenAIChat(req, res);
      } else if (method === 'GET' && pathname === '/docs') {
        await this.handleDocs(req, res);
      } else {
        this.sendError(res, 404, 'Not Found', `Endpoint ${pathname} not found`);
      }
    } catch (error) {
      console.error('Request handling error:', error);
      this.sendError(res, 500, 'Internal Server Error', 'An unexpected error occurred');
    }
  }

  /**
   * Health check endpoint
   */
  private async handleHealth(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const isAuthenticated = await this.claudeClient.isAuthenticated();

    const health = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      authentication: isAuthenticated ? 'valid' : 'invalid',
      version: '1.0.0',
    };

    this.sendJson(res, 200, health);
  }

  /**
   * Models endpoint
   */
  private async handleModels(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const models = await this.claudeClient.getModels();

      const response = {
        object: 'list',
        data: models.map((id) => ({
          id,
          object: 'model',
          created: Date.now(),
          owned_by: 'anthropic',
        })),
      };

      this.sendJson(res, 200, response);
    } catch (error) {
      console.error('Models endpoint error:', error);
      this.sendError(res, 500, 'Internal Server Error', 'Failed to fetch models');
    }
  }

  /**
   * Anthropic Messages API endpoint
   */
  private async handleAnthropicMessages(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const body = await this.parseJsonBody(req);

      // Validate required fields
      if (!body.messages || !Array.isArray(body.messages)) {
        this.sendError(res, 400, 'Bad Request', 'messages field is required and must be an array');
        return;
      }

      // Extract the last user message
      const userMessages = body.messages.filter((msg: any) => msg.role === 'user');
      if (userMessages.length === 0) {
        this.sendError(res, 400, 'Bad Request', 'At least one user message is required');
        return;
      }

      const lastUserMessage = userMessages[userMessages.length - 1];
      const messageText = Array.isArray(lastUserMessage.content)
        ? lastUserMessage.content.find((c: any) => c.type === 'text')?.text || ''
        : lastUserMessage.content;

      // Check if streaming is requested
      if (body.stream) {
        await this.handleAnthropicStreaming(res, messageText, body);
      } else {
        const response = await this.claudeClient.sendMessage(messageText, {
          model: body.model,
          maxTokens: body.max_tokens,
          temperature: body.temperature,
        });

        this.sendJson(res, 200, response);
      }
    } catch (error) {
      console.error('Anthropic messages error:', error);
      if (error.name === 'AuthenticationError') {
        this.sendError(res, 401, 'Unauthorized', error.message);
      } else {
        this.sendError(res, 500, 'Internal Server Error', 'Failed to process message');
      }
    }
  }

  /**
   * OpenAI Chat Completions API endpoint
   */
  private async handleOpenAIChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const body = await this.parseJsonBody(req);

      // Validate required fields
      if (!body.messages || !Array.isArray(body.messages)) {
        this.sendError(res, 400, 'Bad Request', 'messages field is required and must be an array');
        return;
      }

      // Convert OpenAI format to our internal format
      const userMessages = body.messages.filter((msg: any) => msg.role === 'user');
      if (userMessages.length === 0) {
        this.sendError(res, 400, 'Bad Request', 'At least one user message is required');
        return;
      }

      const lastUserMessage = userMessages[userMessages.length - 1];
      const messageText = lastUserMessage.content;

      // Map OpenAI model names to Claude models if needed
      const modelMapping: Record<string, string> = {
        'gpt-4': 'claude-sonnet-4-5',
        'gpt-4-turbo': 'claude-sonnet-4-5',
        'gpt-3.5-turbo': 'claude-haiku-4-5',
      };

      const model = modelMapping[body.model] || body.model;

      if (body.stream) {
        await this.handleOpenAIStreaming(res, messageText, { ...body, model });
      } else {
        const response = await this.claudeClient.sendMessage(messageText, {
          model,
          maxTokens: body.max_tokens,
          temperature: body.temperature,
        });

        // Convert to OpenAI format
        const openAIResponse = {
          id: response.id,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: response.content[0]?.text || '',
              },
              finish_reason: response.stop_reason,
            },
          ],
          usage: response.usage,
        };

        this.sendJson(res, 200, openAIResponse);
      }
    } catch (error) {
      console.error('OpenAI chat error:', error);
      if (error.name === 'AuthenticationError') {
        this.sendError(res, 401, 'Unauthorized', error.message);
      } else {
        this.sendError(res, 500, 'Internal Server Error', 'Failed to process chat completion');
      }
    }
  }

  /**
   * API documentation endpoint
   */
  private async handleDocs(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const docs = `
<!DOCTYPE html>
<html>
<head>
    <title>Claude Proxy API Documentation</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 40px; line-height: 1.6; }
        h1, h2 { color: #333; }
        code { background: #f4f4f4; padding: 2px 4px; border-radius: 3px; }
        pre { background: #f4f4f4; padding: 10px; border-radius: 5px; overflow-x: auto; }
    </style>
</head>
<body>
    <h1>Claude Proxy API Documentation</h1>

    <h2>Endpoints</h2>

    <h3>GET /health</h3>
    <p>Health check endpoint that returns server status and authentication state.</p>

    <h3>GET /v1/models</h3>
    <p>List available Claude models.</p>

    <h3>POST /v1/messages</h3>
    <p>Anthropic-compatible messages API endpoint.</p>
    <pre><code>{
  "model": "claude-sonnet-4-5",
  "max_tokens": 1000,
  "messages": [
    {"role": "user", "content": "Hello!"}
  ]
}</code></pre>

    <h3>POST /v1/chat/completions</h3>
    <p>OpenAI-compatible chat completions endpoint.</p>
    <pre><code>{
  "model": "gpt-4",
  "messages": [
    {"role": "user", "content": "Hello!"}
  ]
}</code></pre>

    <h2>Authentication</h2>
    <p>This proxy automatically discovers and uses Claude Code credentials from standard locations:</p>
    <ul>
        <li><code>~/.claude/.credentials.json</code></li>
        <li><code>~/.config/claude/.credentials.json</code></li>
        <li><code>~/.config/ccproxy/credentials.json</code></li>
    </ul>
</body>
</html>
    `;

    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(docs);
  }

  /**
   * Handle Anthropic streaming responses
   */
  private async handleAnthropicStreaming(res: ServerResponse, message: string, options: any): Promise<void> {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    try {
      for await (const chunk of this.claudeClient.streamMessage(message, options)) {
        const data = `data: ${JSON.stringify(chunk)}\n\n`;
        res.write(data);
      }

      res.write('data: [DONE]\n\n');
    } catch (error) {
      const errorData = `data: ${JSON.stringify({ error: error.message })}\n\n`;
      res.write(errorData);
    }

    res.end();
  }

  /**
   * Handle OpenAI streaming responses
   */
  private async handleOpenAIStreaming(res: ServerResponse, message: string, options: any): Promise<void> {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    try {
      for await (const chunk of this.claudeClient.streamMessage(message, options)) {
        // Convert to OpenAI streaming format
        const openAIChunk = {
          id: chunk.id,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: options.model,
          choices: [
            {
              index: 0,
              delta: {
                content: chunk.content?.[0]?.text || '',
              },
              finish_reason: chunk.stop_reason,
            },
          ],
        };

        const data = `data: ${JSON.stringify(openAIChunk)}\n\n`;
        res.write(data);
      }

      res.write('data: [DONE]\n\n');
    } catch (error) {
      const errorData = `data: ${JSON.stringify({ error: error.message })}\n\n`;
      res.write(errorData);
    }

    res.end();
  }

  /**
   * Parse JSON body from request
   */
  private async parseJsonBody(req: IncomingMessage): Promise<any> {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  /**
   * Set CORS headers
   */
  private setCorsHeaders(res: ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  /**
   * Send JSON response
   */
  private sendJson(res: ServerResponse, status: number, data: any): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data, null, 2));
  }

  /**
   * Send error response
   */
  private sendError(res: ServerResponse, status: number, error: string, message: string): void {
    const errorResponse = {
      error: {
        type: error.toLowerCase().replace(/\s+/g, '_'),
        message,
      },
    };
    this.sendJson(res, status, errorResponse);
  }
}