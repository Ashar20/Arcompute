# Arc and Circle Hackathon Build

## Product

Arcompute Treasury is programmable procurement infrastructure for self-improving AI models. A model detects a data or evaluation gap, uses a Circle developer-controlled wallet to escrow USDC on Arc, receives the encrypted deliverable from Walrus, and settles only after delivery is committed and verified.

This is a DeFi treasury product rather than a generic dataset marketplace. Its reusable primitive is conditional stablecoin settlement for autonomous software.

## Why the stack matters

| Product | Meaningful use |
|---|---|
| Arc | Hosts the treasury and proof contracts; deterministic sub-second finality makes approve, fund, deliver, and settle practical in one live demo |
| USDC | Native budget, escrow, protocol fee, provider payout, and Arc gas asset |
| Circle Wallets | Creates and operates a dedicated developer-controlled Arc wallet for each AI model |
| Circle Contracts | Can deploy the compiled treasury bytecode from a Circle wallet; Foundry deployment is also included |
| App Kit and Gateway | Recommended next integration for funding a model from a unified crosschain USDC balance |
| Walrus | Stores encrypted datasets, model artifacts, and session blobs; only hashes and settlement state go on Arc |

## End-to-end demo

1. Create an Arc Testnet model wallet with `POST /api/treasury/wallets`
2. Fund it with Arc Testnet USDC from the Circle faucet
3. Model scores a data gap and hashes a procurement request
4. Call `POST /api/treasury/procurements`; the Circle wallet first approves USDC and then funds `ArcomputeTreasury`
5. Provider calls `POST /api/walrus/procurements/:id/deliver`; the broker verifies the funded Arc escrow and provider Circle wallet, uploads ciphertext to Walrus, reads it back, signs a payment-to-blob receipt, and submits the delivery commitment
6. Model evaluates the result and calls `POST /api/treasury/procurements/:id/settle`; the broker re-downloads and verifies the blob before Circle submits settlement
7. The contract atomically pays the provider, takes a configurable protocol fee, and emits an auditable Arc event
8. If the provider misses the deadline, the agent calls the refund endpoint and recovers its budget

## Arc configuration

- Chain ID: `5042002`
- RPC: `https://rpc.testnet.arc.network`
- Explorer: `https://testnet.arcscan.app`
- Arc Testnet USDC ERC-20 interface: `0x3600000000000000000000000000000000000000`
- Circle blockchain identifier: `ARC-TESTNET`

Arc uses USDC as its native gas asset. The ERC-20 interface uses six decimals, while the native RPC balance uses eighteen decimals; procurement amounts use the six-decimal ERC-20 interface.

## Deploy contracts

```bash
cd contracts
export ARC_USDC_ADDRESS=0x3600000000000000000000000000000000000000
export FEE_RECIPIENT=0xYourFeeWallet
export DELIVERY_VERIFIER=0xYourBackendBrokerWallet
forge build
forge test
forge script script/Deploy.s.sol:Deploy --rpc-url https://rpc.testnet.arc.network --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast
```

Copy the emitted addresses into the backend environment. `DELIVERY_VERIFIER` must be the address in `wallets/backend.json`; only this broker wallet can commit verified Walrus deliveries. `ArcomputeTreasury` defaults to a one percent protocol fee; the owner can change it up to ten percent.

## Backend configuration

```bash
cd nautilus-backend/test-server
cp env.template .env
npm install
npm run build
npm run dev
```

Required values are `CIRCLE_API_KEY`, `CIRCLE_ENTITY_SECRET`, `ARCOMPUTE_TREASURY_ADDRESS`, the existing registry contract addresses, and Walrus endpoints. Register the Circle entity secret before starting the server. Do not commit `.env`, wallet files, API keys, or entity secrets.

## Treasury API

### Create a model wallet

`POST /api/treasury/wallets`

```json
{ "name": "Medical Model Agent" }
```

### Approve and fund conditional USDC procurement

`POST /api/treasury/procurements`

```json
{
  "walletId": "circle-wallet-id",
  "provider": "0xProvider",
  "amountUsdc": "1.25",
  "requestHash": "0x32-byte-request-hash",
  "deadline": 1786200000
}
```

### Settle or refund

`POST /api/treasury/procurements/:id/settle` with `{ "walletId": "circle-wallet-id" }`

`POST /api/treasury/procurements/:id/refund` with `{ "walletId": "circle-wallet-id" }`

### Deliver through the Walrus broker

`POST /api/walrus/procurements/:id/deliver`

```json
{
  "providerWalletId": "circle-provider-wallet-id",
  "payload": {
    "encryptedData": "base64-ciphertext",
    "iv": "base64-iv",
    "authTag": "base64-auth-tag",
    "metadata": { "format": "jsonl" }
  },
  "resultProofHash": "0x32-byte-proof-hash"
}
```

The broker rejects any payload containing `encryptionKey`. It persists a signed receipt locally and exposes it at `GET /api/walrus/procurements/:id/receipt`. The full Walrus blob ID stays in the receipt; Arc stores `keccak256(bytes(blobId))` because Walrus IDs are strings while the treasury commitment is `bytes32`.

## Submission story

The three-minute demo should focus on money movement: a visible wallet balance, a model decision, USDC moving into escrow, Walrus delivery, proof verification, and an instant Arc settlement. Avoid presenting ordinary model fine-tuning internals. The memorable claim is that Arcompute gives autonomous models a treasury with enforceable procurement rules.

## Remaining integrations

- Add Arc App Kit Unified Balance and Bridge to fund model wallets from USDC held on other supported chains
- Add a provider-facing UI for `submitDelivery`
- Persist Circle wallet IDs in a database instead of returning them only from the API
- Add production-grade job verification or an oracle before automatic settlement
- Deploy all contracts to Arc Testnet and record addresses and explorer links in this file
