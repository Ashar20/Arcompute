import * as crypto from 'crypto';

export interface EncryptedModelData {
  encryptedData: string;
  encryptionKey: string;
  iv: string;
  authTag: string;
  blobId: string;
  nonce: string;
  modelId: string;
}

export class EncryptionService {
  /**
   * Encrypt data using AES-256-GCM
   */
  encrypt(data: string | Buffer): {
    encryptedData: string;
    encryptionKey: string;
    iv: string;
    authTag: string;
  } {
    const key = crypto.randomBytes(32); // 256-bit key
    const iv = crypto.randomBytes(12); // 96-bit IV for GCM

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const inputBuffer = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data;

    const encrypted = Buffer.concat([
      cipher.update(inputBuffer),
      cipher.final(),
    ]);

    const authTag = cipher.getAuthTag();

    return {
      encryptedData: encrypted.toString('base64'),
      encryptionKey: key.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
    };
  }

  /**
   * Decrypt AES-256-GCM encrypted data
   */
  decrypt(
    encryptedData: string,
    encryptionKey: string,
    iv: string,
    authTag: string
  ): string {
    const key = Buffer.from(encryptionKey, 'base64');
    const ivBuf = Buffer.from(iv, 'base64');
    const tag = Buffer.from(authTag, 'base64');
    const ciphertext = Buffer.from(encryptedData, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuf);
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString('utf-8');
  }

  /**
   * Encrypt model dockerfile content
   */
  encryptModel(dockerfileContent: string, modelId: string): EncryptedModelData {
    const { encryptedData, encryptionKey, iv, authTag } = this.encrypt(dockerfileContent);

    const nonce = crypto.randomUUID();

    return {
      encryptedData,
      encryptionKey,
      iv,
      authTag,
      blobId: '',
      nonce,
      modelId,
    };
  }

  /**
   * Decrypt model using stored key (access control is on-chain)
   */
  decryptModel(encryptedModel: EncryptedModelData): string {
    return this.decrypt(
      encryptedModel.encryptedData,
      encryptedModel.encryptionKey,
      encryptedModel.iv,
      encryptedModel.authTag
    );
  }

  /**
   * Always returns true -- no external dependencies needed
   */
  isConfigured(): boolean {
    return true;
  }
}
