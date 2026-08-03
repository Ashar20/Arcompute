export interface SessionMessage {
    type: 'message' | 'system' | 'error';
    content: string;
    timestamp: string;
    direction: 'incoming' | 'outgoing';
}

export interface SessionData {
    sessionId: string;
    createdAt: string;
    closedAt?: string;
    status: 'active' | 'closed' | 'error' | 'waiting';
    messages: SessionMessage[];
    clientCount: number;
    metadata?: Record<string, any>;
}

export interface WebSocketMessage {
    type: 'create_session' | 'join_session' | 'message' | 'close' | 'ping' | 'pong' | 'authenticate' | 'challenge';
    sessionId?: string;
    content?: string;
    timestamp?: string;
    walletAddress?: string;
    signature?: string;
    challenge?: string;
}

export interface SessionConfig {
    port: number;
    jsonDir: string;
    heartbeatInterval: number;
    sessionTimeout: number;
}

export interface WalletInfo {
    address: string;
    privateKey: string;
    publicKey: string;
    wallet: any; // ethers.Wallet
}

export interface EncryptedSession {
    encryptedData: string;        // Base64 AES-256-GCM encrypted session JSON
    encryptionKey: string;        // Base64 AES key
    iv: string;                   // Base64 initialization vector
    authTag: string;              // Base64 GCM auth tag
    blobId: string;               // Walrus blob ID
    nonce: string;                // Additional nonce
    sessionId: string;
}
