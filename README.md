# Arcompute Treasury

### Autonomous USDC procurement and conditional settlement for AI training on Arc

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Arcompute Treasury** turns the original Arcompute privacy-preserving training pipeline into a stablecoin-native DeFi product. Each AI model operates a Circle developer-controlled wallet on Arc, escrows USDC for encrypted datasets, and releases payment only after a provider commits a Walrus blob and a training/evaluation proof onchain.

The hackathon flow is: detect a model gap, select a provider, approve and escrow USDC, receive encrypted data through Walrus, verify the result, settle the provider, and preserve an auditable payment and provenance trail on Arc. See [ARC_HACKATHON.md](ARC_HACKATHON.md) for the demo, API, and setup.

**Key Differentiators:**
- **Stablecoin-native treasury**: Model budgets and settlements are denominated in USDC
- **Conditional settlement**: Providers are paid only after an onchain Walrus delivery commitment
- **Circle agent wallets**: Backend automation uses Circle developer-controlled wallets on Arc Testnet
- **Arc-native execution**: Contracts deploy to Arc and use its deterministic sub-second settlement
- **Zero Data Leakage**: All training data encrypted end-to-end with AES-256-GCM
- **Walrus data layer**: Encrypted datasets and sessions remain on decentralized blob storage
- **Intelligent Evaluation**: AI-powered session analysis determines training relevance
- **Verifiable Training**: Cryptographic proofs stored on-chain for every training operation

---

## The Problem

Current AI platforms expose your sensitive conversations and training data to centralized servers. Model providers cannot verify training data quality without accessing raw user data. Users have no privacy guarantees when interacting with AI models, and there's no cryptographic proof that models were actually trained on claimed data.

---

## How Arcompute Solves It

### High-Level Solution

Arcompute eliminates trust assumptions through cryptographic guarantees:

- **End-to-End Encryption**: All data encrypted using AES-256-GCM before storage
- **Decentralized Storage**: Encrypted sessions stored on Walrus, not centralized servers
- **On-Chain Access Control**: Solidity smart contracts manage allowlists and permissions
- **Cryptographic Proofs**: Training operations generate verifiable ECDSA signatures
- **Zero-Knowledge Evaluation**: Sessions evaluated for training relevance without exposing raw data

### Technical Implementation

- **AES-256-GCM Encryption**: Military-grade symmetric encryption with authentication tags
- **Solidity Contracts**: Model registry, access control, and proof storage on EVM
- **ECDSA Signatures**: Training proofs signed and verified on-chain
- **Chainlink CRE**: Decentralized oracle workflows for verifiable computation (planned)
- **WebSocket Protocol**: Real-time bidirectional communication for inference

---

## Novel Session Evaluation System

### The Innovation

Arcompute introduces an **intelligent, privacy-preserving system** that automatically evaluates user sessions to determine which models should use them for training without ever exposing the raw conversation data.

### Two-Layer Evaluation Architecture

#### Layer 1: AI-Powered Relevance Scoring

- **LLM Analysis**: AI analyzes privacy-preserving session summaries
- **Metadata Matching**: Evaluates against each model's declared strengths, weaknesses, and focus areas
- **Relevance Scoring**: Generates scores (0-100) with detailed reasoning
- **Automated Actions**: Recommends `ingest` (score >70), `review` (40-70), or `skip` (<40)

#### Layer 2: Semantic Similarity Matching

- **Embedding-Based Search**: Vector similarity prefilters candidate models
- **Computational Efficiency**: Reduces cost for large model registries
- **Semantic Understanding**: Ensures only contextually relevant models are evaluated in detail
- **Scalable Architecture**: Handles thousands of models efficiently

### Privacy Guarantees

- Sessions encrypted with AES-256-GCM before storage on Walrus
- Only authorized parties (owner + backend) can decrypt via on-chain allowlist
- Evaluation on summaries, not raw conversations
- PII redaction applied before any analysis

---

## Architecture & Data Flow

### Component Architecture

```
+------------------------------------------------------------------+
|                         USER INTERACTION                          |
|  Frontend (Next.js) <-- WebSocket --> C-S Server <-- Inference    |
+-----------------------------+------------------------------------+
                              |
                              v
+------------------------------------------------------------------+
|                      PRIVACY LAYER                                |
|  * AES-256-GCM Encryption                                        |
|  * Allowlist Access Control (Solidity Smart Contracts)            |
|  * Session Storage (Walrus - Decentralized)                      |
+-----------------------------+------------------------------------+
                              |
                              v
+------------------------------------------------------------------+
|                   EVALUATION LAYER                                |
|  * AI-Powered Session Analysis (OpenAI GPT-4)                    |
|  * Semantic Similarity Matching (Embeddings)                     |
|  * Privacy-Preserving Summaries                                  |
|  * Automated Training Data Assignment                            |
+-----------------------------+------------------------------------+
                              |
                              v
+------------------------------------------------------------------+
|                    TRAINING LAYER                                 |
|  * Docker-Containerized Models                                   |
|  * LoRA Fine-Tuning (PEFT)                                       |
|  * Encrypted Training Data Decryption                            |
|  * Real-Time Inference                                           |
+-----------------------------+------------------------------------+
                              |
                              v
+------------------------------------------------------------------+
|                  VERIFICATION LAYER                               |
|  * Chainlink CRE Workflows (planned)                             |
|  * ECDSA Proof Generation & On-Chain Verification                |
|  * Immutable Proof Storage (EVM)                                 |
+------------------------------------------------------------------+
```

### Complete Data Flow

#### Phase 1: User Interaction

1. User connects **EVM wallet** (MetaMask, WalletConnect) to frontend
2. Selects **deployed AI model** from registry
3. Creates **chat session** via WebSocket
4. **Messages exchanged** in real-time
5. **Inference handler** calls Docker model for responses

#### Phase 2: Session Encryption & Storage

1. Session closes (timeout or user action)
2. **SessionManager encrypts** session data with AES-256-GCM
3. **Encrypted blob stored** on Walrus
4. **Blob ID recorded** in local index
5. **Session hash generated** for tracking

#### Phase 3: Intelligent Evaluation

1. Backend **fetches all registered models**
2. Generates **privacy-preserving session summary**
3. **LLM evaluates** summary against each model's needs
4. **Embedding similarity** prefilters candidates
5. **Relevance scores** calculated (0-100)
6. Models with **score >70** marked for "ingest"

#### Phase 4: Training Data Assignment

1. Relevant models **receive session blob ID**
2. Blob ID **stored in model's trainingData** array
3. Only **owner + backend can decrypt** (on-chain allowlist)

#### Phase 5: Model Fine-Tuning

1. Admin **triggers fine-tune** via admin panel
2. Backend **decrypts all training sessions**
3. **Formats data** for LoRA training
4. Sends to **Docker model's /fine-tune** endpoint
5. Model trains with **PEFT** (Parameter-Efficient Fine-Tuning)

#### Phase 6: Proof Generation & Verification

1. Backend generates **ECDSA signature** over training data hashes
2. Proof includes: **timestamp, session hashes, signature**
3. Backend **submits proof to EVM blockchain**
4. Solidity contract **verifies signature** and **validates timestamp** (24-hour window)
5. Proof **stored immutably** on-chain, **queryable by model ID**

---

## Technology Stack

### Frontend
- **Next.js 16** (App Router) with React 19
- **wagmi + viem** (EVM wallet integration)
- **RainbowKit** (wallet UI)
- **WebSocket client** for real-time chat

### Backend (test-server)
- **Node.js** with Express + TypeScript
- **ethers.js v6** (EVM contract interaction)
- **AES-256-GCM** encryption (Node.js crypto)
- **OpenAI API** (session evaluation)

### Chat Server (C-S)
- **Node.js** with WebSocket + TypeScript
- **AES-256-GCM** session encryption
- **ethers.js** wallet management
- **Walrus** storage integration

### Smart Contracts
- **Solidity 0.8.24** with Foundry
- ModelRegistry (model registration + allowlists)
- AccessControl (encryption access policies)
- FinetuneProofRegistry (on-chain proof storage with ECDSA verification)

### Storage
- **Walrus** (decentralized blob storage)
- **EVM blockchain** (metadata, proofs, access control)

### AI/ML
- **Docker** containerization
- **PyTorch** + Transformers
- **PEFT** (LoRA fine-tuning)
- **OpenAI API** (evaluation)

---

## Installation

### Prerequisites

- **Node.js 18+**
- **Docker Desktop**
- **Foundry** (for smart contracts)

### Quick Start

```bash
# 1. Clone repository
git clone https://github.com/philotheephilix/arcompute.git
cd arcompute

# 2. Install dependencies
cd nautilus-backend/test-server && npm install
cd ../../C-S && npm install
cd ../frontend && npm install

# 3. Generate backend wallet
cd ../nautilus-backend/test-server
npx ts-node src/generate-backend-wallet.ts

# 4. Deploy smart contracts
cd ../../contracts
forge install
forge build
forge script script/Deploy.s.sol --broadcast --rpc-url $EVM_RPC_URL

# 5. Configure environment
cd ../nautilus-backend/test-server
cp env.template .env
# Edit .env with your contract addresses and RPC URL

# 6. Start backend server
npm run dev &

# 7. Start chat server
cd ../../C-S
npm start &

# 8. Start frontend
cd ../frontend
npm run dev
```

**Access at:** http://localhost:3000

---

## Usage

### For Model Providers

1. **Register Model**: Navigate to `/admin/register-model`, connect wallet, upload Dockerfile with metadata
2. **Deploy Model**: Go to `/admin`, click "DEPLOY" to build and start Docker container
3. **View Training Data**: Click "GET DATA" to see auto-assigned sessions
4. **Fine-Tune Model**: Click "FINE TUNE" to apply LoRA fine-tuning with assigned data
5. **Verify Proofs**: Query proofs via `GET /models/:id/proofs`

### For Users

1. **Connect Wallet**: Visit `/chatbot`, click "CONNECT WALLET"
2. **Select Model**: Choose from deployed models
3. **Chat**: Type messages in real-time, receive AI responses
4. **Privacy Guarantee**: Session encrypted before storage, evaluated without exposing raw data

---

## API Documentation

### Backend Endpoints

```
GET  /health                    - Health check
GET  /models                    - List all models
GET  /models/:id                - Get model details
GET  /models/:id/dockerfile     - Decrypt Dockerfile (authorized only)
GET  /models/:id/training-data  - Get training sessions
GET  /models/:id/deployment     - Get deployment status
GET  /models/:id/proofs         - Get fine-tuning proofs
POST /models                    - Register new model
POST /models/:id/deploy         - Deploy model to Docker
POST /fine-tune                 - Fine-tune model
POST /api/evaluate-session      - Evaluate session for training
POST /containers/stop-all       - Stop all containers
```

### WebSocket Protocol

```javascript
// Client -> Server
{ type: 'authenticate', walletAddress: string, signature: string }
{ type: 'create_session', sessionId: string }
{ type: 'join_session', sessionId: string }
{ type: 'message', sessionId: string, content: string }
{ type: 'close_session', sessionId: string }

// Server -> Client
{ type: 'challenge', challenge: string }
{ type: 'system', content: string }
{ type: 'message', content: string, timestamp: string }
```

---

## Security & Privacy

### Encryption
- **AES-256-GCM** with random keys per session/model
- **ECDSA** for proof signatures
- **On-chain allowlist** access control

### Smart Contract Security
- **Timestamp validation** (24-hour window for proofs)
- **Signature verification** on-chain
- **Immutable proof** storage
- **Access control** via allowlists

### Privacy Features
- **PII redaction** in summaries
- **Zero-knowledge** evaluation
- **Encrypted storage** on Walrus
- **No centralized** data access

---

## Project Structure

```
arcompute/
├── frontend/              # Next.js 16 UI (wagmi + RainbowKit)
├── nautilus-backend/
│   └── test-server/       # Node.js Express backend
├── C-S/                   # WebSocket chat/session server
├── contracts/             # Solidity smart contracts (Foundry)
│   ├── src/               # ModelRegistry, AccessControl, FinetuneProofRegistry
│   ├── test/              # Foundry tests
│   └── script/            # Deployment scripts
└── test-model/            # Example Docker model (Flask + PyTorch)
```

---

## Running Tests

```bash
# Smart contract tests
cd contracts
forge test

# Backend tests
cd nautilus-backend/test-server
npm test
```

---

## Roadmap

### Current Status

- End-to-end AES-256-GCM encryption
- Decentralized storage on Walrus
- AI-powered session evaluation
- LoRA fine-tuning in Docker
- On-chain proof verification (EVM)
- Real-time WebSocket inference
- EVM wallet integration (MetaMask, WalletConnect)

### Coming Soon

- Chainlink CRE workflow integration for decentralized proof generation
- Multi-chain deployment (Ethereum, Base, Arbitrum)
- Advanced evaluation metrics
- Cross-chain interoperability via Chainlink CCIP

---

<div align="center">

**Arcompute** - Proving Intelligence Through Privacy

</div>
