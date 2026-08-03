import * as fs from 'fs';
import * as path from 'path';
import { SessionData } from '../types/session.types';

export class JsonStorage {
    private jsonDir: string;

    constructor(jsonDir: string) {
        this.jsonDir = jsonDir;
        this.ensureDirectory();
    }

    private ensureDirectory(): void {
        if (!fs.existsSync(this.jsonDir)) {
            fs.mkdirSync(this.jsonDir, { recursive: true });
        }
    }

    async saveSession(sessionData: SessionData): Promise<void> {
        try {
            const filePath = path.join(this.jsonDir, `${sessionData.sessionId}.json`);
            const data = JSON.stringify(sessionData, null, 2);
            await fs.promises.writeFile(filePath, data, 'utf-8');
        } catch (error) {
            throw new Error(`Failed to save session data: ${error}`);
        }
    }

    async updateSession(sessionId: string, updates: Partial<SessionData>): Promise<void> {
        try {
            const filePath = path.join(this.jsonDir, `${sessionId}.json`);
            
            // Read existing session if it exists
            let sessionData: SessionData;
            if (fs.existsSync(filePath)) {
                const existingData = await fs.promises.readFile(filePath, 'utf-8');
                sessionData = JSON.parse(existingData);
            } else {
                throw new Error(`Session ${sessionId} not found`);
            }

            // Merge updates
            sessionData = { ...sessionData, ...updates };
            
            // Save updated session
            const data = JSON.stringify(sessionData, null, 2);
            await fs.promises.writeFile(filePath, data, 'utf-8');
        } catch (error) {
            throw new Error(`Failed to update session data: ${error}`);
        }
    }

    async loadSession(sessionId: string): Promise<SessionData | null> {
        try {
            const filePath = path.join(this.jsonDir, `${sessionId}.json`);
            if (!fs.existsSync(filePath)) {
                return null;
            }
            const data = await fs.promises.readFile(filePath, 'utf-8');
            return JSON.parse(data) as SessionData;
        } catch (error) {
            throw new Error(`Failed to load session data: ${error}`);
        }
    }

    async listSessions(): Promise<string[]> {
        try {
            const files = await fs.promises.readdir(this.jsonDir);
            return files
                .filter(file => file.endsWith('.json'))
                .map(file => file.replace('.json', ''));
        } catch (error) {
            throw new Error(`Failed to list sessions: ${error}`);
        }
    }
}

