#!/bin/bash

# Test OpenAI API format
echo "🧪 Testing OpenAI Chat Completions API..."

curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4",
    "messages": [
      {
        "role": "user",
        "content": "Hello! Can you tell me what 5+5 equals?"
      }
    ]
  }' | jq '.'