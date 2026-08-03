import { WebSocket } from 'ws';
import { SessionData, SessionMessage, WebSocketMessage } from '../types/session.types';
import { WalrusStorage } from './WalrusStorage';
import fetch from 'node-fetch';

export class SessionManager {
    private sessions: Map<string, SessionData>;
    private connections: Map<string, Set<WebSocket>>; // Multiple connections per session
    private connectionToSession: Map<WebSocket, string>; // Track which session a connection belongs to
    private connectionToWallet: Map<WebSocket, string>; // Track wallet address for each connection
    private walrusStorage: WalrusStorage;
    private heartbeatInterval: number;
    private sessionTimeout: number;
    private heartbeatTimers: Map<string, NodeJS.Timeout>;
    private timeoutTimers: Map<string, NodeJS.Timeout>;
    private backendUrl: string;
    private subprocesses: Map<string, import('child_process').ChildProcess>; // Track inference handler subprocesses

    constructor(walrusStorage: WalrusStorage, heartbeatInterval: number = 30000, sessionTimeout: number = 300000, backendUrl: string = 'http://localhost:3001') {
        this.sessions = new Map();
        this.connections = new Map();
        this.connectionToSession = new Map();
        this.connectionToWallet = new Map();
        this.walrusStorage = walrusStorage;
        this.heartbeatInterval = heartbeatInterval;
        this.sessionTimeout = sessionTimeout;
        this.heartbeatTimers = new Map();
        this.timeoutTimers = new Map();
        this.backendUrl = backendUrl;
        this.subprocesses = new Map();
    }

    generateSessionId(): string {
        return `session_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
    }

    extractModelIdFromSessionId(sessionId: string): string | null {
        if (!sessionId || typeof sessionId !== 'string') {
            return null;
        }

        // Session format: {uuid}-{modelId}
        // UUID has 4 hyphens, so modelId starts after the 5th hyphen
        const parts = sessionId.split('-');
        if (parts.length < 6) { // UUID (5 parts) + at least 1 modelId part
            return null;
        }

        // Take everything from index 5 onwards and join back with hyphens
        return parts.slice(5).join('-');
    }

    async fetchModelDeployment(modelId: string): Promise<{port: number, status: string} | null> {
        try {
            const response = await fetch(`${this.backendUrl}/models/${modelId}/deployment`);

            if (!response.ok) {
                if (response.status === 404) {
                    return null; // Model not deployed
                }
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const data: any = await response.json();
            return {
                port: data.port,
                status: data.status
            };
        } catch (error) {
            console.error(`Failed to fetch deployment info for model ${modelId}:`, error);
            return null;
        }
    }

    spawnInferenceHandler(sessionId: string, modelId: string, port: number): void {
        try {
            console.log(`🔄 Spawning inference handler for session ${sessionId}, model ${modelId}, port ${port}`);

            const { spawn } = require('child_process');
            const inferenceHandlerPath = require('path').join(__dirname, 'InferenceHandler.ts');

            // Get the WebSocket URL from environment or default
            const wsUrl = process.env.WS_URL || 'ws://localhost:8080';

            // Spawn the inference handler subprocess
            const subprocess = spawn('npx', ['ts-node', '--transpile-only', inferenceHandlerPath], {
                env: {
                    ...process.env,
                    SESSION_ID: sessionId,
                    MODEL_ID: modelId,
                    MODEL_PORT: port.toString(),
                    WS_URL: wsUrl,
                    BACKEND_URL: this.backendUrl
                },
                stdio: ['pipe', 'pipe', 'pipe'] // Capture stdout, stderr
            });

            // Track the subprocess
            this.subprocesses.set(sessionId, subprocess);

            // Handle subprocess output
            subprocess.stdout.on('data', (data: Buffer) => {
                console.log(`[InferenceHandler ${sessionId}] ${data.toString().trim()}`);
            });

            subprocess.stderr.on('data', (data: Buffer) => {
                console.error(`[InferenceHandler ${sessionId} ERROR] ${data.toString().trim()}`);
            });

            subprocess.on('close', (code: number) => {
                console.log(`Inference handler for session ${sessionId} exited with code ${code}`);
                this.subprocesses.delete(sessionId);
            });

            subprocess.on('error', (error: Error) => {
                console.error(`Failed to spawn inference handler for session ${sessionId}:`, error);
                this.subprocesses.delete(sessionId);
            });

            console.log(`✅ Inference handler spawned for session ${sessionId}`);

        } catch (error) {
            console.error(`Failed to spawn inference handler for session ${sessionId}:`, error);
        }
    }

    async createSession(ws: WebSocket, sessionId: string, walletAddress: string): Promise<string> {
        if (!sessionId) {
            throw new Error('Session ID is required');
        }

        if (!walletAddress) {
            throw new Error('Wallet address is required');
        }

        // Check if session already exists
        if (this.sessions.has(sessionId)) {
            throw new Error(`Session ${sessionId} already exists. Use join_session instead.`);
        }
        
        const sessionData: SessionData = {
            sessionId: sessionId,
            createdAt: new Date().toISOString(),
            status: 'waiting', // Waiting for second client
            messages: [],
            clientCount: 1,
            metadata: {
                creator: walletAddress
            }
        };

        this.sessions.set(sessionId, sessionData);
        this.connections.set(sessionId, new Set([ws]));
        this.connectionToSession.set(ws, sessionId);
        this.connectionToWallet.set(ws, walletAddress);

        // Extract modelId from sessionId and setup inference handler
        const modelId = this.extractModelIdFromSessionId(sessionId);
        if (modelId) {
            console.log(`🔍 Extracted modelId: ${modelId} from session: ${sessionId}`);

            // Fetch deployment info
            const deploymentInfo = await this.fetchModelDeployment(modelId);
            if (deploymentInfo) {
                console.log(`📦 Model ${modelId} is deployed on port ${deploymentInfo.port}`);

                // Store model info in session metadata
                sessionData.metadata = {
                    ...sessionData.metadata,
                    modelId,
                    deploymentPort: deploymentInfo.port,
                    deploymentStatus: deploymentInfo.status
                };

                // Spawn inference handler subprocess
                this.spawnInferenceHandler(sessionId, modelId, deploymentInfo.port);
            } else {
                console.warn(`⚠️ Model ${modelId} is not deployed. Session will be created but inference handler won't be spawned.`);
                // Still create the session, but user will get an error when they try to send messages
                sessionData.metadata = {
                    ...sessionData.metadata,
                    modelId,
                    deploymentError: 'Model not deployed'
                };
            }
        } else {
            console.warn(`⚠️ Could not extract modelId from sessionId: ${sessionId}. Session created without inference handler.`);
        }

        // Note: Session will be saved to Walrus only when closed
        // During active session, we keep it in memory only

        // Setup heartbeat for this connection
        this.setupHeartbeat(sessionId, ws);

        // Setup timeout
        this.setupTimeout(sessionId);

        console.log(`Session created: ${sessionId} by ${walletAddress} (waiting for second client)`);
        return sessionId;
    }

    async joinSession(ws: WebSocket, sessionId: string, walletAddress: string): Promise<string> {
        if (!walletAddress) {
            throw new Error('Wallet address is required');
        }

        const session = this.sessions.get(sessionId);
        if (!session) {
            throw new Error(`Session ${sessionId} not found`);
        }

        if (session.status === 'closed' || session.status === 'error') {
            throw new Error(`Session ${sessionId} is no longer active`);
        }

        const connections = this.connections.get(sessionId);
        if (!connections) {
            throw new Error(`No connections found for session ${sessionId}`);
        }

        // Check if session is full (max 2 clients)
        if (connections.size >= 2) {
            throw new Error(`Session ${sessionId} is full (2 clients already connected)`);
        }

        // Add new connection
        connections.add(ws);
        this.connectionToSession.set(ws, sessionId);
        this.connectionToWallet.set(ws, walletAddress);
        session.clientCount = connections.size;

        // Store wallet address in metadata
        if (!session.metadata) {
            session.metadata = {};
        }
        session.metadata.participant = walletAddress;

        // If both clients are connected, mark as active
        if (connections.size === 2) {
            session.status = 'active';
            console.log(`Session ${sessionId} is now active with 2 clients`);
        }

        // Setup heartbeat for this connection
        this.setupHeartbeat(sessionId, ws);

        // Reset timeout on join
        this.resetTimeout(sessionId);

        console.log(`Client (${walletAddress}) joined session: ${sessionId} (${connections.size}/2 clients)`);
        return sessionId;
    }

    async addMessage(sessionId: string, message: SessionMessage): Promise<void> {
        const session = this.sessions.get(sessionId);
        if (!session) {
            throw new Error(`Session ${sessionId} not found`);
        }

        session.messages.push(message);
        
        // Messages are kept in memory during active session
        // Will be saved to Walrus only when session closes

        // Reset timeout on activity
        this.resetTimeout(sessionId);
    }

    async closeSession(sessionId: string, reason?: string): Promise<void> {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return; // Session already closed or doesn't exist
        }

        session.status = 'closed';
        session.closedAt = new Date().toISOString();

        if (reason) {
            session.messages.push({
                type: 'system',
                content: `Session closed: ${reason}`,
                timestamp: new Date().toISOString(),
                direction: 'outgoing'
            });
        }

        // Clean up timers
        this.clearTimers(sessionId);

        // Save final session state to Walrus (encrypted)
        try {
            await this.walrusStorage.saveSession(session);
            console.log(`Session ${sessionId} saved to Walrus storage`);
            
            // Get blobId from encrypted session metadata
            const encryptedSessionMetadata = this.walrusStorage.getEncryptedSessionMetadata(sessionId);
            if (encryptedSessionMetadata && encryptedSessionMetadata.blobId) {
                // Evaluate and store training data (async, non-blocking)
                this.evaluateAndStoreTrainingData(session, encryptedSessionMetadata.blobId).catch(error => {
                    console.error(`Failed to evaluate session ${sessionId} for training data:`, error);
                });
            }
        } catch (error) {
            console.error(`Failed to save session ${sessionId} to Walrus:`, error);
            // Continue with cleanup even if save fails
        }

        // Close all WebSocket connections in this session
        const connections = this.connections.get(sessionId);
        if (connections) {
            for (const ws of connections) {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.close(1000, 'Session closed');
                }
                this.connectionToSession.delete(ws);
                this.connectionToWallet.delete(ws);
            }
        }

        // Kill associated inference handler subprocess
        const subprocess = this.subprocesses.get(sessionId);
        if (subprocess) {
            console.log(`🛑 Killing inference handler subprocess for session ${sessionId}`);
            subprocess.kill('SIGTERM');

            // Give it 5 seconds to exit gracefully, then force kill
            setTimeout(() => {
                if (!subprocess.killed) {
                    console.log(`⚠️ Force killing inference handler subprocess for session ${sessionId}`);
                    subprocess.kill('SIGKILL');
                }
            }, 5000);

            this.subprocesses.delete(sessionId);
        }

        // Remove from memory
        this.sessions.delete(sessionId);
        this.connections.delete(sessionId);

        console.log(`Session closed: ${sessionId}`);
    }

    async removeConnection(ws: WebSocket): Promise<void> {
        const sessionId = this.connectionToSession.get(ws);
        if (!sessionId) {
            return;
        }

        const connections = this.connections.get(sessionId);
        if (connections) {
            connections.delete(ws);
            const session = this.sessions.get(sessionId);
            if (session) {
                session.clientCount = connections.size;
            }

            // If no connections left, close the session (will save to Walrus)
            if (connections.size === 0) {
                await this.closeSession(sessionId, 'All clients disconnected');
            }
        }

        this.connectionToSession.delete(ws);
        this.connectionToWallet.delete(ws);
    }

    getSession(sessionId: string): SessionData | undefined {
        return this.sessions.get(sessionId);
    }

    getConnections(sessionId: string): Set<WebSocket> | undefined {
        return this.connections.get(sessionId);
    }

    getSessionForConnection(ws: WebSocket): string | undefined {
        return this.connectionToSession.get(ws);
    }

    async broadcastToSession(sessionId: string, message: SessionMessage, excludeWs?: WebSocket): Promise<void> {
        const connections = this.connections.get(sessionId);
        if (!connections) {
            return;
        }

        // Send to all connections in the session except the sender
        for (const ws of connections) {
            if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
                try {
                    ws.send(JSON.stringify({
                        type: message.type,
                        content: message.content,
                        timestamp: message.timestamp,
                        sessionId: sessionId
                    }));
                } catch (error) {
                    console.error(`Failed to send message to client in session ${sessionId}:`, error);
                }
            }
        }
    }

    private setupHeartbeat(sessionId: string, ws: WebSocket): void {
        // Create a unique timer key for this connection
        const timerKey = `${sessionId}_${ws}`;
        
        const timer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
                try {
                    ws.ping();
                } catch (error) {
                    console.error(`Heartbeat failed for connection in session ${sessionId}:`, error);
                    this.removeConnection(ws);
                }
            } else {
                clearInterval(timer);
                this.heartbeatTimers.delete(timerKey);
            }
        }, this.heartbeatInterval);

        this.heartbeatTimers.set(timerKey, timer);

        // Handle pong response
        ws.on('pong', () => {
            this.resetTimeout(sessionId);
        });
    }

    private setupTimeout(sessionId: string): void {
        this.resetTimeout(sessionId);
    }

    private resetTimeout(sessionId: string): void {
        const existingTimer = this.timeoutTimers.get(sessionId);
        if (existingTimer) {
            clearTimeout(existingTimer);
        }

        const timer = setTimeout(() => {
            console.log(`Session ${sessionId} timed out`);
            this.closeSession(sessionId, 'Session timeout');
        }, this.sessionTimeout);

        this.timeoutTimers.set(sessionId, timer);
    }

    private clearTimers(sessionId: string): void {
        // Clear all heartbeat timers for this session
        for (const [key, timer] of this.heartbeatTimers.entries()) {
            if (key.startsWith(sessionId)) {
                clearInterval(timer);
                this.heartbeatTimers.delete(key);
            }
        }

        const timeoutTimer = this.timeoutTimers.get(sessionId);
        if (timeoutTimer) {
            clearTimeout(timeoutTimer);
            this.timeoutTimers.delete(sessionId);
        }
    }

    async handleError(sessionId: string, error: Error): Promise<void> {
        const session = this.sessions.get(sessionId);
        if (session) {
            session.status = 'error';
            session.messages.push({
                type: 'error',
                content: error.message,
                timestamp: new Date().toISOString(),
                direction: 'incoming'
            });
        }

        // Close session (will save to Walrus with error state)
        await this.closeSession(sessionId, `Error: ${error.message}`);
    }

    getWalletForConnection(ws: WebSocket): string | undefined {
        return this.connectionToWallet.get(ws);
    }

    getAllActiveSessions(): string[] {
        return Array.from(this.sessions.keys());
    }

    /**
     * Convert SessionData to evaluation payload format
     */
    private convertToEvaluationFormat(session: SessionData): any {
        return {
            sessionId: session.sessionId,
            messages: session.messages.map(msg => ({
                type: msg.type,
                content: msg.content,
                direction: msg.direction,
                timestamp: msg.timestamp
            })),
            metadata: session.metadata,
            status: session.status,
            createdAt: session.createdAt,
            closedAt: session.closedAt
        };
    }

    /**
     * Fetch models from backend (minimal format: id + metadata only)
     */
    private async fetchModelsFromBackend(): Promise<Array<{ id: string; metadata: any }>> {
        try {
            const response = await fetch(`${this.backendUrl}/models`);
            if (!response.ok) {
                throw new Error(`Failed to fetch models: ${response.status}`);
            }
            const data = await response.json() as any;
            const models = data.models || [];
            
            // Transform to minimal format: only id and metadata
            return models.map((model: any) => ({
                id: model.id,
                metadata: model.metadata
            }));
        } catch (error) {
            console.error('Failed to fetch models from backend:', error);
            return [];
        }
    }

    /**
     * Evaluate session against models using backend evaluation API
     */
    private async evaluateSession(sessionPayload: any, models: Array<{ id: string; metadata: any }>): Promise<any[]> {
        try {
            const response = await fetch(`${this.backendUrl}/api/evaluate-session`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    session: sessionPayload,
                    registry: models,
                    options: {
                        topK: 100,
                        redactPII: false,
                        useEmbeddings: true
                    }
                })
            });

            if (!response.ok) {
                throw new Error(`Evaluation failed: ${response.status}`);
            }

            const result = await response.json() as any;
            return result.evaluations || [];
        } catch (error) {
            console.error('Failed to evaluate session:', error);
            return [];
        }
    }

    /**
     * Update model training data via backend API
     */
    private async updateModelTrainingData(modelId: string, sessionHash: string): Promise<void> {
        try {
            const response = await fetch(`${this.backendUrl}/models/${modelId}/training-data`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    sessionHash
                })
            });

            if (!response.ok) {
                throw new Error(`Failed to update training data: ${response.status}`);
            }

            console.log(`✓ Added session ${sessionHash} to training data for model ${modelId}`);
        } catch (error) {
            console.error(`Failed to update training data for model ${modelId}:`, error);
        }
    }

    /**
     * Evaluate session and store training data for relevant models
     */
    private async evaluateAndStoreTrainingData(session: SessionData, blobId: string): Promise<void> {
        try {
            console.log(`\n=== Evaluating session ${session.sessionId} for training data ===`);
            
            // Fetch all models (minimal format)
            const models = await this.fetchModelsFromBackend();
            if (models.length === 0) {
                console.log('No models found in backend, skipping evaluation');
                return;
            }
            console.log(`Fetched ${models.length} models from backend`);

            // Convert session to evaluation format
            const sessionPayload = this.convertToEvaluationFormat(session);

            // Evaluate session against all models
            const evaluations = await this.evaluateSession(sessionPayload, models);
            console.log(`Received ${evaluations.length} evaluation results`);

            // Filter models that need this session data (ingest or review)
            const relevantEvaluations = evaluations.filter(
                (evaluation: any) => evaluation.recommendedAction === 'ingest' || evaluation.recommendedAction === 'review'
            );

            console.log(`Found ${relevantEvaluations.length} models that need this session data:`);
            relevantEvaluations.forEach((evaluation: any) => {
                console.log(`  - ${evaluation.name} (${evaluation.modelId}): ${evaluation.recommendedAction} (score: ${evaluation.relevanceScore})`);
            });

            // Update training data for each relevant model
            for (const evaluation of relevantEvaluations) {
                await this.updateModelTrainingData(evaluation.modelId, blobId);
            }

            console.log(`=== Evaluation complete for session ${session.sessionId} ===\n`);
        } catch (error) {
            console.error('Error in evaluateAndStoreTrainingData:', error);
        }
    }
}

