export interface ModelMetadata {
  name: string;
  company: string;
  parameters: string;
  goodAt: string;
  needsImprovement: string;
}

export interface ModelUploadRequest {
  dockerfile: string;
  metadata: ModelMetadata;
  uploaderAddress: string;
}

export interface ModelResponse {
  id: string;
  metadata: ModelMetadata;
  uploaderAddress: string;
  createdAt: string;
  dockerfileHash: string;
  metadataHash: string;
  trainingData?: string[];
}

export interface EncryptedModelData {
  encryptedData: string;
  encryptionKey: string;
  iv: string;
  authTag: string;
  blobId: string;
  nonce: string;
  modelId: string;
}

export interface BackendWallet {
  address: string;
  privateKey: string;
  publicKey: string;
}

export interface ServerConfig {
  port: number;
  evmRpcUrl: string;
  registryAddress: string;
  accessControlAddress: string;
  finetuneProofRegistryAddress: string;
  walrusPublisherUrl: string;
  walrusAggregatorUrl: string;
  walrusEpochs: number;
}
