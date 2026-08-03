import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import { CircleWalletService } from './CircleWalletService';
import { WalrusService } from './WalrusService';

const TREASURY_ABI = [
  'function getProcurement(uint256) view returns ((address buyer,address provider,uint96 amount,uint64 deadline,bytes32 requestHash,bytes32 walrusBlobHash,bytes32 resultProofHash,uint8 status))',
  'function submitDelivery(uint256 procurementId,bytes32 walrusBlobHash,bytes32 resultProofHash)',
];

export interface WalrusReceipt {
  procurementId: string;
  payer: string;
  provider: string;
  amountAtomic: string;
  blobId: string;
  blobIdHash: string;
  contentHash: string;
  resultProofHash: string;
  timestamp: number;
  broker: string;
  signature: string;
  circleTransaction?: unknown;
}

export class WalrusBrokerService {
  private readonly treasury: ethers.Contract;
  private readonly receipts = new Map<string, WalrusReceipt>();

  constructor(
    provider: ethers.Provider,
    private readonly brokerSigner: ethers.Wallet,
    private readonly circle: CircleWalletService,
    private readonly walrus: WalrusService,
    private readonly treasuryAddress: string,
    private readonly receiptFile = path.join(process.cwd(), 'walrus-receipts.json')
  ) {
    this.treasury = new ethers.Contract(treasuryAddress, TREASURY_ABI, brokerSigner.connect(provider));
    this.loadReceipts();
  }

  async storeFundedDelivery(input: {
    procurementId: string;
    providerWalletId: string;
    payload: { encryptedData: string; iv: string; authTag: string; nonce?: string; metadata?: unknown };
    resultProofHash: string;
  }): Promise<WalrusReceipt> {
    if ((input.payload as Record<string, unknown>).encryptionKey) {
      throw new Error('encryptionKey must never be uploaded to public Walrus storage');
    }
    if (!input.payload.encryptedData || !input.payload.iv || !input.payload.authTag) {
      throw new Error('encryptedData iv and authTag are required');
    }
    if (!ethers.isHexString(input.resultProofHash, 32)) throw new Error('resultProofHash must be bytes32');

    const procurement = await this.getProcurement(input.procurementId);
    if (Number(procurement.status) !== 1) throw new Error('Procurement is not funded');
    if (Number(procurement.deadline) <= Math.floor(Date.now() / 1000)) throw new Error('Procurement deadline has passed');

    const providerWallet = await this.circle.getWallet(input.providerWalletId);
    if (!providerWallet.address || providerWallet.address.toLowerCase() !== procurement.provider.toLowerCase()) {
      throw new Error('Circle wallet does not match the procurement provider');
    }

    const bytes = Buffer.from(JSON.stringify(input.payload));
    const contentHash = ethers.keccak256(bytes);
    const blobId = await this.walrus.storeBlob(bytes);
    const blobIdHash = ethers.keccak256(ethers.toUtf8Bytes(blobId));

    // Read-after-write makes the Walrus upload load-bearing before delivery is submitted.
    const retrieved = await this.walrus.retrieveBlob(blobId);
    if (ethers.keccak256(retrieved) !== contentHash) throw new Error('Walrus read-back verification failed');

    const timestamp = Date.now();
    const receiptHash = ethers.solidityPackedKeccak256(
      ['uint256', 'address', 'address', 'uint256', 'bytes32', 'bytes32', 'bytes32', 'uint256'],
      [input.procurementId, procurement.buyer, procurement.provider, procurement.amount, blobIdHash, contentHash, input.resultProofHash, timestamp]
    );
    const signature = await this.brokerSigner.signMessage(ethers.getBytes(receiptHash));
    const deliveryTransaction = await this.treasury.submitDelivery(input.procurementId, blobIdHash, input.resultProofHash);
    const circleTransaction = { hash: deliveryTransaction.hash, receipt: await deliveryTransaction.wait() };

    const receipt: WalrusReceipt = {
      procurementId: input.procurementId,
      payer: procurement.buyer,
      provider: procurement.provider,
      amountAtomic: procurement.amount.toString(),
      blobId,
      blobIdHash,
      contentHash,
      resultProofHash: input.resultProofHash,
      timestamp,
      broker: this.brokerSigner.address,
      signature,
      circleTransaction,
    };
    this.receipts.set(input.procurementId, receipt);
    this.saveReceipts();
    return receipt;
  }

  async verifyDelivery(procurementId: string): Promise<WalrusReceipt> {
    const receipt = this.receipts.get(procurementId);
    if (!receipt) throw new Error('No broker receipt exists for this procurement');
    const procurement = await this.getProcurement(procurementId);
    if (Number(procurement.status) !== 2) throw new Error('Delivery is not confirmed on Arc');
    if (procurement.walrusBlobHash.toLowerCase() !== receipt.blobIdHash.toLowerCase()) {
      throw new Error('Arc Walrus commitment does not match broker receipt');
    }
    const bytes = await this.walrus.retrieveBlob(receipt.blobId);
    if (ethers.keccak256(bytes) !== receipt.contentHash) throw new Error('Walrus content no longer matches receipt');
    return receipt;
  }

  getReceipt(procurementId: string): WalrusReceipt | undefined {
    return this.receipts.get(procurementId);
  }

  private async getProcurement(procurementId: string): Promise<any> {
    return this.treasury.getProcurement(procurementId);
  }

  private loadReceipts(): void {
    if (!fs.existsSync(this.receiptFile)) return;
    const parsed = JSON.parse(fs.readFileSync(this.receiptFile, 'utf8')) as Record<string, WalrusReceipt>;
    Object.entries(parsed).forEach(([id, receipt]) => this.receipts.set(id, receipt));
  }

  private saveReceipts(): void {
    fs.writeFileSync(this.receiptFile, JSON.stringify(Object.fromEntries(this.receipts), null, 2));
  }
}
