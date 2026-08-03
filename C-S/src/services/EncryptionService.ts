import * as crypto from 'crypto';
import { SessionData, EncryptedSession } from '../types/session.types';

export class EncryptionService {
    /**
     * AES-256-GCM encryption service.
     * No constructor args needed - purely local crypto, no key servers.
     */

    /**
     * Always returns true - local crypto requires no external configuration.
     */
    isFullyConfigured(): boolean {
        return true;
    }

    /**
     * Encrypt session data using AES-256-GCM.
     * Generates a random 256-bit key and 12-byte IV per encryption.
     */
    encryptSession(sessionData: SessionData): EncryptedSession {
        // Serialize session data to JSON
        const plaintext = JSON.stringify(sessionData);
        const plaintextBuffer = Buffer.from(plaintext, 'utf-8');

        // Generate random 256-bit (32-byte) AES key
        const key = crypto.randomBytes(32);

        // Generate random 12-byte IV (recommended size for GCM)
        const iv = crypto.randomBytes(12);

        // Encrypt with AES-256-GCM
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const encrypted = Buffer.concat([
            cipher.update(plaintextBuffer),
            cipher.final()
        ]);
        const authTag = cipher.getAuthTag();

        // Generate a nonce for additional metadata
        const nonce = crypto.randomBytes(16).toString('hex');

        return {
            encryptedData: encrypted.toString('base64'),
            encryptionKey: key.toString('base64'),
            iv: iv.toString('base64'),
            authTag: authTag.toString('base64'),
            blobId: '',       // Set by WalrusStorage after upload
            nonce,
            sessionId: sessionData.sessionId
        };
    }

    /**
     * Decrypt session data using AES-256-GCM.
     * Uses the key, IV, and authTag stored in the EncryptedSession.
     */
    decryptSession(encryptedSession: EncryptedSession): SessionData {
        // Decode base64 fields
        const encryptedData = Buffer.from(encryptedSession.encryptedData, 'base64');
        const key = Buffer.from(encryptedSession.encryptionKey, 'base64');
        const iv = Buffer.from(encryptedSession.iv, 'base64');
        const authTag = Buffer.from(encryptedSession.authTag, 'base64');

        // Decrypt with AES-256-GCM
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);

        const decrypted = Buffer.concat([
            decipher.update(encryptedData),
            decipher.final()
        ]);

        // Parse JSON back to SessionData
        const jsonString = decrypted.toString('utf-8');
        return JSON.parse(jsonString) as SessionData;
    }
}
