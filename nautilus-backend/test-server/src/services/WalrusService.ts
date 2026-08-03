import fetch from 'node-fetch';
import { EncryptedModelData } from '../types';

export interface WalrusConfig {
  publisherUrl: string;
  aggregatorUrl: string;
  epochs: number;
}

export class WalrusService {
  private config: WalrusConfig;

  constructor(config: WalrusConfig) {
    this.config = config;
  }

  /**
   * Store encrypted model data on Walrus
   */
  async storeModelData(encryptedModel: EncryptedModelData): Promise<string> {
    try {
      // Prepare blob data - store the encrypted model metadata
      const blobData = Buffer.from(JSON.stringify({
        encryptedData: encryptedModel.encryptedData,
        iv: encryptedModel.iv,
        authTag: encryptedModel.authTag,
        nonce: encryptedModel.nonce,
        modelId: encryptedModel.modelId
      }));

      // Store on Walrus
      const blobId = await this.storeBlob(blobData);

      return blobId;
    } catch (error) {
      throw new Error(`Failed to store model on Walrus: ${error}`);
    }
  }

  /**
   * Retrieve encrypted model data from Walrus
   */
  async retrieveModelData(blobId: string, encryptionKey: string): Promise<EncryptedModelData> {
    try {
      const blobData = await this.retrieveBlob(blobId);
      const storedData = JSON.parse(blobData.toString('utf-8'));

      return {
        encryptedData: storedData.encryptedData,
        encryptionKey,
        iv: storedData.iv,
        authTag: storedData.authTag,
        blobId,
        nonce: storedData.nonce,
        modelId: storedData.modelId
      };
    } catch (error) {
      throw new Error(`Failed to retrieve model from Walrus: ${error}`);
    }
  }

  /**
   * Store a blob on Walrus
   */
  async storeBlob(data: Buffer): Promise<string> {
    try {
      const response = await fetch(`${this.config.publisherUrl}/v1/blobs?epochs=${this.config.epochs}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
        },
        body: data,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Walrus store failed: ${response.status} - ${errorText}`);
      }

      const result = await response.json() as any;

      // Extract blob ID from response
      if (result.newlyCreated?.blobObject?.blobId) {
        return result.newlyCreated.blobObject.blobId;
      } else if (result.alreadyCertified?.blobId) {
        return result.alreadyCertified.blobId;
      } else if (result.blobId) {
        return result.blobId;
      }

      throw new Error('Failed to extract blob ID from Walrus response');
    } catch (error) {
      throw new Error(`Failed to store blob on Walrus: ${error}`);
    }
  }

  /**
   * Retrieve a blob from Walrus
   */
  async retrieveBlob(blobId: string): Promise<Buffer> {
    try {
      const response = await fetch(`${this.config.aggregatorUrl}/v1/blobs/${blobId}`);

      if (!response.ok) {
        throw new Error(`Walrus retrieve failed: ${response.status}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } catch (error) {
      throw new Error(`Failed to retrieve blob from Walrus: ${error}`);
    }
  }

  /**
   * Check if Walrus service is available
   */
  async isAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.config.aggregatorUrl}/health`);
      return response.ok;
    } catch (error) {
      console.warn('Walrus service health check failed:', error);
      return false;
    }
  }
}
