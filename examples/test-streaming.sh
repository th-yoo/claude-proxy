#!/bin/bash

# Test streaming response
echo "🧪 Testing Streaming API..."

curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 100,
    "stream": true,
    "messages": [
      {
        "role": "user",
        "content": "Write a short poem about TypeScript"
      }
    ]
  }'