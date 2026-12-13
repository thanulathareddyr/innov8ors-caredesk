import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import { createInitialState, INITIAL_DOCTOR_SLOTS, type DoctorSlot } from './seedData.ts';
import type { CareDeskState } from '../src/types/caredesk.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'caredesk-store.json');

interface PersistedData {
  state: CareDeskState;
  slots: DoctorSlot[];
}

class CareDeskStore {
  private data: PersistedData;
  private sseClients = new Set<Response>();

  constructor() {
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedData {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedData;
        if (parsed?.state?.calls && parsed?.state?.patients) {
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Could not load store from disk, initializing fresh seed:', err);
    }
    const fresh: PersistedData = {
      state: createInitialState(),
      slots: structuredClone(INITIAL_DOCTOR_SLOTS),
    };
    this.saveToDisk(fresh);
    return fresh;
  }

  private saveToDisk(payload: PersistedData = this.data): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to persist store to disk:', err);
    }
  }

  getState(): CareDeskState {
    return this.data.state;
  }

  getSlots(): DoctorSlot[] {
    return this.data.slots;
  }

  commit(eventType = 'state_updated', payload?: unknown): CareDeskState {
    this.saveToDisk();
    this.broadcast(eventType, payload ?? this.data.state);
    return this.data.state;
  }

  resetDemo(): CareDeskState {
    this.data = {
      state: createInitialState(),
      slots: structuredClone(INITIAL_DOCTOR_SLOTS),
    };
    this.saveToDisk();
    this.broadcast('state_updated', this.data.state);
    return this.data.state;
  }

  addSseClient(res: Response): void {
    this.sseClients.add(res);
  }

  removeSseClient(res: Response): void {
    this.sseClients.delete(res);
  }

  broadcast(event: string, data: unknown): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(serialized);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
}

export const store = new CareDeskStore();
