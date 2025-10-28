#!/bin/bash

# Test health endpoint
echo "🧪 Testing Health Endpoint..."

curl -s http://localhost:3000/health | jq '.'

echo ""
echo "🧪 Testing Models Endpoint..."

curl -s http://localhost:3000/v1/models | jq '.'