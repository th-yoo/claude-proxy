#!/bin/bash

# Test Anthropic API format
echo "🧪 Testing Anthropic Messages API..."

curl -X POST http://localhost:3000/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 100,
    "messages": [
      {
        "role": "user",
        "content": "Hello! Can you tell me what 2+2 equals?"
      }
    ]
  }' | jq '.'