import { ethers } from 'ethers';
import { ModelMetadata, ModelResponse } from '../types';

// Minimal ABIs -- only the function signatures this service actually calls
const MODEL_REGISTRY_ABI = [
  'function registerModel(string modelId, address uploader, string metadataHash, string dockerfileHash) external returns (bytes32)',
  'function getModelCount() view returns (uint256)',
  'event ModelRegistered(string indexed modelId, address indexed uploader, string metadataHash, string dockerfileHash, uint256 timestamp)',
] as const;

const ACCESS_CONTROL_ABI = [
  'function updateAllowlist(string modelId, address[] serverAddresses) external',
  'function isServerAllowed(string modelId, address server) view returns (bool)',
] as const;

const FINETUNE_PROOF_REGISTRY_ABI = [
  'function storeProof(string modelId, uint256 timestampMs, string[] sessionHashes, bytes signature) external returns (uint256)',
  'function getProofCount(string modelId) view returns (uint256)',
  'function getProof(string modelId, uint256 index) view returns (uint256 id, uint256 timestampMs, string[] sessionHashes, bytes signature, uint256 storedAt)',
  'event ProofStored(string indexed modelId, uint256 proofId, uint256 timestampMs)',
] as const;

export class EvmService {
  private provider: ethers.JsonRpcProvider;
  private signer: ethers.Wallet;
  private registry: ethers.Contract;
  private accessControl: ethers.Contract;
  private finetuneProofRegistry: ethers.Contract;

  constructor(
    provider: ethers.JsonRpcProvider,
    signer: ethers.Wallet,
    registryAddress: string,
    accessControlAddress: string,
    finetuneProofRegistryAddress: string
  ) {
    this.provider = provider;
    this.signer = signer;

    this.registry = new ethers.Contract(registryAddress, MODEL_REGISTRY_ABI, signer);
    this.accessControl = new ethers.Contract(accessControlAddress, ACCESS_CONTROL_ABI, signer);
    this.finetuneProofRegistry = new ethers.Contract(finetuneProofRegistryAddress, FINETUNE_PROOF_REGISTRY_ABI, signer);
  }

  /**
   * Register a new model on the EVM registry contract
   */
  async registerModel(
    modelId: string,
    _metadata: ModelMetadata,
    uploaderAddress: string,
    metadataHash: string,
    dockerfileHash: string
  ): Promise<string> {
    try {
      const tx = await this.registry.registerModel(
        modelId,
        uploaderAddress,
        metadataHash,
        dockerfileHash
      );
      const receipt = await tx.wait();
      console.log(`Model ${modelId} registered on EVM with tx: ${receipt.hash}`);
      return receipt.hash;
    } catch (error) {
      throw new Error(`Failed to register model on EVM: ${error}`);
    }
  }

  /**
   * Get all models by querying ModelRegistered events
   */
  async getModels(): Promise<ModelResponse[]> {
    try {
      const filter = this.registry.filters.ModelRegistered();
      const events = await this.registry.queryFilter(filter);

      const models: ModelResponse[] = events.map((event) => {
        const log = event as ethers.EventLog;
        const args = log.args;
        return {
          id: args[0] as string,             // modelId
          metadata: {
            name: '',
            company: '',
            parameters: '',
            goodAt: '',
            needsImprovement: '',
          },
          uploaderAddress: args[1] as string, // uploader
          createdAt: new Date(Number(args[4]) * 1000).toISOString(), // timestamp
          dockerfileHash: args[3] as string,
          metadataHash: args[2] as string,
        };
      });

      return models;
    } catch (error) {
      console.error('Failed to get models from EVM:', error);
      return [];
    }
  }

  /**
   * Get a specific model by ID from events
   */
  async getModelById(modelId: string): Promise<ModelResponse | null> {
    try {
      const filter = this.registry.filters.ModelRegistered(modelId);
      const events = await this.registry.queryFilter(filter);

      if (events.length === 0) {
        return null;
      }

      const log = events[events.length - 1] as ethers.EventLog;
      const args = log.args;

      return {
        id: args[0] as string,
        metadata: {
          name: '',
          company: '',
          parameters: '',
          goodAt: '',
          needsImprovement: '',
        },
        uploaderAddress: args[1] as string,
        createdAt: new Date(Number(args[4]) * 1000).toISOString(),
        dockerfileHash: args[3] as string,
        metadataHash: args[2] as string,
      };
    } catch (error) {
      console.error(`Failed to get model ${modelId} from EVM:`, error);
      return null;
    }
  }

  /**
   * Update the allowlist for a model
   */
  async updateAllowlist(modelId: string, serverAddresses: string[]): Promise<void> {
    try {
      const tx = await this.accessControl.updateAllowlist(modelId, serverAddresses);
      await tx.wait();
      console.log(`Allowlist updated for model ${modelId}`);
    } catch (error) {
      throw new Error(`Failed to update allowlist: ${error}`);
    }
  }

  /**
   * Check if a server is allowed to access a model
   */
  async isServerAllowed(modelId: string, serverAddress: string): Promise<boolean> {
    try {
      return await this.accessControl.isServerAllowed(modelId, serverAddress);
    } catch (error) {
      console.error('Failed to check server permission:', error);
      return false;
    }
  }

  /**
   * Store a fine-tuning proof on-chain
   */
  async storeFineTuneProof(
    modelId: string,
    timestampMs: number,
    sessionHashes: string[],
    signature: string
  ): Promise<string> {
    try {
      const sigBytes = ethers.getBytes('0x' + signature.replace(/^0x/, ''));
      const tx = await this.finetuneProofRegistry.storeProof(
        modelId,
        timestampMs,
        sessionHashes,
        sigBytes
      );
      const receipt = await tx.wait();

      // Extract proofId from ProofStored event
      for (const log of receipt.logs) {
        try {
          const parsed = this.finetuneProofRegistry.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === 'ProofStored') {
            return parsed.args.proofId.toString();
          }
        } catch {
          // not our event, skip
        }
      }

      return receipt.hash;
    } catch (error) {
      console.error('Failed to store fine-tuning proof:', error);
      throw error;
    }
  }

  /**
   * Get all fine-tuning proofs for a model
   */
  async getFineTuneProofs(modelId: string): Promise<any[]> {
    try {
      const count: bigint = await this.finetuneProofRegistry.getProofCount(modelId);
      const proofs: any[] = [];

      for (let i = 0n; i < count; i++) {
        const [id, timestampMs, sessionHashes, signature, storedAt] =
          await this.finetuneProofRegistry.getProof(modelId, i);

        proofs.push({
          id: id.toString(),
          modelId,
          timestampMs: Number(timestampMs),
          sessionHashes: [...sessionHashes],
          signature: ethers.hexlify(signature),
          storedAt: new Date(Number(storedAt) * 1000).toISOString(),
        });
      }

      return proofs;
    } catch (error) {
      console.error('Failed to get fine-tuning proofs:', error);
      throw error;
    }
  }
}
