# Arcompute Treasury Deployment Guide

For the Arc Testnet and Circle Wallets deployment path, use [ARC_HACKATHON.md](ARC_HACKATHON.md). The older generic EVM notes below are retained only for the original model-registry components; the hackathon target is Arc Testnet with USDC-native gas and the `ArcomputeTreasury` contract.

This guide covers deploying the Arcompute platform to testnet and production environments.

## Prerequisites

- Node.js 18+ installed
- Docker installed
- Foundry installed (`curl -L https://foundry.paradigm.xyz | bash && foundryup`)
- ETH on your target chain for gas fees (Sepolia, Base Sepolia, or Arbitrum Sepolia for testnet)

## Step-by-Step Deployment

### 1. Smart Contract Deployment

```bash
# Navigate to contracts directory
cd contracts

# Install OpenZeppelin dependencies
forge install OpenZeppelin/openzeppelin-contracts --no-commit

# Build contracts
forge build

# Deploy to testnet (example: Sepolia)
forge script script/Deploy.s.sol:DeployScript \
  --rpc-url https://sepolia.infura.io/v3/YOUR_KEY \
  --private-key YOUR_PRIVATE_KEY \
  --broadcast

# Note the deployed contract addresses from the output:
# ModelRegistry: 0x...
# AccessControl: 0x...
# FinetuneProofRegistry: 0x...
```

### 2. Backend Setup

```bash
cd nautilus-backend/test-server
npm install
```

#### Generate Backend Wallet

```bash
npx ts-node src/generate-backend-wallet.ts
```

#### Configure Environment

```bash
cp env.template .env
```

Edit `.env` with your deployed contract addresses:

```env
PORT=3001
EVM_RPC_URL=https://sepolia.infura.io/v3/YOUR_KEY
EVM_CHAIN_ID=11155111

REGISTRY_ADDRESS=0x...        # From deployment output
ACCESS_CONTROL_ADDRESS=0x...  # From deployment output
FINETUNE_PROOF_REGISTRY_ADDRESS=0x...  # From deployment output

WALRUS_PUBLISHER_URL=http://walrus-publisher-testnet.cetus.zone:9001
WALRUS_AGGREGATOR_URL=https://walrus-aggregator-testnet.cetus.zone
WALRUS_EPOCHS=5

OPENAI_API_KEY=sk-...  # For session evaluation
```

#### Build and Start Backend

```bash
npm run build
npm start
```

### 3. Chat Server Setup

```bash
cd C-S
npm install
npm start
```

### 4. Frontend Setup

```bash
cd frontend
npm install
```

Create `.env.local`:

```env
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=your_project_id
NEXT_PUBLIC_WS_URL=ws://localhost:8080
NEXT_PUBLIC_BACKEND_URL=http://localhost:3001
```

```bash
npm run dev
# Or for production:
npm run build && npm start
```

## Testing Deployment

### Run Contract Tests

```bash
cd contracts
forge test -vvv
```

### Manual Testing

1. **Health Check**: Visit `http://localhost:3001/health`
2. **Frontend**: Open `http://localhost:3000`
3. **Wallet Connection**: Connect MetaMask or any EVM wallet
4. **Model Upload**: Navigate to `/admin/register-model`, upload a Dockerfile
5. **Model Retrieval**: Check models appear at `/admin`
6. **Chat**: Go to `/chatbot`, select a deployed model, start chatting

## Production Deployment

### Frontend (Vercel)

```bash
cd frontend
npx vercel --prod
```

### Backend (any Node.js host)

```bash
cd nautilus-backend/test-server
npm run build
NODE_ENV=production npm start
```

### Supported EVM Chains

- Ethereum Mainnet / Sepolia
- Base / Base Sepolia
- Arbitrum One / Arbitrum Sepolia

Configure via `EVM_RPC_URL` and `EVM_CHAIN_ID` in `.env`.
