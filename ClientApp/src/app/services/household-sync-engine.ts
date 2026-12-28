import { ErrorHandler, Inject, Injectable, InjectionToken, Optional, inject, signal } from '@angular/core';
import { createStore, get, keys, UseStore } from 'idb-keyval';

import { ShoppingItem } from '../models/shopping.model';
import type { SyncEntityType, SyncState } from '../models/sync.model';
import { TodoItem } from '../models/todo.model';
import { TodoStep } from '../models/todo-step.model';
import { AuthService } from './auth.service';

export type { SyncEntityType, SyncState } from '../models/sync.model';

export interface SyncScope {
    accountId: string;
    householdId: string;
}

export interface SyncEntity {
    key: string;
    scopeKey: string;
    accountId: string;
    householdId: string;
    entityType: SyncEntityType;
    localId: string;
    externalId: string | null;
    serverRevision: number | null;
    fields: Record<string, unknown>;
    parentLocalId: string | null;
    parentExternalId: string | null;
    deletedLocally: boolean;
    syncStatus?: SyncState;
    pendingFields?: string[];
}

export interface SyncRemoteEntity {
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number;
    deletedAt: string | null;
    fields: Record<string, unknown> | null;
    parentExternalId?: string | null;
}

export interface SyncPullResult {
    status: 'ok' | 'cursor_expired';
    entityType: SyncEntityType;
    entities: SyncRemoteEntity[];
    highWaterRevision: number;
}

export interface HouseholdSyncRpcAdapter {
    create(
        scope: SyncScope,
        entity: SyncEntity,
        parentExternalId: string | null,
        operationId: string,
    ): Promise<SyncRemoteEntity>;
    patch(
        scope: SyncScope,
        entityType: SyncEntityType,
        entityId: string,
        field: string,
        value: unknown,
    ): Promise<{ serverRevision: number }>;
    delete(
        scope: SyncScope,
        entityType: SyncEntityType,
        entityId: string,
    ): Promise<{ serverRevision: number }>;
    pullDelta(scope: SyncScope, entityType: SyncEntityType, afterRevision: number): Promise<SyncPullResult>;
    pullSnapshot(scope: SyncScope, entityType: SyncEntityType): Promise<SyncPullResult>;
}

type OutboxOperation = {
    key: string;
    scopeKey: string;
    accountId: string;
    householdId: string;
    entityType: SyncEntityType;
    localId: string;
    kind: 'create' | 'patch' | 'delete';
    field: string | null;
    value: unknown;
    version: number;
    operationId: string | null;
    submitted: boolean;
    createFields: Record<string, unknown> | null;
    failed: boolean;
    createdAt: number;
};

type CursorRecord = { key: string; value: number | true };

const syncEntityStoreName = 'entities';
const syncOutboxStoreName = 'outbox';
const syncCursorStoreName = 'cursors';
const entityTypes: SyncEntityType[] = ['todo', 'todo_step', 'shopping_item'];

export const HOUSEHOLD_SYNC_DATABASE_NAME = new InjectionToken<string>('HOUSEHOLD_SYNC_DATABASE_NAME', {
    providedIn: 'root',
    factory: () => 'our-life-household-sync-db',
});

export const HOUSEHOLD_SYNC_RPC = new InjectionToken<HouseholdSyncRpcAdapter>('HOUSEHOLD_SYNC_RPC', {
    providedIn: 'root',
    factory: () => inject(SupabaseHouseholdSyncRpcAdapter),
});

function scopeKey(scope: SyncScope): string {
    return JSON.stringify([scope.accountId, scope.householdId]);
}

function entityKey(scope: SyncScope, entityType: SyncEntityType, localId: string): string {
    return JSON.stringify([scope.accountId, scope.householdId, entityType, localId]);
}

function operationKey(
    scope: SyncScope,
    entityType: SyncEntityType,
    localId: string,
    kind: OutboxOperation['kind'],
    field?: string,
): string {
    return JSON.stringify([scope.accountId, scope.householdId, entityType, localId, kind, field ?? null]);
}

function cursorKey(scope: SyncScope, entityType: SyncEntityType): string {
    return JSON.stringify([scope.accountId, scope.householdId, entityType]);
}

function importKey(scope: SyncScope, entityType: SyncEntityType): string {
    return JSON.stringify([scope.accountId, scope.householdId, entityType, 'legacy-imported']);
}

function snapshotRequiredKey(scope: SyncScope, entityType: SyncEntityType): string {
    return JSON.stringify([scope.accountId, scope.householdId, entityType, 'snapshot-required']);
}

interface DatabaseCacheEntry {
    openingPromise: Promise<IDBDatabase>;
    connection: IDBDatabase | null;
}

function isInvalidStateError(error: unknown): boolean {
    return typeof error === 'object'
        && error !== null
        && (error as { name?: unknown }).name === 'InvalidStateError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asIsoTimestamp(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function asRevision(value: unknown): number {
    const revision = typeof value === 'number' ? value : Number(value);
    if (!Number.isSafeInteger(revision) || revision < 0) {
        throw new Error('Household sync response contained an invalid server revision.');
    }
    return revision;
}

@Injectable({ providedIn: 'root' })
export class HouseholdSyncRepository {
    private databaseCache: DatabaseCacheEntry | null = null;

    constructor(@Inject(HOUSEHOLD_SYNC_DATABASE_NAME) private readonly databaseName: string) { }

    async read(scope: SyncScope, entityType: SyncEntityType): Promise<SyncEntity[]> {
        const [entities, operations] = await Promise.all([
            this.readAll<SyncEntity>(syncEntityStoreName),
            this.readAll<OutboxOperation>(syncOutboxStoreName),
        ]);
        const key = scopeKey(scope);
        return entities
            .filter((entity) =>
                entity.scopeKey === key && entity.entityType === entityType && !entity.deletedLocally,
            )
            .map((entity) => {
                const pending = operations.filter((operation) =>
                    operation.scopeKey === key
                    && operation.entityType === entityType
                    && operation.localId === entity.localId,
                );
                const pendingFields = [...new Set(pending
                    .filter((operation) => operation.kind === 'patch')
                    .map((operation) => operation.field)
                    .filter((field): field is string => !!field))];
                return {
                    ...entity,
                    syncStatus: pending.some((operation) => operation.failed)
                        ? 'failed'
                        : pending.length > 0 ? 'pending' : 'synced',
                    pendingFields,
                };
            });
    }

    async isLegacyImported(scope: SyncScope, entityType: SyncEntityType): Promise<boolean> {
        const record = await this.readOne<CursorRecord>(syncCursorStoreName, importKey(scope, entityType));
        return record?.value === true;
    }

    async snapshotRequired(scope: SyncScope, entityType: SyncEntityType): Promise<boolean> {
        const record = await this.readOne<CursorRecord>(syncCursorStoreName, snapshotRequiredKey(scope, entityType));
        return record?.value === true;
    }

    async clearSnapshotRequired(scope: SyncScope, entityType: SyncEntityType): Promise<void> {
        await this.write([syncCursorStoreName], (transaction, complete) => {
            transaction.objectStore(syncCursorStoreName).delete(snapshotRequiredKey(scope, entityType));
            complete(undefined);
        });
    }

    async importLegacy(
        scope: SyncScope,
        entityType: SyncEntityType,
        entities: SyncEntity[],
    ): Promise<void> {
        await this.write([syncEntityStoreName, syncCursorStoreName], (transaction, complete) => {
            const cursors = transaction.objectStore(syncCursorStoreName);
            const entityStore = transaction.objectStore(syncEntityStoreName);
            const importedRequest = cursors.get(importKey(scope, entityType));
            const cursorRequest = cursors.get(cursorKey(scope, entityType));
            const existingRequest = entityStore.getAll();
            let importedReady = false;
            let cursorReady = false;
            let existingReady = false;
            let imported = false;
            let cursor = 0;
            let existing: SyncEntity[] = [];
            const commit = () => {
                if (!importedReady || !cursorReady || !existingReady) return;
                if (imported) {
                    complete(undefined);
                    return;
                }
                if (cursor > 0) {
                    cursors.put({ key: importKey(scope, entityType), value: true } satisfies CursorRecord);
                    complete(undefined);
                    return;
                }
                const currentScope = scopeKey(scope);
                const scopedEntities = existing.filter((entity) =>
                    entity.scopeKey === currentScope && entity.entityType === entityType,
                );
                const existingKeys = new Set(scopedEntities.map((entity) => entity.key));
                const existingExternalIds = new Set(scopedEntities
                    .map((entity) => entity.externalId)
                    .filter((externalId): externalId is string => !!externalId));
                const kept = entities.filter((entity) =>
                    !existingKeys.has(entity.key)
                    && (!entity.externalId || !existingExternalIds.has(entity.externalId)),
                );
                for (const entity of kept) entityStore.put(entity);
                cursors.put({ key: importKey(scope, entityType), value: true } satisfies CursorRecord);
                if (kept.length > 0) {
                    cursors.put({
                        key: snapshotRequiredKey(scope, entityType),
                        value: true,
                    } satisfies CursorRecord);
                }
                complete(undefined);
            };
            importedRequest.onsuccess = () => {
                imported = importedRequest.result?.value === true;
                importedReady = true;
                commit();
            };
            cursorRequest.onsuccess = () => {
                const value = cursorRequest.result?.value;
                cursor = typeof value === 'number' ? value : 0;
                cursorReady = true;
                commit();
            };
            existingRequest.onsuccess = () => {
                existing = existingRequest.result as SyncEntity[];
                existingReady = true;
                commit();
            };
        });
    }

    async create(scope: SyncScope, entity: SyncEntity): Promise<void> {
        const createOperation: OutboxOperation = {
            key: operationKey(scope, entity.entityType, entity.localId, 'create'),
            scopeKey: entity.scopeKey,
            accountId: scope.accountId,
            householdId: scope.householdId,
            entityType: entity.entityType,
            localId: entity.localId,
            kind: 'create',
            field: null,
            value: null,
            version: 1,
            operationId: crypto.randomUUID(),
            submitted: false,
            createFields: { ...entity.fields },
            failed: false,
            createdAt: Date.now(),
        };
        await this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            transaction.objectStore(syncEntityStoreName).put(entity);
            transaction.objectStore(syncOutboxStoreName).put(createOperation);
            complete(undefined);
        });
    }

    async patch(
        scope: SyncScope,
        entityType: SyncEntityType,
        localId: string,
        field: string,
        value: unknown,
    ): Promise<SyncEntity | null> {
        const key = entityKey(scope, entityType, localId);
        const outboxKey = operationKey(scope, entityType, localId, 'patch', field);
        return this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            const entityRequest = transaction.objectStore(syncEntityStoreName).get(key);
            const operationRequest = transaction.objectStore(syncOutboxStoreName).get(outboxKey);
            let entityReady = false;
            let operationReady = false;
            let entity: SyncEntity | undefined;
            let operation: OutboxOperation | undefined;
            const commit = () => {
                if (!entityReady || !operationReady) return;
                if (!entity || entity.deletedLocally) {
                    complete(null);
                    return;
                }
                const updated = { ...entity, fields: { ...entity.fields, [field]: value } };
                const nextOperation: OutboxOperation = {
                    key: outboxKey,
                    scopeKey: updated.scopeKey,
                    accountId: scope.accountId,
                    householdId: scope.householdId,
                    entityType,
                    localId,
                    kind: 'patch',
                    field,
                    value,
                    version: (operation?.version ?? 0) + 1,
                    operationId: null,
                    submitted: false,
                    createFields: null,
                    failed: false,
                    createdAt: operation?.createdAt ?? Date.now(),
                };
                transaction.objectStore(syncEntityStoreName).put(updated);
                transaction.objectStore(syncOutboxStoreName).put(nextOperation);
                complete(updated);
            };
            entityRequest.onsuccess = () => {
                entity = entityRequest.result as SyncEntity | undefined;
                entityReady = true;
                commit();
            };
            operationRequest.onsuccess = () => {
                operation = operationRequest.result as OutboxOperation | undefined;
                operationReady = true;
                commit();
            };
        });
    }

    async delete(scope: SyncScope, entityType: SyncEntityType, localId: string): Promise<void> {
        await this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            const entitiesRequest = transaction.objectStore(syncEntityStoreName).getAll();
            const outboxRequest = transaction.objectStore(syncOutboxStoreName).getAll();
            let entitiesReady = false;
            let outboxReady = false;
            let entities: SyncEntity[] = [];
            let operations: OutboxOperation[] = [];
            const commit = () => {
                if (!entitiesReady || !outboxReady) return;
                const key = entityKey(scope, entityType, localId);
                const current = entities.find((entity) => entity.key === key);
                if (!current) {
                    complete(undefined);
                    return;
                }
                const entityStore = transaction.objectStore(syncEntityStoreName);
                const outboxStore = transaction.objectStore(syncOutboxStoreName);
                const scopedOperations = operations.filter((operation) =>
                    operation.scopeKey === current.scopeKey
                    && operation.entityType === entityType
                    && operation.localId === localId,
                );
                const createOperation = scopedOperations.find((operation) => operation.kind === 'create');
                const descendants = entityType === 'todo'
                    ? entities.filter((entity) =>
                        entity.scopeKey === current.scopeKey
                        && entity.entityType === 'todo_step'
                        && entity.parentLocalId === localId,
                    )
                    : [];
                const recordsToRemove = [current, ...descendants];

                if (createOperation && !createOperation.submitted) {
                    for (const entity of recordsToRemove) entityStore.delete(entity.key);
                    for (const operation of operations) {
                        if (recordsToRemove.some((entity) =>
                            operation.scopeKey === entity.scopeKey
                            && operation.entityType === entity.entityType
                            && operation.localId === entity.localId,
                        )) outboxStore.delete(operation.key);
                    }
                    complete(undefined);
                    return;
                }

                const deleted = { ...current, deletedLocally: true };
                entityStore.put(deleted);
                for (const operation of scopedOperations) {
                    if (operation.kind !== 'create') outboxStore.delete(operation.key);
                }
                outboxStore.put({
                    key: operationKey(scope, entityType, localId, 'delete'),
                    scopeKey: current.scopeKey,
                    accountId: scope.accountId,
                    householdId: scope.householdId,
                    entityType,
                    localId,
                    kind: 'delete',
                    field: null,
                    value: null,
                    version: 1,
                    operationId: null,
                    submitted: false,
                    createFields: null,
                    failed: false,
                    createdAt: Date.now(),
                } satisfies OutboxOperation);

                for (const descendant of descendants) {
                    entityStore.delete(descendant.key);
                    for (const operation of operations) {
                        if (operation.scopeKey === descendant.scopeKey
                            && operation.entityType === descendant.entityType
                            && operation.localId === descendant.localId) {
                            outboxStore.delete(operation.key);
                        }
                    }
                }
                complete(undefined);
            };
            entitiesRequest.onsuccess = () => {
                entities = entitiesRequest.result as SyncEntity[];
                entitiesReady = true;
                commit();
            };
            outboxRequest.onsuccess = () => {
                operations = outboxRequest.result as OutboxOperation[];
                outboxReady = true;
                commit();
            };
        });
    }

    async listOutbox(scope: SyncScope): Promise<OutboxOperation[]> {
        return (await this.readAll<OutboxOperation>(syncOutboxStoreName))
            .filter((operation) => operation.scopeKey === scopeKey(scope));
    }

    async getEntity(scope: SyncScope, entityType: SyncEntityType, localId: string): Promise<SyncEntity | null> {
        return (await this.readOne<SyncEntity>(syncEntityStoreName, entityKey(scope, entityType, localId))) ?? null;
    }

    async markCreateSubmitted(scope: SyncScope, operation: OutboxOperation): Promise<boolean> {
        return this.updateOperation(scope, operation, (current) => ({
            ...current,
            submitted: true,
            failed: false,
        }));
    }

    async markOperationFailed(scope: SyncScope, operation: OutboxOperation): Promise<void> {
        await this.updateOperation(scope, operation, (current) => ({ ...current, failed: true }));
    }

    async acknowledgeCreate(
        scope: SyncScope,
        localId: string,
        entityType: SyncEntityType,
        remote: SyncRemoteEntity,
    ): Promise<void> {
        await this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            const entities = transaction.objectStore(syncEntityStoreName);
            const outbox = transaction.objectStore(syncOutboxStoreName);
            const entitiesRequest = entities.getAll();
            const outboxRequest = outbox.getAll();
            let entitiesReady = false;
            let outboxReady = false;
            let currentEntities: SyncEntity[] = [];
            let operations: OutboxOperation[] = [];
            const commit = () => {
                if (!entitiesReady || !outboxReady) return;
                const currentScope = scopeKey(scope);
                const scopedEntities = currentEntities.filter((entity) =>
                    entity.scopeKey === currentScope && entity.entityType === entityType,
                );
                const acknowledged = scopedEntities.find((entity) => entity.localId === localId);
                outbox.delete(operationKey(scope, entityType, localId, 'create'));
                if (!acknowledged) {
                    complete(undefined);
                    return;
                }

                const survivor: SyncEntity = {
                    ...acknowledged,
                    externalId: remote.entityId,
                    serverRevision: Math.max(acknowledged.serverRevision ?? 0, remote.serverRevision),
                    fields: { ...acknowledged.fields },
                };
                const acknowledgedOperations = operations.filter((operation) =>
                    operation.scopeKey === currentScope
                    && operation.entityType === entityType
                    && operation.localId === localId,
                );
                const pendingPatches = new Map<string, OutboxOperation>();
                for (const operation of acknowledgedOperations) {
                    if (operation.kind === 'patch' && operation.field) {
                        pendingPatches.set(operation.field, operation);
                    }
                }

                const duplicates = scopedEntities.filter((entity) =>
                    entity.localId !== localId && entity.externalId === remote.entityId,
                );
                let deleteRequested = false;
                for (const duplicate of duplicates) {
                    const duplicateOperations = operations.filter((operation) =>
                        operation.scopeKey === currentScope
                        && operation.entityType === entityType
                        && operation.localId === duplicate.localId,
                    );
                    for (const [field, value] of Object.entries(duplicate.fields)) {
                        if (pendingPatches.has(field)) continue;
                        survivor.fields[field] = value;
                    }
                    for (const operation of duplicateOperations) {
                        if (operation.kind !== 'patch' || !operation.field) continue;
                        const existing = pendingPatches.get(operation.field);
                        if (existing && operation.createdAt < existing.createdAt) continue;
                        const merged: OutboxOperation = {
                            ...operation,
                            key: operationKey(scope, entityType, localId, 'patch', operation.field),
                            scopeKey: currentScope,
                            accountId: scope.accountId,
                            householdId: scope.householdId,
                            entityType,
                            localId,
                        };
                        outbox.put(merged);
                        pendingPatches.set(operation.field, merged);
                        survivor.fields[operation.field] = operation.value;
                    }
                    if (duplicateOperations.some((operation) => operation.kind === 'delete')) {
                        deleteRequested = true;
                    }
                    survivor.serverRevision = Math.max(
                        survivor.serverRevision ?? 0,
                        duplicate.serverRevision ?? 0,
                    );
                    entities.delete(duplicate.key);
                    for (const operation of duplicateOperations) outbox.delete(operation.key);
                }

                if (deleteRequested) {
                    survivor.deletedLocally = true;
                    for (const operation of pendingPatches.values()) outbox.delete(operation.key);
                    outbox.put({
                        key: operationKey(scope, entityType, localId, 'delete'),
                        scopeKey: currentScope,
                        accountId: scope.accountId,
                        householdId: scope.householdId,
                        entityType,
                        localId,
                        kind: 'delete',
                        field: null,
                        value: null,
                        version: 1,
                        operationId: null,
                        submitted: false,
                        createFields: null,
                        failed: false,
                        createdAt: Date.now(),
                    } satisfies OutboxOperation);
                }
                entities.put(survivor);
                complete(undefined);
            };
            entitiesRequest.onsuccess = () => {
                currentEntities = entitiesRequest.result as SyncEntity[];
                entitiesReady = true;
                commit();
            };
            outboxRequest.onsuccess = () => {
                operations = outboxRequest.result as OutboxOperation[];
                outboxReady = true;
                commit();
            };
        });
    }

    async acknowledgePatch(
        scope: SyncScope,
        entityType: SyncEntityType,
        localId: string,
        field: string,
        version: number,
        revision: number,
    ): Promise<void> {
        await this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            const entities = transaction.objectStore(syncEntityStoreName);
            const outbox = transaction.objectStore(syncOutboxStoreName);
            const key = entityKey(scope, entityType, localId);
            const outboxKey = operationKey(scope, entityType, localId, 'patch', field);
            const entityRequest = entities.get(key);
            const operationRequest = outbox.get(outboxKey);
            let entityReady = false;
            let operationReady = false;
            let entity: SyncEntity | undefined;
            let operation: OutboxOperation | undefined;
            const commit = () => {
                if (!entityReady || !operationReady) return;
                if (entity) {
                    entities.put({
                        ...entity,
                        serverRevision: Math.max(entity.serverRevision ?? 0, revision),
                    } satisfies SyncEntity);
                }
                if (operation?.version === version) outbox.delete(outboxKey);
                complete(undefined);
            };
            entityRequest.onsuccess = () => {
                entity = entityRequest.result as SyncEntity | undefined;
                entityReady = true;
                commit();
            };
            operationRequest.onsuccess = () => {
                operation = operationRequest.result as OutboxOperation | undefined;
                operationReady = true;
                commit();
            };
        });
    }

    async acknowledgeDelete(
        scope: SyncScope,
        entityType: SyncEntityType,
        localId: string,
    ): Promise<void> {
        await this.write([syncEntityStoreName, syncOutboxStoreName], (transaction, complete) => {
            const entitiesRequest = transaction.objectStore(syncEntityStoreName).getAll();
            const outboxRequest = transaction.objectStore(syncOutboxStoreName).getAll();
            let entitiesReady = false;
            let outboxReady = false;
            let entities: SyncEntity[] = [];
            let operations: OutboxOperation[] = [];
            const commit = () => {
                if (!entitiesReady || !outboxReady) return;
                const current = entities.find((entity) =>
                    entity.key === entityKey(scope, entityType, localId),
                );
                const descendants = entityType === 'todo'
                    ? entities.filter((entity) =>
                        entity.scopeKey === scopeKey(scope)
                        && entity.entityType === 'todo_step'
                        && entity.parentLocalId === localId,
                    )
                    : [];
                for (const entity of [current, ...descendants]) {
                    if (!entity) continue;
                    transaction.objectStore(syncEntityStoreName).delete(entity.key);
                    for (const operation of operations) {
                        if (operation.scopeKey === entity.scopeKey
                            && operation.entityType === entity.entityType
                            && operation.localId === entity.localId) {
                            transaction.objectStore(syncOutboxStoreName).delete(operation.key);
                        }
                    }
                }
                complete(undefined);
            };
            entitiesRequest.onsuccess = () => {
                entities = entitiesRequest.result as SyncEntity[];
                entitiesReady = true;
                commit();
            };
            outboxRequest.onsuccess = () => {
                operations = outboxRequest.result as OutboxOperation[];
                outboxReady = true;
                commit();
            };
        });
    }

    async getCursor(scope: SyncScope, entityType: SyncEntityType): Promise<number> {
        const cursor = await this.readOne<CursorRecord>(syncCursorStoreName, cursorKey(scope, entityType));
        return typeof cursor?.value === 'number' ? cursor.value : 0;
    }

    async reconcile(
        scope: SyncScope,
        entityType: SyncEntityType,
        entities: SyncRemoteEntity[],
        highWaterRevision: number,
        replaceSnapshot: boolean,
    ): Promise<void> {
        await this.write(
            [syncEntityStoreName, syncOutboxStoreName, syncCursorStoreName],
            (transaction, complete) => {
                const entityStore = transaction.objectStore(syncEntityStoreName);
                const outboxStore = transaction.objectStore(syncOutboxStoreName);
                const entityRequest = entityStore.getAll();
                const outboxRequest = outboxStore.getAll();
                let entityReady = false;
                let outboxReady = false;
                let currentEntities: SyncEntity[] = [];
                let operations: OutboxOperation[] = [];
                const commit = () => {
                    if (!entityReady || !outboxReady) return;
                    const currentScope = scopeKey(scope);
                    const scopedEntities = currentEntities.filter((entity) =>
                        entity.scopeKey === currentScope && entity.entityType === entityType,
                    );
                    const liveExternalIds = new Set(
                        entities.filter((remote) => !remote.deletedAt).map((remote) => remote.entityId),
                    );

                    if (replaceSnapshot) {
                        for (const entity of scopedEntities) {
                            if (entity.externalId && !liveExternalIds.has(entity.externalId)) {
                                entityStore.delete(entity.key);
                                for (const operation of operations) {
                                    if (operation.scopeKey === currentScope
                                        && operation.entityType === entityType
                                        && operation.localId === entity.localId) {
                                        outboxStore.delete(operation.key);
                                    }
                                }
                            }
                        }
                    }

                    for (const remote of entities) {
                        const existing = scopedEntities.find((entity) => entity.externalId === remote.entityId);
                        if (remote.deletedAt) {
                            if (existing) {
                                entityStore.delete(existing.key);
                                for (const operation of operations) {
                                    if (operation.scopeKey === currentScope
                                        && operation.entityType === entityType
                                        && operation.localId === existing.localId) {
                                        outboxStore.delete(operation.key);
                                    }
                                }
                            }
                            continue;
                        }
                        if (!remote.fields) continue;

                        const localId = existing?.localId ?? crypto.randomUUID();
                        const pendingFields = new Set(operations
                            .filter((operation) =>
                                operation.scopeKey === currentScope
                                && operation.entityType === entityType
                                && operation.localId === localId
                                && operation.kind === 'patch',
                            )
                            .map((operation) => operation.field));
                        const fields = { ...(existing?.fields ?? {}) };
                        for (const [field, value] of Object.entries(remote.fields)) {
                            if (pendingFields.has(field)) continue;
                            if (field === 'completedAt' && value !== null && fields[field]) continue;
                            fields[field] = value;
                        }
                        if (!existing
                            && (entityType === 'todo' || entityType === 'shopping_item')
                            && typeof fields['createdAt'] !== 'string') {
                            fields['createdAt'] = new Date().toISOString();
                        }
                        const parentExternalId = remote.parentExternalId ?? existing?.parentExternalId ?? null;
                        const parent = parentExternalId
                            ? currentEntities.find((entity) =>
                                entity.scopeKey === currentScope
                                && entity.entityType === 'todo'
                                && entity.externalId === parentExternalId,
                            )
                            : null;
                        const updated: SyncEntity = {
                            key: entityKey(scope, entityType, localId),
                            scopeKey: currentScope,
                            accountId: scope.accountId,
                            householdId: scope.householdId,
                            entityType,
                            localId,
                            externalId: remote.entityId,
                            serverRevision: remote.serverRevision,
                            fields,
                            parentLocalId: parent?.localId ?? existing?.parentLocalId ?? null,
                            parentExternalId,
                            deletedLocally: existing?.deletedLocally ?? false,
                        };
                        entityStore.put(updated);
                        if (!existing) scopedEntities.push(updated);
                        else Object.assign(existing, updated);
                    }
                    transaction.objectStore(syncCursorStoreName).put({
                        key: cursorKey(scope, entityType),
                        value: highWaterRevision,
                    } satisfies CursorRecord);
                    complete(undefined);
                };
                entityRequest.onsuccess = () => {
                    currentEntities = entityRequest.result as SyncEntity[];
                    entityReady = true;
                    commit();
                };
                outboxRequest.onsuccess = () => {
                    operations = outboxRequest.result as OutboxOperation[];
                    outboxReady = true;
                    commit();
                };
            },
        );
    }

    private async updateOperation(
        scope: SyncScope,
        operation: OutboxOperation,
        update: (current: OutboxOperation) => OutboxOperation,
    ): Promise<boolean> {
        return this.write([syncOutboxStoreName], (transaction, complete) => {
            const store = transaction.objectStore(syncOutboxStoreName);
            const request = store.get(operation.key);
            request.onsuccess = () => {
                const current = request.result as OutboxOperation | undefined;
                if (!current || current.scopeKey !== scopeKey(scope)) {
                    complete(false);
                    return;
                }
                store.put(update(current));
                complete(true);
            };
        });
    }

    private readOne<T>(storeName: string, key: string): Promise<T | undefined> {
        return this.transaction<T | undefined>(storeName, 'readonly', (transaction, complete) => {
            const request = transaction.objectStore(storeName).get(key);
            request.onsuccess = () => complete(request.result as T | undefined);
        });
    }

    private readAll<T>(storeName: string): Promise<T[]> {
        return this.transaction<T[]>(storeName, 'readonly', (transaction, complete) => {
            const request = transaction.objectStore(storeName).getAll();
            request.onsuccess = () => complete(request.result as T[]);
        });
    }

    private write<T>(
        storeNames: string[],
        action: (transaction: IDBTransaction, complete: (result: T) => void) => void,
    ): Promise<T> {
        return this.transaction(storeNames, 'readwrite', action);
    }

    private async transaction<T>(
        storeNames: string | string[],
        mode: IDBTransactionMode,
        action: (transaction: IDBTransaction, complete: (result: T) => void) => void,
    ): Promise<T> {
        let connection = await this.openDatabase();
        const createTransaction = () => connection.transaction(storeNames, mode);
        let transaction: IDBTransaction;
        try {
            transaction = createTransaction();
        } catch (error) {
            if (!isInvalidStateError(error)) throw error;
            this.forgetConnection(connection);
            connection = await this.openDatabase();
            transaction = createTransaction();
        }
        const failureMessage = mode === 'readonly'
            ? 'IndexedDB read transaction failed.'
            : 'IndexedDB write transaction failed.';
        return new Promise<T>((resolve, reject) => {
            let result: T;
            transaction.oncomplete = () => resolve(result);
            transaction.onabort = () => reject(transaction.error ?? new Error(failureMessage));
            try {
                action(transaction, (value) => { result = value; });
            } catch (error) {
                try {
                    transaction.abort();
                } catch {
                    // The transaction has already finished; the thrown error still propagates.
                }
                reject(error);
            }
        });
    }

    private openDatabase(): Promise<IDBDatabase> {
        if (this.databaseCache) return this.databaseCache.openingPromise;
        let entry!: DatabaseCacheEntry;
        const openingPromise = new Promise<IDBDatabase>((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('IndexedDB is required for Household synchronization.'));
                return;
            }
            const request = indexedDB.open(this.databaseName, 1);
            request.onupgradeneeded = () => {
                const database = request.result;
                database.createObjectStore(syncEntityStoreName, { keyPath: 'key' });
                database.createObjectStore(syncOutboxStoreName, { keyPath: 'key' });
                database.createObjectStore(syncCursorStoreName, { keyPath: 'key' });
            };
            request.onsuccess = () => {
                entry.connection = request.result;
                resolve(request.result);
            };
            request.onerror = () => reject(request.error ?? new Error('Could not open Household sync storage.'));
        });
        entry = { openingPromise, connection: null };
        this.databaseCache = entry;
        openingPromise.catch(() => this.forgetEntry(entry));
        return openingPromise;
    }

    private forgetEntry(entry: DatabaseCacheEntry): void {
        if (this.databaseCache === entry) this.databaseCache = null;
    }

    private forgetConnection(connection: IDBDatabase): void {
        const entry = this.databaseCache;
        if (entry?.connection === connection) this.forgetEntry(entry);
    }
}

@Injectable({ providedIn: 'root' })
export class HouseholdSyncEngine {
    private readonly activeProcesses = new Map<string, Promise<void>>();
    private readonly queuedProcesses = new Map<string, Promise<void>>();

    /** Increments once each time a Household sync attempt settles, whether it succeeds or fails. */
    readonly syncVersion = signal(0);

    constructor(
        private readonly repository: HouseholdSyncRepository,
        @Inject(HOUSEHOLD_SYNC_RPC) private readonly rpc: HouseholdSyncRpcAdapter,
        private readonly errorHandler: ErrorHandler,
    ) { }

    async read(
        scope: SyncScope,
        entityType: SyncEntityType,
        parentLocalId?: string,
    ): Promise<SyncEntity[]> {
        await this.ensureLegacyImport(scope, entityType);
        let entities = await this.repository.read(scope, entityType);
        if (entityType === 'todo_step') {
            await this.ensureLegacyImport(scope, 'todo');
            const todos = await this.repository.read(scope, 'todo');
            const parentByExternalId = new Map(todos
                .filter((todo) => todo.externalId)
                .map((todo) => [todo.externalId!, todo.localId]));
            entities = entities.map((entity) => ({
                ...entity,
                parentLocalId: entity.parentExternalId
                    ? parentByExternalId.get(entity.parentExternalId) ?? entity.parentLocalId
                    : entity.parentLocalId,
            }));
            if (parentLocalId) {
                const parent = todos.find((todo) => todo.localId === parentLocalId);
                entities = entities.filter((entity) =>
                    entity.parentLocalId === parentLocalId
                    || (!!parent?.externalId && entity.parentExternalId === parent.externalId),
                );
            }
        }
        return entities;
    }

    async create(
        scope: SyncScope,
        entityType: SyncEntityType,
        fields: Record<string, unknown>,
        parentLocalId: string | null = null,
    ): Promise<SyncEntity> {
        await this.ensureLegacyImport(scope, entityType);
        if (entityType === 'todo_step') await this.ensureLegacyImport(scope, 'todo');
        const parent = parentLocalId
            ? (await this.repository.read(scope, 'todo')).find((entity) => entity.localId === parentLocalId)
            : null;
        const localId = crypto.randomUUID();
        const entity: SyncEntity = {
            key: entityKey(scope, entityType, localId),
            scopeKey: scopeKey(scope),
            accountId: scope.accountId,
            householdId: scope.householdId,
            entityType,
            localId,
            externalId: null,
            serverRevision: null,
            fields,
            parentLocalId,
            parentExternalId: parent?.externalId ?? null,
            deletedLocally: false,
        };
        await this.repository.create(scope, entity);
        this.scheduleProcess(scope);
        return entity;
    }

    async patch(
        scope: SyncScope,
        entityType: SyncEntityType,
        localId: string,
        field: string,
        value: unknown,
    ): Promise<SyncEntity | null> {
        await this.ensureLegacyImport(scope, entityType);
        const updated = await this.repository.patch(scope, entityType, localId, field, value);
        if (updated) this.scheduleProcess(scope);
        return updated;
    }

    async delete(scope: SyncScope, entityType: SyncEntityType, localId: string): Promise<void> {
        await this.ensureLegacyImport(scope, entityType);
        if (entityType === 'todo') await this.ensureLegacyImport(scope, 'todo_step');
        await this.repository.delete(scope, entityType, localId);
        this.scheduleProcess(scope);
    }

    processHousehold(scope: SyncScope): Promise<void> {
        const key = scopeKey(scope);
        const active = this.activeProcesses.get(key);
        if (active) {
            const queued = this.queuedProcesses.get(key);
            if (queued) return queued;
            const next = active
                .then(() => undefined, () => undefined)
                .then(() => {
                    this.queuedProcesses.delete(key);
                    return this.processHousehold(scope);
                });
            this.queuedProcesses.set(key, next);
            return next;
        }
        const process = this.runHousehold(scope)
            .finally(() => {
                if (this.activeProcesses.get(key) === process) this.activeProcesses.delete(key);
            });
        this.activeProcesses.set(key, process);
        return process;
    }

    private async runHousehold(scope: SyncScope): Promise<void> {
        const failures: unknown[] = [];
        try {
            await this.processOutbox(scope, failures);
            for (const entityType of entityTypes) {
                try {
                    await this.processStream(scope, entityType);
                } catch (error) {
                    failures.push(error);
                }
            }
            if (failures.length) {
                throw new AggregateError(failures, 'Some Household sync operations remain pending.');
            }
        } finally {
            this.syncVersion.update((version) => version + 1);
        }
    }

    private async processOutbox(scope: SyncScope, failures: unknown[]): Promise<void> {
        const operations = (await this.repository.listOutbox(scope)).sort((left, right) => {
            const typeOrder = entityTypes.indexOf(left.entityType) - entityTypes.indexOf(right.entityType);
            if (typeOrder !== 0) return typeOrder;
            const kindOrder = { create: 0, patch: 1, delete: 2 };
            return kindOrder[left.kind] - kindOrder[right.kind] || left.createdAt - right.createdAt;
        });
        for (const operation of operations) {
            try {
                const entity = await this.repository.getEntity(scope, operation.entityType, operation.localId);
                if (!entity) continue;
                if (operation.kind === 'create') {
                    const parent = entity.parentLocalId
                        ? await this.repository.getEntity(scope, 'todo', entity.parentLocalId)
                        : null;
                    const parentExternalId = entity.parentExternalId ?? parent?.externalId ?? null;
                    if (entity.entityType === 'todo_step' && (!parentExternalId || parent?.deletedLocally)) continue;
                    if (!await this.repository.markCreateSubmitted(scope, operation)) continue;
                    if (!operation.operationId) throw new Error('Household sync create operation lost its idempotency key.');
                    const retryEntity = operation.createFields
                        ? { ...entity, fields: { ...operation.createFields } }
                        : entity;
                    const remote = await this.rpc.create(
                        scope,
                        retryEntity,
                        parentExternalId,
                        operation.operationId,
                    );
                    await this.repository.acknowledgeCreate(scope, entity.localId, entity.entityType, remote);
                } else if (operation.kind === 'patch') {
                    if (!entity.externalId || entity.deletedLocally) continue;
                    const current = (await this.repository.listOutbox(scope))
                        .find((candidate) => candidate.key === operation.key);
                    if (!current) continue;
                    const result = await this.rpc.patch(
                        scope,
                        entity.entityType,
                        entity.externalId,
                        current.field!,
                        current.value,
                    );
                    await this.repository.acknowledgePatch(
                        scope,
                        entity.entityType,
                        entity.localId,
                        current.field!,
                        current.version,
                        result.serverRevision,
                    );
                } else {
                    if (!entity.externalId) continue;
                    await this.rpc.delete(scope, entity.entityType, entity.externalId);
                    await this.repository.acknowledgeDelete(scope, entity.entityType, entity.localId);
                }
            } catch (error) {
                await this.repository.markOperationFailed(scope, operation).catch(() => undefined);
                failures.push(error);
            }
        }
    }

    private async processStream(scope: SyncScope, entityType: SyncEntityType): Promise<void> {
        if (await this.repository.snapshotRequired(scope, entityType)) {
            const snapshot = await this.rpc.pullSnapshot(scope, entityType);
            this.validatePull(snapshot, entityType);
            await this.repository.reconcile(
                scope,
                entityType,
                snapshot.entities,
                snapshot.highWaterRevision,
                true,
            );
            await this.repository.clearSnapshotRequired(scope, entityType);
            return;
        }
        const cursor = await this.repository.getCursor(scope, entityType);
        const delta = await this.rpc.pullDelta(scope, entityType, cursor);
        if (delta.entityType !== entityType) throw new Error('Household sync returned a mismatched entity stream.');
        asRevision(delta.highWaterRevision);
        if (delta.status === 'cursor_expired') {
            const snapshot = await this.rpc.pullSnapshot(scope, entityType);
            this.validatePull(snapshot, entityType);
            await this.repository.reconcile(
                scope,
                entityType,
                snapshot.entities,
                snapshot.highWaterRevision,
                true,
            );
            return;
        }
        this.validatePull(delta, entityType);
        if (delta.highWaterRevision < cursor) {
            throw new Error('Household sync returned a cursor older than the committed revision.');
        }
        await this.repository.reconcile(
            scope,
            entityType,
            delta.entities,
            delta.highWaterRevision,
            false,
        );
    }

    private validatePull(result: SyncPullResult, entityType: SyncEntityType): void {
        if (result.status !== 'ok' || result.entityType !== entityType || !Array.isArray(result.entities)) {
            throw new Error('Household sync returned an invalid pull response.');
        }
        asRevision(result.highWaterRevision);
    }

    private scheduleProcess(scope: SyncScope): void {
        void this.processHousehold(scope).catch((error: unknown) => this.errorHandler.handleError(error));
    }

    private async ensureLegacyImport(scope: SyncScope, entityType: SyncEntityType): Promise<void> {
        if (await this.repository.isLegacyImported(scope, entityType)) return;
        const legacyEntities = await this.readLegacyEntities(scope, entityType);
        await this.repository.importLegacy(scope, entityType, legacyEntities);
    }

    private async readLegacyEntities(scope: SyncScope, entityType: SyncEntityType): Promise<SyncEntity[]> {
        if (entityType === 'todo') {
            const store = createStore('our-life-db', 'todo-store');
            const snapshot = await get<{ items?: TodoItem[] }>(
                `household:${scope.accountId}:${scope.householdId}:todos`,
                store,
            );
            return (snapshot?.items ?? []).map((todo) => this.legacyEntity(
                scope,
                'todo',
                todo.id,
                { ...todo },
            ));
        }
        if (entityType === 'todo_step') {
            const store = createStore('our-life-db', 'todo-store');
            const prefix = `household:${scope.accountId}:${scope.householdId}:todo-steps:`;
            const snapshotKeys = (await keys<string>(store)).filter((key) => key.startsWith(prefix));
            const snapshots = await Promise.all(snapshotKeys.map(async (key) => ({
                todoId: key.slice(prefix.length),
                snapshot: await get<{ items?: TodoStep[] }>(key, store),
            })));
            return snapshots.flatMap(({ todoId, snapshot }) => (snapshot?.items ?? []).map((step) =>
                this.legacyEntity(scope, 'todo_step', step.id, { ...step }, todoId),
            ));
        }
        const store: UseStore = createStore('our-life-to-buy-db', 'to-buy-store');
        const snapshot = await get<{ items?: ShoppingItem[] }>(
            `household-shopping:${scope.accountId}:${scope.householdId}:shopping-items`,
            store,
        );
        return (snapshot?.items ?? []).map((item) => this.legacyEntity(
            scope,
            'shopping_item',
            item.id,
            { ...item },
        ));
    }

    private legacyEntity(
        scope: SyncScope,
        entityType: SyncEntityType,
        localId: string,
        fields: Record<string, unknown>,
        parentLocalId: string | null = null,
    ): SyncEntity {
        return {
            key: entityKey(scope, entityType, localId),
            scopeKey: scopeKey(scope),
            accountId: scope.accountId,
            householdId: scope.householdId,
            entityType,
            localId,
            externalId: localId,
            serverRevision: null,
            fields,
            parentLocalId,
            parentExternalId: parentLocalId,
            deletedLocally: false,
        };
    }
}

@Injectable({ providedIn: 'root' })
export class SupabaseHouseholdSyncRpcAdapter implements HouseholdSyncRpcAdapter {
    constructor(@Optional() private readonly auth: AuthService | null = null) { }

    async create(
        scope: SyncScope,
        entity: SyncEntity,
        parentExternalId: string | null,
        operationId: string,
    ): Promise<SyncRemoteEntity> {
        const fields = this.createFields(entity, parentExternalId);
        const response = await this.invoke('sync_create_entity', {
            p_household_id: scope.householdId,
            p_entity_type: entity.entityType,
            p_operation_id: operationId,
            p_fields: fields,
        });
        return this.parseRemoteEntity(response);
    }

    async patch(
        scope: SyncScope,
        entityType: SyncEntityType,
        entityId: string,
        field: string,
        value: unknown,
    ): Promise<{ serverRevision: number }> {
        const serverField = this.serverField(entityType, field);
        const serverValue = entityType === 'todo' && field === 'completedAt'
            ? value !== null
            : value;
        const response = await this.invoke('sync_patch_entity', {
            p_household_id: scope.householdId,
            p_entity_type: entityType,
            p_entity_id: entityId,
            p_field_name: serverField,
            p_field_value: serverValue,
        });
        if (!isRecord(response)) throw new Error('Household sync returned an invalid patch response.');
        return { serverRevision: asRevision(response['server_revision']) };
    }

    async delete(
        scope: SyncScope,
        entityType: SyncEntityType,
        entityId: string,
    ): Promise<{ serverRevision: number }> {
        const response = await this.invoke('sync_delete_entity', {
            p_household_id: scope.householdId,
            p_entity_type: entityType,
            p_entity_id: entityId,
        });
        if (!isRecord(response)) throw new Error('Household sync returned an invalid delete response.');
        return { serverRevision: asRevision(response['server_revision']) };
    }

    async pullDelta(scope: SyncScope, entityType: SyncEntityType, afterRevision: number): Promise<SyncPullResult> {
        const response = await this.invoke('sync_pull_delta', {
            p_household_id: scope.householdId,
            p_entity_type: entityType,
            p_after_revision: afterRevision,
        });
        return this.parsePull(response);
    }

    async pullSnapshot(scope: SyncScope, entityType: SyncEntityType): Promise<SyncPullResult> {
        const response = await this.invoke('sync_pull_snapshot', {
            p_household_id: scope.householdId,
            p_entity_type: entityType,
        });
        return this.parsePull(response);
    }

    private async invoke(name: string, args: Record<string, unknown>): Promise<unknown> {
        if (!this.auth) throw new Error('Household sync requires an authenticated Supabase client.');
        const { data, error } = await this.auth.client.rpc(name, args);
        if (error) throw error;
        return data;
    }

    private createFields(entity: SyncEntity, parentExternalId: string | null): Record<string, unknown> {
        const fields = entity.fields;
        if (entity.entityType === 'todo') {
            return {
                title: fields['title'],
                description: fields['note'] ?? null,
                favorite: fields['favorite'] === true,
                completed: fields['completedAt'] !== null && fields['completedAt'] !== undefined,
                created_at: fields['createdAt'],
                due_date: fields['dueDate'] ?? null,
            };
        }
        if (entity.entityType === 'todo_step') {
            if (!parentExternalId) throw new Error('A Household todo step cannot sync before its parent todo.');
            return {
                todo_id: parentExternalId,
                title: fields['title'],
                completed: fields['completed'] === true,
                position: fields['position'],
            };
        }
        return {
            title: fields['title'],
            category_id: fields['categoryId'],
            position: fields['position'] ?? 0,
            checked: fields['checked'] === true,
            created_at: fields['createdAt'],
        };
    }

    private serverField(entityType: SyncEntityType, field: string): string {
        if (entityType === 'todo' && field === 'note') return 'description';
        if (entityType === 'todo' && field === 'completedAt') return 'completed';
        if (entityType === 'todo' && field === 'dueDate') return 'due_date';
        if (entityType === 'shopping_item' && field === 'categoryId') return 'category_id';
        if (entityType === 'todo_step' && field === 'todoId') {
            throw new Error('A Household todo step cannot be moved to another parent.');
        }
        return field;
    }

    private parsePull(value: unknown): SyncPullResult {
        if (!isRecord(value) || !Array.isArray(value['entities'])) {
            throw new Error('Household sync returned an invalid pull response.');
        }
        const status = value['status'];
        if (status !== 'ok' && status !== 'cursor_expired') {
            throw new Error('Household sync returned an unknown pull status.');
        }
        const entityType = value['entity_type'];
        if (!entityTypes.includes(entityType as SyncEntityType)) {
            throw new Error('Household sync returned an invalid entity type.');
        }
        return {
            status,
            entityType: entityType as SyncEntityType,
            entities: (value['entities'] as unknown[]).map((entity) => this.parseRemoteEntity(entity)),
            highWaterRevision: asRevision(value['high_water_revision']),
        };
    }

    private parseRemoteEntity(value: unknown): SyncRemoteEntity {
        if (!isRecord(value)) throw new Error('Household sync returned an invalid entity.');
        const entityType = value['entity_type'];
        if (!entityTypes.includes(entityType as SyncEntityType)) {
            throw new Error('Household sync returned an invalid entity type.');
        }
        const rawFields = value['fields'];
        const normalized = isRecord(rawFields) ? this.normalizeFields(entityType as SyncEntityType, rawFields) : null;
        return {
            entityType: entityType as SyncEntityType,
            entityId: String(value['entity_id']),
            serverRevision: asRevision(value['server_revision']),
            deletedAt: typeof value['deleted_at'] === 'string' ? value['deleted_at'] : null,
            fields: normalized,
            parentExternalId: entityType === 'todo_step' && isRecord(rawFields)
                ? String(rawFields['todo_id'])
                : null,
        };
    }

    private normalizeFields(entityType: SyncEntityType, fields: Record<string, unknown>): Record<string, unknown> {
        if (entityType === 'todo') {
            const normalized: Record<string, unknown> = {
                title: String(fields['title']),
                note: typeof fields['description'] === 'string' ? fields['description'] : null,
                completedAt: fields['completed'] === true ? new Date().toISOString() : null,
                dueDate: typeof fields['due_date'] === 'string' ? fields['due_date'] : null,
                favorite: fields['favorite'] === true,
            };
            const createdAt = asIsoTimestamp(fields['created_at']);
            if (createdAt) normalized['createdAt'] = createdAt;
            return normalized;
        }
        if (entityType === 'todo_step') {
            return {
                title: String(fields['title']),
                completed: fields['completed'] === true,
                position: Number(fields['position']),
            };
        }
        const normalized: Record<string, unknown> = {
            title: String(fields['title']),
            categoryId: String(fields['category_id']),
            position: Number(fields['position']),
            checked: fields['checked'] === true,
        };
        const createdAt = asIsoTimestamp(fields['created_at']);
        if (createdAt) normalized['createdAt'] = createdAt;
        return normalized;
    }
}
