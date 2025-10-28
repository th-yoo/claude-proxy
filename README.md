# Claude Proxy Server

A production-ready TypeScript/Node.js proxy server that converts Claude Code functionality into Claude API-compatible endpoints with native authentication sharing. Built with the Claude Agent SDK for reliable integration.

## Features

- 🔗 **Claude Code Integration**: Automatically discovers and uses Claude Code OAuth credentials
- 🌐 **Dual API Support**: Both Anthropic and OpenAI-compatible endpoints
- 🚀 **Latest Models**: Support for Claude Sonnet 4.5, Haiku 4.5, and Opus 4.1
- 📡 **Streaming Support**: Real-time streaming responses via Server-Sent Events
- ⚡ **High Performance**: Built with Bun runtime and standard Node.js modules
- 🔐 **Automatic Authentication**: No manual API key management required

## Quick Start

### Prerequisites

1. **Claude Code CLI** must be installed and authenticated:
   ```bash
   npm install -g @anthropic-ai/claude-code
   claude /login
   ```

2. **Bun runtime** (recommended) or Node.js 18+:
   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```

### Installation

```bash
# Clone and setup
git clone <repository-url>
cd claude-proxy
bun install

# Start the server
bun run start
```

### Usage

The server runs on `http://localhost:3000` by default.

#### Health Check
```bash
curl http://localhost:3000/health
```

#### Anthropic API Format
```bash
curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 100,
    "messages": [
      {"role": "user", "content": "Hello!"}
    ]
  }'
```

#### With System Prompt
```bash
curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 200,
    "messages": [
      {"role": "system", "content": "You are a helpful math tutor."},
      {"role": "user", "content": "What is 15 × 23?"}
    ]
  }'
```

#### OpenAI API Format
```bash
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4",
    "messages": [
      {"role": "user", "content": "Hello!"}
    ]
  }'
```

#### Streaming Responses
```bash
curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5",
    "stream": true,
    "messages": [
      {"role": "user", "content": "Write a poem"}
    ]
  }'
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Server health and authentication status |
| GET | `/v1/models` | List available Claude models |
| POST | `/v1/messages` | Anthropic-compatible messages API |
| POST | `/v1/chat/completions` | OpenAI-compatible chat completions |
| GET | `/docs` | API documentation |

## Supported Models

### Current Production Models (Recommended)
- `claude-sonnet-4-5-20250929` / `claude-sonnet-4-5`
- `claude-haiku-4-5-20251001` / `claude-haiku-4-5`
- `claude-opus-4-1-20250805` / `claude-opus-4-1`

### Legacy Models (Compatibility)
- `claude-sonnet-4-20250514`
- `claude-3-7-sonnet-20250219`
- `claude-opus-4-20250514`
- `claude-3-5-haiku-20241022`
- `claude-3-haiku-20240307`

### OpenAI Model Mapping
- `gpt-4` → `claude-sonnet-4-5`
- `gpt-4-turbo` → `claude-sonnet-4-5`
- `gpt-3.5-turbo` → `claude-haiku-4-5`

## Authentication

The proxy automatically discovers Claude Code credentials from these locations:

1. `~/.claude/.credentials.json`
2. `~/.config/claude/.credentials.json`
3. `~/.config/ccproxy/credentials.json`

### Credential Format
```json
{
  "claudeAiOauth": {
    "accessToken": "...",
    "refreshToken": "...",
    "expiresAt": 1234567890,
    "scopes": ["claude"],
    "subscriptionType": "..."
  }
}
```

## Configuration

Environment variables:

- `PORT` - Server port (default: 3000)
- `HOST` - Server host (default: localhost)

## Project Structure

```
claude-proxy/
├── src/
│   ├── auth/
│   │   ├── types.ts              # Authentication types and schemas
│   │   └── credential-manager.ts # Claude Code credential discovery
│   ├── claude/
│   │   └── agent-client.ts       # Claude Agent SDK wrapper
│   ├── server/
│   │   └── http-server.ts        # HTTP server with dual API support
│   ├── utils/
│   │   └── file-utils.ts         # File system utilities
│   └── index.ts                  # Main entry point
├── examples/                     # Usage examples and test scripts
├── tests/                        # Test files
└── package.json
```

## Development

```bash
# Development mode with hot reload
bun run dev

# Run tests
bun test

# Format code
bun run lint
```

## Examples

The `examples/` directory contains test scripts:

```bash
# Test health and models
./examples/test-health.sh

# Test Anthropic API
./examples/test-anthropic-api.sh

# Test OpenAI API
./examples/test-openai-api.sh

# Test streaming
./examples/test-streaming.sh
```

## Troubleshooting

### Authentication Issues

1. **No credentials found**:
   ```bash
   claude /login
   # or
   claude setup-token
   ```

2. **Credentials expired**:
   The proxy automatically refreshes tokens when possible.

3. **Permission errors**:
   Ensure credential files have proper permissions (600).

### Common Errors

- **Port already in use**: Change port with `PORT=3001 bun run start`
- **Module not found**: Run `bun install` to install dependencies
- **Authentication failed**: Verify Claude Code is properly authenticated

## Testing & Validation

✅ **Comprehensive end-to-end testing completed**:
- Health endpoint with authentication status
- Models endpoint with all supported Claude models
- Anthropic API with system and user prompts
- OpenAI API with system and user prompts
- Streaming responses via Server-Sent Events
- Error handling for invalid models and malformed requests

## Performance

- Built with Bun for optimal TypeScript performance
- Uses standard Node.js HTTP modules for compatibility
- Supports concurrent requests
- Automatic credential caching with TTL
- Claude Agent SDK integration with proper message handling

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## License

MIT License - see LICENSE file for details.

## Acknowledgments

- [Anthropic](https://anthropic.com) for Claude and the Claude Agent SDK
- [Bun](https://bun.sh) for the fast TypeScript runtime
- The Claude Code CLI for authentication infrastructure
