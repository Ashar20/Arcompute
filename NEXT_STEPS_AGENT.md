# Arcompute Agent Handoff

## Objective

Finish and demonstrate one complete production-like transaction on Arc Testnet:

`Circle buyer wallet → USDC escrow → verified Walrus upload → broker commitment → Circle settlement → provider receives USDC`

Do not add unrelated features until this flow works end to end and produces ArcScan links.

## Safety rules

- Never commit `.env`, API keys, entity secrets, private keys, wallet recovery files, or `wallets/backend.json`
- Never print secret values in terminal output, logs, screenshots, test fixtures, or documentation
- Use Arc Testnet only; never use real USDC or mainnet
- Preserve Walrus as the encrypted blob-storage layer
- Never upload an AES key, plaintext dataset, or sensitive model data to Walrus
- Do not claim automatic quality verification unless the demo actually verifies a measurable result
- Before modifying existing files, inspect `git status` and preserve unrelated user changes

## Current implementation

- `ArcomputeTreasury.sol` escrows and settles Arc Testnet USDC
- Only the configured `deliveryVerifier` can commit a Walrus delivery
- `WalrusBrokerService.ts` validates funded procurement and the provider Circle wallet
- The broker uploads ciphertext, reads it back, checks its content hash, and signs a receipt
- The settlement endpoint verifies the Walrus blob again before releasing USDC
- Public Walrus payloads no longer contain encryption keys
- Backend and chat-server TypeScript builds pass
- Sixty-four Solidity tests pass

## Phase One — inspect and establish a clean baseline

- [ ] Run `git status --short` from `/Users/silas/Arcompute`
- [ ] Read `ARC_HACKATHON.md`, `ArcomputeTreasury.sol`, `WalrusBrokerService.ts`, `ProcurementService.ts`, and `env.template`
- [ ] Run backend build
- [ ] Run chat-server build
- [ ] Install declared Foundry dependencies if absent and run all contract tests
- [ ] Record existing failures before changing code

Acceptance criteria:

- Backend compiles
- Chat server compiles
- All contract tests pass
- No secret-bearing files are tracked

## Phase Two — user-only prerequisites

The agent must stop and ask the user for confirmation when these external items are unavailable. Never ask the user to paste secrets into chat.

- [ ] Circle Developer Console account exists
- [ ] Circle API key exists
- [ ] Circle entity secret has been generated and registered
- [ ] WalletConnect project ID exists if the frontend wallet connector requires it
- [ ] Arc Testnet faucet is accessible

The user should enter credentials directly into:

`/Users/silas/Arcompute/nautilus-backend/test-server/.env`

Required values:

```env
CIRCLE_API_KEY=
CIRCLE_ENTITY_SECRET=
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=
```

Do not inspect or display populated secret values. Verify only that required variables are non-empty.

## Phase Three — broker and deployer wallets

- [ ] Generate the backend broker wallet with `npm run generate-wallet`
- [ ] Read only its public address
- [ ] Set that public address as `DELIVERY_VERIFIER`
- [ ] Prepare a separate Arc Testnet deployer wallet
- [ ] Fund the deployer and broker addresses from the Arc Testnet faucet
- [ ] Confirm both have sufficient Arc Testnet USDC for gas

Important invariant:

The `DELIVERY_VERIFIER` constructor argument must exactly equal the backend broker wallet address. Otherwise Walrus delivery submission will revert.

## Phase Four — deploy to Arc Testnet

Use:

```env
EVM_RPC_URL=https://rpc.testnet.arc.network
EVM_CHAIN_ID=5042002
ARC_USDC_ADDRESS=0x3600000000000000000000000000000000000000
```

- [ ] Deploy `ModelRegistry`
- [ ] Deploy `AccessControl`
- [ ] Deploy `FinetuneProofRegistry`
- [ ] Deploy `ArcomputeTreasury` with the correct USDC and delivery-verifier addresses
- [ ] Save each deployment transaction hash
- [ ] Confirm every contract exists on ArcScan
- [ ] Add deployed addresses to `.env`

Required backend values:

```env
REGISTRY_ADDRESS=
ACCESS_CONTROL_ADDRESS=
FINETUNE_PROOF_REGISTRY_ADDRESS=
ARCOMPUTE_TREASURY_ADDRESS=
DELIVERY_VERIFIER=
```

Acceptance criteria:

- Contract bytecode exists at every configured address
- `ArcomputeTreasury.usdc()` returns the Arc Testnet USDC address
- `ArcomputeTreasury.deliveryVerifier()` returns the broker wallet address
- ArcScan links are recorded in `DEPLOYMENTS.md`

## Phase Five — create and fund Circle wallets

- [ ] Start the backend
- [ ] Confirm `/health` reports `arc`, `circleWallets`, `procurementTreasury`, and `walrusBroker` as available
- [ ] Create an AI buyer wallet through `POST /api/treasury/wallets`
- [ ] Create a dataset-provider wallet through the same endpoint
- [ ] Store wallet IDs locally without committing them
- [ ] Fund both Arc addresses with testnet USDC
- [ ] Record starting balances

Do not store Circle wallet IDs or addresses in frontend source code. Use environment configuration or a local ignored development-state file.

## Phase Six — complete the live transaction

### One — fund procurement

- [ ] Create a deterministic procurement request JSON
- [ ] Hash its canonical representation to a `bytes32` request hash
- [ ] Buyer Circle wallet approves USDC
- [ ] Buyer Circle wallet calls `fundProcurement`
- [ ] Wait until both Circle transactions are confirmed before continuing
- [ ] Capture the procurement ID and ArcScan links

### Two — prepare the Walrus payload

- [ ] Create a small non-sensitive demo dataset
- [ ] Generate a random AES content key
- [ ] Encrypt the dataset with AES-GCM
- [ ] Send only `encryptedData`, `iv`, `authTag`, optional nonce, and non-secret metadata
- [ ] Keep the encryption key outside Walrus
- [ ] Calculate a meaningful `resultProofHash`

### Three — broker delivery

Call:

`POST /api/walrus/procurements/:id/deliver`

- [ ] Broker confirms procurement status is funded
- [ ] Broker confirms the Circle provider wallet matches the onchain provider
- [ ] Broker uploads ciphertext to Walrus
- [ ] Broker reads the blob back and verifies its content hash
- [ ] Broker signs and persists the receipt
- [ ] Broker commits the delivery to Arc
- [ ] Wait for the Arc delivery transaction to confirm

### Four — settle

Call:

`POST /api/treasury/procurements/:id/settle`

- [ ] Broker re-downloads and verifies the Walrus blob
- [ ] Buyer Circle wallet submits settlement
- [ ] Provider receives USDC
- [ ] Protocol fee recipient receives the configured fee
- [ ] Capture final balances and ArcScan settlement link

Acceptance criteria:

- Walrus returns a real blob ID, not a mock or local fallback ID
- `keccak256(bytes(blobId))` equals the onchain `walrusBlobHash`
- Retrieved Walrus content hash equals the signed broker receipt
- Procurement ends in `Settled`
- Provider USDC balance increases by the expected amount
- Every financial transition has an Arc transaction hash

## Phase Seven — required negative tests

- [ ] Provider cannot call `submitDelivery` directly
- [ ] Broker rejects a payload containing `encryptionKey`
- [ ] Broker rejects a Circle wallet that does not match the provider address
- [ ] Broker rejects an unfunded procurement
- [ ] Broker rejects an expired procurement
- [ ] Settlement fails when no broker receipt exists
- [ ] Settlement fails if Walrus content differs from the receipt
- [ ] Expired undelivered procurement refunds the buyer
- [ ] An unauthorised party can fetch ciphertext from Walrus but cannot decrypt it

Create automated tests for these cases where practical. The unauthorised-decryption test should be shown in the demo.

## Phase Eight — key-management upgrade

The current demo keeps content keys in private local storage. Before describing the system as production-ready:

- [ ] Add per-recipient wrapped content keys
- [ ] Add `KeyRegistry.sol` or a managed secret-storage equivalent
- [ ] Gate wrapped-key retrieval using the existing access-control policy
- [ ] Ensure revoking access prevents future key retrieval
- [ ] Add a test proving a Walrus blob alone cannot produce plaintext
- [ ] Document backup and recovery for encrypted keys

Do not block the initial testnet demo on this phase, but state the limitation honestly.

## Phase Nine — dashboard

Build one simple demo page showing:

- [ ] Model knowledge gap and purchase decision
- [ ] Buyer Circle wallet and starting USDC balance
- [ ] Procurement amount and policy limit
- [ ] Arc escrow status
- [ ] Walrus blob ID and content hash
- [ ] Signed broker receipt
- [ ] Delivery-verification status
- [ ] Arc settlement transaction
- [ ] Provider balance increase
- [ ] Links to ArcScan

Prioritise a reliable linear demo over a large marketplace interface.

## Phase Ten — submission assets

- [ ] Public repository contains no credentials or generated private wallet files
- [ ] README starts with the stablecoin treasury use case
- [ ] README contains reproducible setup and demo commands
- [ ] `DEPLOYMENTS.md` contains Arc Testnet addresses and explorer links
- [ ] Architecture diagram shows Circle wallet, Arc treasury, broker, Walrus, verification, and settlement
- [ ] Three-minute video demonstrates real USDC movement
- [ ] Deck explains why Arc finality and USDC-native gas matter
- [ ] Remaining limitations are stated clearly

## Three-minute demo order

1. Show the model detecting a specific data gap
2. Show its Circle wallet and USDC budget
3. Open a funded procurement on Arc
4. Upload encrypted data through the broker to Walrus
5. Show the unauthorised user retrieving opaque ciphertext and failing to decrypt it
6. Show the broker receipt binding payment to the Walrus blob
7. Settle on Arc
8. Show the provider balance increase and ArcScan transaction

## Definition of done

The project is ready for submission only when all of the following are true:

- A real Circle developer-controlled buyer wallet funds a procurement on Arc Testnet
- A real encrypted payload is stored and retrieved from Walrus
- No encryption key appears in the public blob
- The authorised broker is the only account able to commit delivery
- The broker verifies the stored content before settlement
- A Circle wallet settles USDC to the provider
- The complete flow is visible through logs, dashboard state, receipts, and ArcScan links
- The flow can be repeated from a documented clean setup

## Agent reporting format

After each phase, report:

- Completed work
- Evidence and transaction links
- Tests run and results
- Files changed
- Remaining blocker
- Exact user action required, if any

Do not mark a phase complete without its acceptance criteria.
