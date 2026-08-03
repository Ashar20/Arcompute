import { v4 as uuidv4 } from 'uuid';
import { EncryptionService } from './EncryptionService';
import { WalrusService } from './WalrusService';
import { EvmService } from './EvmService';
import { ModelMetadata, ModelResponse, ModelUploadRequest, EncryptedModelData, BackendWallet } from '../types';
import * as fs from 'fs';
import * as path from 'path';

export class ModelService {
  private encryptionService: EncryptionService;
  private walrusService: WalrusService;
  private evmService: EvmService;
  private backendWallet: BackendWallet;
  private modelsStorage: Map<string, ModelResponse & { encryptedData: EncryptedModelData }>;

  constructor(
    encryptionService: EncryptionService,
    walrusService: WalrusService,
    evmService: EvmService,
    backendWallet: BackendWallet
  ) {
    this.encryptionService = encryptionService;
    this.walrusService = walrusService;
    this.evmService = evmService;
    this.backendWallet = backendWallet;

    this.modelsStorage = new Map();
    this.loadStoredModels();
  }

  /**
   * Upload and register a new model
   */
  async uploadModel(request: ModelUploadRequest): Promise<ModelResponse> {
    const modelId = uuidv4();

    try {
      // Decode the base64 dockerfile
      const dockerfileContent = Buffer.from(request.dockerfile, 'base64').toString('utf-8');

      // Generate hashes for the model
      const metadataJson = JSON.stringify(request.metadata);
      const dockerfileHash = await this.generateHash(dockerfileContent);
      const metadataHash = await this.generateHash(metadataJson);

      // Encrypt with EncryptionService (always works, no external dependency)
      const encryptedModel: EncryptedModelData = this.encryptionService.encryptModel(dockerfileContent, modelId);

      // Store on Walrus
      const blobId = await this.walrusService.storeModelData(encryptedModel);
      encryptedModel.blobId = blobId;

      // Try to register on EVM blockchain
      try {
        await this.evmService.registerModel(
          modelId,
          request.metadata,
          request.uploaderAddress,
          metadataHash,
          dockerfileHash
        );
      } catch (evmError) {
        console.error('EVM registration failed:', evmError);
        // Continue without EVM registration for now
      }

      // Create the model response
      const modelResponse: ModelResponse = {
        id: modelId,
        metadata: request.metadata,
        uploaderAddress: request.uploaderAddress,
        createdAt: new Date().toISOString(),
        dockerfileHash,
        metadataHash
      };

      // Store locally
      this.modelsStorage.set(modelId, {
        ...modelResponse,
        encryptedData: encryptedModel
      });
      this.saveStoredModels();

      return modelResponse;

    } catch (error) {
      console.error('Failed to upload model:', error);
      throw error;
    }
  }

  /**
   * Get all models (metadata only)
   */
  async getModels(): Promise<ModelResponse[]> {
    return Array.from(this.modelsStorage.values()).map(({ encryptedData, ...model }) => model);
  }

  /**
   * Get a specific model by ID (metadata only)
   */
  async getModelById(modelId: string): Promise<ModelResponse | null> {
    const storedModel = this.modelsStorage.get(modelId);
    if (!storedModel) {
      return null;
    }

    const { encryptedData, ...model } = storedModel;
    return model;
  }

  /**
   * Get the decrypted dockerfile for a model
   */
  async getModelDockerfile(modelId: string, requesterAddress: string): Promise<string> {
    try {
      if (!modelId || modelId === 'undefined') {
        throw new Error('Invalid model ID provided');
      }

      const storedModel = this.modelsStorage.get(modelId);
      if (!storedModel) {
        throw new Error(`Model not found: ${modelId}`);
      }

      const { encryptedData } = storedModel;

      // Check access - for now, only allow the owner
      if (requesterAddress !== storedModel.uploaderAddress) {
        throw new Error('Access denied: requester not authorized');
      }

      // Decrypt with EncryptionService (direct decryption, no SEAL policy check)
      const decryptedContent = this.encryptionService.decryptModel(encryptedData);
      return decryptedContent;
    } catch (error) {
      console.error('Failed to get model dockerfile:', error);
      throw new Error(`Failed to get model dockerfile: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Update allowlist for a model
   */
  async updateAllowlist(modelId: string, serverAddresses: string[]): Promise<void> {
    try {
      await this.evmService.updateAllowlist(modelId, serverAddresses);
    } catch (error) {
      console.error('Failed to update allowlist on EVM:', error);
      // Allowlist update is best-effort for now
    }
  }

  /**
   * Get encrypted model data without decryption (for client-side decryption)
   */
  async getEncryptedModelData(modelId: string, requesterAddress: string): Promise<EncryptedModelData> {
    try {
      const storedModel = this.modelsStorage.get(modelId);
      if (!storedModel) {
        throw new Error('Model not found');
      }

      if (requesterAddress !== storedModel.uploaderAddress) {
        throw new Error('Access denied: requester not authorized');
      }

      const { encryptedData } = storedModel;
      return encryptedData;
    } catch (error) {
      throw new Error(`Failed to get encrypted model data: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Get backend server address for miner registration
   */
  getServerAddress(): string {
    return this.backendWallet.address;
  }

  /**
   * Add session hash to model's training data
   */
  async addTrainingData(modelId: string, sessionHash: string): Promise<void> {
    try {
      const storedModel = this.modelsStorage.get(modelId);
      if (!storedModel) {
        throw new Error(`Model not found: ${modelId}`);
      }

      if (!storedModel.trainingData) {
        storedModel.trainingData = [];
      }

      if (storedModel.trainingData.includes(sessionHash)) {
        console.log(`Session hash ${sessionHash} already exists in training data for model ${modelId}`);
        return;
      }

      storedModel.trainingData.push(sessionHash);
      this.saveStoredModels();

      console.log(`Added session hash ${sessionHash} to training data for model ${modelId} (total: ${storedModel.trainingData.length})`);
    } catch (error) {
      console.error('Failed to add training data:', error);
      throw error;
    }
  }

  /**
   * Generate SHA-256 hash of content
   */
  private async generateHash(content: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(content);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Load stored models from file
   */
  private loadStoredModels(): void {
    try {
      const storagePath = path.join(process.cwd(), 'models-storage.json');
      if (fs.existsSync(storagePath)) {
        const data = fs.readFileSync(storagePath, 'utf-8');
        const storedData = JSON.parse(data);

        for (const [key, value] of Object.entries(storedData)) {
          this.modelsStorage.set(key, value as any);
        }
      }
    } catch (error) {
      console.warn('Failed to load stored models:', error);
    }
  }

  /**
   * Save stored models to file
   */
  private saveStoredModels(): void {
    try {
      const storagePath = path.join(process.cwd(), 'models-storage.json');
      const data = Object.fromEntries(this.modelsStorage);
      fs.writeFileSync(storagePath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (error) {
      console.error('Failed to save stored models:', error);
    }
  }
}
