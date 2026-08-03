import fetch from 'node-fetch';
import { SessionData, EncryptedSession } from '../types/session.types';
import { EncryptionService } from './EncryptionService';
import * as fs from 'fs';
import * as path from 'path';

export interface WalrusConfig {
    publisherUrl: string;
    aggregatorUrl: string;
    epochs: number; // Number of epochs to store data
}

export class WalrusStorage {
    private encryptionService: EncryptionService;
    private config: WalrusConfig;
    private sessionIndex: Map<string, EncryptedSession>; // sessionId -> EncryptedSession metadata
    private indexFile: string;

    constructor(encryptionService: EncryptionService, config: WalrusConfig, indexFile?: string) {
        this.encryptionService = encryptionService;
        this.config = config;
        this.indexFile = indexFile || path.join(process.cwd(), 'walrus-index.json');
        this.sessionIndex = new Map();
        this.loadIndex();
    }

    /**
     * Load session index from file
     */
    private loadIndex(): void {
        try {
            if (fs.existsSync(this.indexFile)) {
                const data = fs.readFileSync(this.indexFile, 'utf-8');
                const entries = JSON.parse(data);
                this.sessionIndex = new Map(Object.entries(entries));
            }
        } catch (error) {
            console.error('Failed to load session index:', error);
        }
    }

    /**
     * Save session index to file
     */
    private saveIndex(): void {
        try {
            const entries = Object.fromEntries(this.sessionIndex);
            fs.writeFileSync(this.indexFile, JSON.stringify(entries, null, 2), 'utf-8');
        } catch (error) {
            console.error('Failed to save session index:', error);
        }
    }

    /**
     * Store a blob on Walrus
     */
    private async storeBlob(data: Buffer): Promise<string> {
        try {
            // Use /v1/blobs endpoint (working with Cetus Zone)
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
            // Walrus returns different formats - handle both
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
    private async retrieveBlob(blobId: string): Promise<Buffer> {
        try {
            // Use /v1/blobs/<blobId> for retrieval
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
     * Save session data (encrypt with AES-256-GCM and store on Walrus)
     */
    async saveSession(sessionData: SessionData): Promise<void> {
        try {
            // Encrypt session data
            const encryptedSession = this.encryptionService.encryptSession(sessionData);

            // Public Walrus blobs contain ciphertext only. Key material stays in the private local index.
            const blobData = Buffer.from(JSON.stringify({
                encryptedData: encryptedSession.encryptedData,
                iv: encryptedSession.iv,
                authTag: encryptedSession.authTag,
                nonce: encryptedSession.nonce,
                sessionId: sessionData.sessionId
            }));

            // Store on Walrus
            const blobId = await this.storeBlob(blobData);

            // Update encrypted session with blob ID
            encryptedSession.blobId = blobId;

            // Store in index
            this.sessionIndex.set(sessionData.sessionId, encryptedSession);
            this.saveIndex();

            console.log(`Session ${sessionData.sessionId} stored on Walrus with blob ID: ${blobId}`);
        } catch (error) {
            throw new Error(`Failed to save session: ${error}`);
        }
    }

    /**
     * Load session data (retrieve from Walrus and decrypt with AES-256-GCM)
     * The decryption key is read from the private local index, never from Walrus.
     */
    async loadSession(sessionId: string): Promise<SessionData | null> {
        try {
            // Get encrypted session from index
            const encryptedSession = this.sessionIndex.get(sessionId);
            if (!encryptedSession) {
                return null;
            }

            // Retrieve blob from Walrus
            const blobData = await this.retrieveBlob(encryptedSession.blobId);
            const storedData = JSON.parse(blobData.toString('utf-8'));

            // Reconstruct encrypted session with data from Walrus
            const fullEncryptedSession: EncryptedSession = {
                ...encryptedSession,
                encryptedData: storedData.encryptedData,
                encryptionKey: encryptedSession.encryptionKey,
                iv: storedData.iv,
                authTag: storedData.authTag,
                nonce: storedData.nonce
            };

            // Decrypt using AES-256-GCM
            const sessionData = this.encryptionService.decryptSession(fullEncryptedSession);

            return sessionData;
        } catch (error) {
            console.error(`Failed to load session ${sessionId}:`, error);
            return null;
        }
    }

    /**
     * List all session IDs
     */
    async listSessions(): Promise<string[]> {
        return Array.from(this.sessionIndex.keys());
    }

    /**
     * Check if a session exists
     */
    hasSession(sessionId: string): boolean {
        return this.sessionIndex.has(sessionId);
    }

    /**
     * Get encrypted session metadata (without decrypting)
     */
    getEncryptedSessionMetadata(sessionId: string): EncryptedSession | undefined {
        return this.sessionIndex.get(sessionId);
    }
}
